package ng.csp.api.identity.impl;

import java.security.SecureRandom;
import java.util.UUID;
import ng.csp.api.identity.PasswordResetStore;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.identity.SponsorDirectory;
import ng.csp.api.identity.api.OfficerPasswordService;
import ng.csp.api.identity.authserver.AuthServerProperties;
import ng.csp.api.integration.OfficerNotifications;
import ng.csp.api.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Implementation of {@link OfficerPasswordService}. See that interface for the contract. */
@Service
public class OfficerPasswordServiceImpl implements OfficerPasswordService {

  private static final Logger log = LoggerFactory.getLogger(OfficerPasswordServiceImpl.class);

  private final JdbcClient db;
  private final PasswordResetStore resets;
  private final AuthServerProperties authProps;
  private final OfficerNotifications notifications;
  private final PasswordEncoder encoder;
  private final SponsorDirectory sponsors;

  private final SecureRandom random = new SecureRandom();

  public OfficerPasswordServiceImpl(
      JdbcClient db,
      PasswordResetStore resets,
      AuthServerProperties authProps,
      OfficerNotifications notifications,
      PasswordEncoder encoder,
      SponsorDirectory sponsors) {
    this.db = db;
    this.resets = resets;
    this.authProps = authProps;
    this.notifications = notifications;
    this.encoder = encoder;
    this.sponsors = sponsors;
  }

  @Override
  public ForgotResponse requestReset(String username) {
    if (!authProps.enabled()) {
      // Detached IdP: the accounts live somewhere else, and a code from this
      // service would reset nothing. Refusing here is the honest answer; the
      // no-enumeration rule below covers unknown usernames, not a flow that
      // cannot work at all.
      throw ApiException.conflict(
          "password_reset_unavailable",
          "Password reset is not available here — console accounts are managed by the sign-in provider.");
    }
    var name = username == null ? "" : username.trim();
    if (name.isEmpty()) {
      throw ApiException.badRequest("Enter your username.");
    }

    var officer = authProps.findByUsername(name);
    if (officer.isEmpty()) {
      // Unknown username: the same shape as a real one, naming no challenge.
      // The reset step then fails for it exactly as an expired code would, and
      // nothing here says whether the name is an account.
      return new ForgotResponse(UUID.randomUUID(), PasswordResetStore.CHALLENGE_TTL.toSeconds());
    }
    var consoleUser = officer.get();

    if (resets.isLocked(name)) {
      throw ApiException.tooManyRequests(
          "Too many wrong codes. Try again in %d minutes.".formatted(PasswordResetStore.LOCK.toMinutes()));
    }

    // A disabled account gets the same answer and no code: resetting a
    // password that cannot sign in anyway would be a dead end with a live
    // code in the outbox. No row yet means "never signed in", which is
    // provisioned at reset time, mirroring first sign-in.
    var disabled =
        db.sql(
                "SELECT count(*)::int FROM users WHERE oidc_subject = :s AND disabled_at IS NOT NULL")
            .param("s", consoleUser.subject())
            .query(Integer.class)
            .single();
    if (disabled != null && disabled > 0) {
      return new ForgotResponse(UUID.randomUUID(), PasswordResetStore.CHALLENGE_TTL.toSeconds());
    }

    // Always random: the member sign-in fixed/echo test hooks must never mint
    // a password-reset code.
    var code = "%06d".formatted(random.nextInt(1_000_000));
    var challengeId =
        resets.create(name, consoleUser.subject(), consoleUser.email(), code);
    try {
      notifications.sendPasswordResetCode(consoleUser.email(), consoleUser.fullName(), code);
    } catch (RuntimeException e) {
      // The code is issued either way: the member OTP door answers the same
      // when the send fails, and a 500 here would tell the caller the account
      // exists while the officer waits for a code that never arrives.
      log.warn("could not send the password-reset code for challenge {}: {}", challengeId,
          e.getMessage());
    }
    return new ForgotResponse(challengeId, PasswordResetStore.CHALLENGE_TTL.toSeconds());
  }

  @Override
  @Transactional
  public void resetWithCode(UUID challengeId, String code, String newPassword) {
    checkPassword(newPassword);
    var challenge =
        resets
            .find(challengeId)
            .orElseThrow(
                () -> ApiException.unauthorized("That code has expired. Ask for a new one."));

    if (!PasswordResetStore.matches(challenge.codeHash(), code)) {
      var attempts = resets.recordFailure(challengeId);
      if (attempts >= PasswordResetStore.MAX_ATTEMPTS) {
        resets.lock(challenge.username());
        resets.consume(challengeId);
        throw ApiException.tooManyRequests(
            "Too many wrong codes. Try again in %d minutes."
                .formatted(PasswordResetStore.LOCK.toMinutes()));
      }
      throw ApiException.unauthorized(
          "Wrong code. %d attempt(s) left.".formatted(PasswordResetStore.MAX_ATTEMPTS - attempts));
    }

    // Used, so it is gone rather than flagged — there is nothing left to replay.
    resets.consume(challengeId);

    var consoleUser =
        authProps
            .findByUsername(challenge.username())
            .orElseThrow(() -> ApiException.notFound("No such console account."));
    var userId = ensureUserRow(consoleUser);
    var sponsorId = userSponsor(userId);

    db.sql(
            "UPDATE users SET password_hash = :h, password_changed_at = now() WHERE id = :id")
        .param("h", encoder.encode(newPassword))
        .param("id", userId)
        .update();
    audit(
        userId,
        Role.fromWire(consoleUser.role()),
        sponsorId,
        "officer_password_reset",
        "user",
        userId.toString(),
        "{\"method\":\"reset_code\"}");
  }

  @Override
  @Transactional
  public void changePassword(SessionUser session, String currentPassword, String newPassword) {
    if (session.userId() == null || session.role().isMemberSide()) {
      throw ApiException.forbidden("Only a signed-in console officer can change a password.");
    }
    checkPassword(newPassword);

    var row =
        db.sql(
                "SELECT oidc_subject, password_hash FROM users WHERE id = :id")
            .param("id", session.userId())
            .query(
                (rs, n) ->
                    new Object[] {rs.getString("oidc_subject"), rs.getString("password_hash")})
            .optional()
            .orElseThrow(() -> ApiException.notFound("No console account for this session."));
    var subject = (String) row[0];
    var storedHash = (String) row[1];

    if (!matchesEffectivePassword(currentPassword, subject, storedHash)) {
      throw ApiException.unauthorized("Your current password is incorrect.");
    }

    db.sql(
            "UPDATE users SET password_hash = :h, password_changed_at = now() WHERE id = :id")
        .param("h", encoder.encode(newPassword))
        .param("id", session.userId())
        .update();
    audit(
        session.userId(),
        session.role(),
        session.sponsorId(),
        "officer_password_changed",
        "user",
        session.userId().toString(),
        "{\"method\":\"change_password\"}");
  }

  @Override
  @Transactional
  public void adminResetPassword(SessionUser session, UUID targetUserId, String newPassword) {
    // ROLES_MANAGE also reaches Ops; the reset itself is Ibrahim's alone.
    // Sponsor admin is the roster admin — the one role whose job is the
    // officers — and Ops running the scheme must not also be able to set any
    // officer's password.
    if (session.role() != Role.SPONSOR_ADMIN) {
      throw ApiException.forbidden("Only the scheme administrator can reset another officer's password.");
    }
    checkPassword(newPassword);

    var target =
        db.sql(
                """
                SELECT oidc_subject, role::text AS role, disabled_at
                  FROM users WHERE id = :id
                """)
            .param("id", targetUserId)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getString("oidc_subject"),
                      rs.getString("role"),
                      rs.getObject("disabled_at")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No such officer."));
    if (target[2] != null) {
      throw ApiException.conflict("account_disabled", "That officer's account is disabled.");
    }
    if (target[0] == null) {
      // A member row: members have no passwords, so there is nothing to reset.
      throw ApiException.badRequest("That account is not a console account.");
    }
    if (targetUserId.equals(session.userId())) {
      // Your own password goes through change-password, where the current one
      // is checked. An admin reset of oneself would skip that check.
      throw ApiException.badRequest("Use change password for your own password.");
    }

    db.sql(
            "UPDATE users SET password_hash = :h, password_changed_at = now() WHERE id = :id")
        .param("h", encoder.encode(newPassword))
        .param("id", targetUserId)
        .update();
    audit(
        session.userId(),
        session.role(),
        session.sponsorId(),
        "officer_password_reset_by_admin",
        "user",
        targetUserId.toString(),
        "{\"method\":\"admin_reset\"}");
  }

  /**
   * The users row for a console account, created on first reset exactly as first sign-in
   * creates it: the authorization server owns the identity, this table owns the mapping to
   * a sponsor and the audit identity.
   */
  private UUID ensureUserRow(AuthServerProperties.ConsoleUser consoleUser) {
    var existing =
        db.sql("SELECT id, disabled_at FROM users WHERE oidc_subject = :s")
            .param("s", consoleUser.subject())
            .query((rs, n) -> new Object[] {rs.getObject("id", UUID.class), rs.getObject("disabled_at")})
            .optional();
    if (existing.isPresent()) {
      if (existing.get()[1] != null) {
        // Disabled between the code being issued and presented: the reset
        // cannot land on an account that cannot sign in.
        throw ApiException.conflict("account_disabled", "That officer's account is disabled.");
      }
      return (UUID) existing.get()[0];
    }
    return db.sql(
                """
                INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id, last_seen_at)
                VALUES (:s, :n, :e, CAST(:r AS user_role), :sp, now())
                RETURNING id
                """)
            .param("s", consoleUser.subject())
            .param("n", consoleUser.fullName())
            .param("e", consoleUser.email())
            .param("r", consoleUser.role())
            .param("sp", sponsors.idForRef(consoleUser.sponsorRef()))
            .query(UUID.class)
            .single();
  }

  private UUID userSponsor(UUID userId) {
    return db.sql("SELECT sponsor_id FROM users WHERE id = :id")
        .param("id", userId)
        .query(UUID.class)
        .optional()
        .orElse(null);
  }

  /**
   * The password that actually signs this officer in: the stored hash when one was set,
   * otherwise the configured password. The check is the same in both cases — the encoder
   * that hashed it — so a reset and a first sign-in are verified identically.
   */
  private boolean matchesEffectivePassword(String raw, String subject, String storedHash) {
    if (storedHash != null && !storedHash.isBlank()) {
      return encoder.matches(raw, storedHash);
    }
    return authProps
        .findBySubject(subject)
        .map(u -> encoder.matches(raw, encoder.encode(u.password())))
        .orElse(false);
  }

  private static void checkPassword(String password) {
    if (password == null || password.length() < MIN_PASSWORD_LENGTH) {
      throw ApiException.badRequest(
          "A new password must be at least %d characters.".formatted(MIN_PASSWORD_LENGTH));
    }
    if (password.length() > 128) {
      throw ApiException.badRequest("A new password must be at most 128 characters.");
    }
  }

  private void audit(
      UUID actorId,
      Role actorRole,
      UUID sponsorId,
      String action,
      String subjectType,
      String subjectId,
      String detailJson) {
    // The detail is a fixed literal, never a password or a code — there is
    // nothing to serialise, and nothing secret to leak into the audit trail.
    db.sql(
            """
            INSERT INTO audit_log
              (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
            VALUES (:u, CAST(:r AS user_role), :s, :a, :st, :si, CAST(:d AS jsonb))
            """)
        .param("u", actorId)
        .param("r", actorRole.wire())
        .param("s", sponsorId)
        .param("a", action)
        .param("st", subjectType)
        .param("si", subjectId)
        .param("d", detailJson)
        .update();
  }
}
