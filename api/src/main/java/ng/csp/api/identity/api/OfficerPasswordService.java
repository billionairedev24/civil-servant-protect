package ng.csp.api.identity.api;

import java.util.UUID;
import ng.csp.api.identity.SessionUser;

/**
 * Officer passwords: forgot-password by reset code, signed-in change, and admin reset.
 *
 * <p>Console officers only. Members have no passwords — they verify by phone OTP — and the
 * design doc is explicit that the future member PIN has no password-reset flow, so there is
 * no member door here at all: every method below resolves a console account from the
 * operator-configured list, and a users row without an authorization-server subject (a
 * member row) is refused.
 *
 * <p>Passwords are stored hashed with the authorization server's existing delegating encoder
 * (BCrypt by default) — see {@link
 * ng.csp.api.identity.authserver.AuthServerConfig#authServerPasswordEncoder} — in {@code
 * users.password_hash}, which the authorization server prefers over the configured password
 * while it is set. Reset codes are never stored or logged: only their hash, in
 * {@link ng.csp.api.identity.PasswordResetStore}, for five minutes.
 */
public interface OfficerPasswordService {

  /** A new password must be at least this long — the only strength rule the demo sets. */
  int MIN_PASSWORD_LENGTH = 8;

  /** What a reset-code request answers: the challenge to present the code against. */
  record ForgotResponse(UUID challengeId, long expiresIn) {}

  /**
   * Issue a reset code for a console username.
   *
   * <p>Answers identically whether or not the username exists, for the same reason the
   * member lookup does: a different answer turns this into a way to ask whether a given
   * username is a console account. An unknown username gets a well-formed answer that
   * names no real challenge, so the reset step fails for it exactly as an expired code
   * would.
   *
   * @return the challenge id and its lifetime in seconds; the code itself is only in the
   *     demo outbox, never in this response
   */
  ForgotResponse requestReset(String username);

  /**
   * Exchange a reset code for a new password.
   *
   * <p>The challenge is consumed on success, so the code cannot be replayed. Three wrong
   * codes lock the username for fifteen minutes.
   */
  void resetWithCode(UUID challengeId, String code, String newPassword);

  /**
   * Change the signed-in officer's own password.
   *
   * <p>The current password must be given: a session alone is not proof the person at the
   * keyboard is the officer, on a shared office machine.
   */
  void changePassword(SessionUser session, String currentPassword, String newPassword);

  /**
   * Reset another officer's password, for the scheme administrator (Ibrahim) only.
   *
   * <p>Not the sponsor admin's own password — that goes through {@link
   * #changePassword(SessionUser, String, String)}, where the current password is checked.
   * An admin reset that did not need the current password would be a way to take over
   * one's own account without knowing it, and the audit row would not show it.
   */
  void adminResetPassword(SessionUser session, UUID targetUserId, String newPassword);
}
