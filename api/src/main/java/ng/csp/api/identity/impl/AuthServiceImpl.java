package ng.csp.api.identity.impl;

import java.security.SecureRandom;
import java.util.Optional;
import java.util.UUID;
import ng.csp.api.config.CspProperties;
import ng.csp.api.config.RlsScope;
import ng.csp.api.identity.OtpStore;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.identity.api.AuthService;
import ng.csp.api.identity.util.Msisdn;
import ng.csp.api.integration.Comms;
import ng.csp.api.integration.ReplayLog;
import ng.csp.api.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Implementation of {@link AuthService}. See that interface for the contract. */
@Service
public class AuthServiceImpl implements AuthService {

  private static final Logger log = LoggerFactory.getLogger(AuthServiceImpl.class);

  private final JdbcClient db;
  private final OtpStore otp;
  private final CspProperties props;
  private final Comms comms;
  private final SecureRandom random = new SecureRandom();

  public AuthServiceImpl(JdbcClient db, OtpStore otp, CspProperties props, Comms comms) {
    this.db = db;
    this.otp = otp;
    this.props = props;
    this.comms = comms;
  }

  @Override
  public OtpStore.Challenge verifyChallenge(UUID challengeId, String code) {
    var challenge =
        otp.find(challengeId)
            .orElseThrow(
                () -> ApiException.unauthorized("That code has expired. Ask for a new one."));

    if (!OtpStore.matches(challenge.codeHash(), code)) {
      var attempts = otp.recordFailure(challengeId);
      if (attempts >= OtpStore.MAX_ATTEMPTS) {
        otp.lock(challenge.msisdn());
        otp.consume(challengeId);
        throw ApiException.tooManyRequests(
            "Too many wrong codes. Try again in %d minutes.".formatted(OtpStore.LOCK.toMinutes()));
      }
      throw ApiException.unauthorized(
          "Wrong code. %d attempt(s) left.".formatted(OtpStore.MAX_ATTEMPTS - attempts));
    }

    // Used, so it is gone rather than flagged — there is nothing left to replay.
    otp.consume(challengeId);
    return challenge;
  }

  @Override
  public Challenge startKinChallenge(String cspId, String rawMsisdn) {
    var msisdn = Msisdn.normalise(rawMsisdn);

    if (otp.isLocked(msisdn)) {
      throw ApiException.tooManyRequests(
          "Too many wrong codes. Try again in %d minutes.".formatted(OtpStore.LOCK.toMinutes()));
    }

    /*
     * Unscoped, because there is no session yet — this is the lookup that
     * decides whether there may be one. It reads two columns and compares a
     * phone number; it returns an id or nothing, and nothing is what the caller
     * is told either way.
     */
    var memberId =
        RlsScope.runUnscoped(
            () ->
                db.sql(
                        """
                        SELECT m.id
                          FROM members m
                          JOIN beneficiaries b ON b.member_id = m.id
                         WHERE m.csp_id = :csp AND b.msisdn = :m
                         LIMIT 1
                        """)
                    .param("csp", cspId.trim().toUpperCase())
                    .param("m", msisdn)
                    .query(UUID.class)
                    .optional());

    var code = props.otp().fixedCode() != null ? props.otp().fixedCode() : randomCode();
    var id = otp.create(msisdn, code, memberId.orElse(null));

    if (memberId.isPresent()) {
      try {
        comms.sendOtp(msisdn, code, id.toString());
      } catch (ReplayLog.AlreadyDone e) {
        log.info("kin otp for challenge {} was already sent", id);
      } catch (RuntimeException e) {
        log.warn("could not send the kin sign-in code for challenge {}: {}", id, e.getMessage());
      }
    }

    return new Challenge(id, OtpStore.CHALLENGE_TTL.toSeconds(), props.otp().echo() ? code : null);
  }

  @Override
  @Transactional
  public SessionUser verifyKin(UUID challengeId, String code) {
    var challenge = verifyChallenge(challengeId, code);

    var about = challenge.aboutMemberId();
    if (about == null) {
      // The code was right and the pair never matched — the challenge was made
      // for a CSP-ID and number that do not go together. Same wording as a
      // member whose number is unknown.
      throw ApiException.unauthorized("We could not verify you with those details.");
    }

    var named =
        RlsScope.runUnscoped(
            () ->
                db.sql(
                        """
                        SELECT count(*)::int FROM beneficiaries
                         WHERE member_id = :about AND msisdn = :m
                        """)
                    .param("about", about)
                    .param("m", challenge.msisdn())
                    .query(Integer.class)
                    .single());
    if (named == 0) {
      throw ApiException.unauthorized("We could not verify you with those details.");
    }

    return new SessionUser(about, Role.NEXT_OF_KIN, about, null, null);
  }

  @Override
  @Transactional
  public SessionUser resolveOidcUser(String subject, String name, String email, Role role, UUID sponsorId) {
    var existing =
        db.sql("SELECT id, sponsor_id FROM users WHERE oidc_subject = :s AND disabled_at IS NULL")
            .param("s", subject)
            .query((rs, n) -> new Object[] {rs.getObject("id", UUID.class), rs.getObject("sponsor_id", UUID.class)})
            .optional();

    if (existing.isPresent()) {
      var id = (UUID) existing.get()[0];
      // The realm is the source of truth for the role, so a change there takes
      // effect on the next sign-in rather than needing a database edit.
      db.sql("UPDATE users SET role = CAST(:r AS user_role), last_seen_at = now() WHERE id = :id")
          .param("r", role.wire())
          .param("id", id)
          .update();
      return new SessionUser(id, role, null, (UUID) existing.get()[1], null);
    }

    if (sponsorId == null && role.isSponsorSide()) {
      throw ApiException.forbidden(
          "Your account has no sponsor assigned. Ask an administrator to set one.");
    }

    var id =
        db.sql(
                """
                INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id, last_seen_at)
                VALUES (:s, :n, :e, CAST(:r AS user_role), :sp, now())
                RETURNING id
                """)
            .param("s", subject)
            .param("n", name)
            .param("e", email)
            .param("r", role.wire())
            .param("sp", sponsorId)
            .query(UUID.class)
            .single();
    return new SessionUser(id, role, null, sponsorId, null);
  }

  @Override
  public Optional<Profile> profileOf(UUID userId) {
    return db.sql("SELECT full_name, email FROM users WHERE id = :id")
        .param("id", userId)
        .query((rs, n) -> new Profile(rs.getString("full_name"), rs.getString("email")))
        .optional();
  }

  @Override
  public Optional<String> memberDisplayName(UUID memberId) {
    return db.sql("SELECT display_name FROM members WHERE id = :id")
        .param("id", memberId)
        .query(String.class)
        .optional();
  }

  private String randomCode() {
    return "%06d".formatted(random.nextInt(1_000_000));
  }
}
