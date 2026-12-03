package ng.csp.api.auth;

import java.security.SecureRandom;
import java.util.Optional;
import java.util.UUID;
import ng.csp.api.config.CspProperties;
import ng.csp.api.integration.Comms;
import ng.csp.api.integration.ReplayLog;
import ng.csp.api.config.RlsScope;
import ng.csp.api.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Verification, not sign-in (final design Appendix B).
 *
 * <p>Two populations, two models. Members never have accounts: they verify
 * with a one-time code to the phone on record and hold a short-lived session
 * bound to one member (see {@link ng.csp.api.enrolment.JoiningService} and
 * {@link TokenService#issueVerification}). There is no member sign-in here
 * any more — no {@code /auth/otp}, no refresh token, no device attestation,
 * no users row for a member.
 *
 * <p>What is left here is the other door: a relative claiming on a member who
 * has died, verified against the member's CSP-ID and a phone number already
 * named on that member's record. That session is a verification session too
 * — bound to the member, minutes long, no account created for the relative.
 *
 * <p>Console roles authenticate against the authorization server — see
 * {@link ng.csp.api.config.SecurityConfig} — because a finance officer has an
 * MDA account and TOTP, while a civil servant on a Tecno in a village has a
 * phone number and nothing else. {@link #resolveOidcUser} is the join between
 * that server's identity and our audit trail, and it is the only thing here
 * that still writes a {@code users} row: administrators, and only them.
 */
@Service
public class AuthService {

  private static final Logger log = LoggerFactory.getLogger(AuthService.class);

  private final JdbcClient db;
  private final OtpStore otp;
  private final CspProperties props;
  private final Comms comms;
  private final SecureRandom random = new SecureRandom();

  public AuthService(JdbcClient db, OtpStore otp, CspProperties props, Comms comms) {
    this.db = db;
    this.otp = otp;
    this.props = props;
    this.comms = comms;
  }

  public record Challenge(UUID challengeId, long expiresIn, String devCode) {}

  /**
   * The code, the attempt count and the lock — shared by every door that
   * verifies a one-time code.
   *
   * <p>One implementation, because two implementations of "how many wrong
   * codes before we lock" is one implementation and one bypass. Consumes the
   * challenge on success, so there is nothing left to replay.
   */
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

  /**
   * Start a verification for somebody claiming on a member who has died.
   *
   * <p>Two facts together: the member's CSP-ID, which is printed on their card and is guessable —
   * they run in sequence — and a phone number that is already on that member's record as a
   * beneficiary. Neither alone is enough, and that is the whole security of this door. Somebody who
   * works through CSP-IDs against a number they control finds nothing, because the number has to be
   * on the record they are guessing at.
   *
   * <p>Answers identically whether or not the pair matched, for the same reason a member lookup
   * does: a different answer turns this into a way to ask whether a given person is enrolled, or
   * who is named on their record.
   */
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

  /**
   * Exchange a code for a next-of-kin verification session.
   *
   * <p>The member was pinned when the challenge was made. Re-deriving it here from the phone number
   * would pick one of possibly several records, and picking the wrong one means opening a benefit
   * request against a living person.
   *
   * <p>No account is created for the relative. A relative is very often a member themselves — two
   * civil servants married to each other name each other — and members do not have accounts any
   * more. The session is bound to the member they are claiming on, lasts minutes, and that is
   * all it is: the user id on it is the member's id, so nothing downstream can mistake it for an
   * administrator's identity.
   */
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

  /**
   * Resolve an authorization-server subject to our user row, creating it on first sign-in.
   *
   * <p>The authorization server owns who a console user is and what roles they hold; this table
   * owns the mapping to a sponsor and the audit identity. Provisioning on first sign-in means an
   * officer added to the server can work immediately, without a second admin step nobody
   * remembers. Only console roles ever reach this: members and relatives hold no accounts.
   */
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

  public record Profile(String name, String email) {}

  /**
   * The console profile: name and email off the administrator's user row.
   *
   * <p>Member verification sessions have no user row, so this answers empty
   * for them — the session endpoint reads the member's name from the member
   * record instead.
   */
  public Optional<Profile> profileOf(UUID userId) {
    return db.sql("SELECT full_name, email FROM users WHERE id = :id")
        .param("id", userId)
        .query((rs, n) -> new Profile(rs.getString("full_name"), rs.getString("email")))
        .optional();
  }

  /** The member's display name, for a verification session that has no user row. */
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
