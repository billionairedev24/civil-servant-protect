package ng.csp.api.identity.api;

import java.util.Optional;
import java.util.UUID;
import ng.csp.api.identity.OtpStore;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;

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
 * <p>What is left here is the other door: a relative reporting a member who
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
public interface AuthService {

  record Challenge(UUID challengeId, long expiresIn, String devCode) {}

  /**
   * The code, the attempt count and the lock — shared by every door that
   * verifies a one-time code.
   *
   * <p>One implementation, because two implementations of "how many wrong
   * codes before we lock" is one implementation and one bypass. Consumes the
   * challenge on success, so there is nothing left to replay.
   */
  OtpStore.Challenge verifyChallenge(UUID challengeId, String code);

  /**
   * Start a verification for somebody reporting a member who has died.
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
  Challenge startKinChallenge(String cspId, String rawMsisdn);

  /**
   * Exchange a code for a next-of-kin verification session.
   *
   * <p>The member was pinned when the challenge was made. Re-deriving it here from the phone number
   * would pick one of possibly several records, and picking the wrong one means opening a benefit
   * request against a living person.
   *
   * <p>No account is created for the relative. A relative is very often a member themselves — two
   * civil servants married to each other name each other — and members do not have accounts any
   * more. The session is bound to the member they are reporting on, lasts minutes, and that is
   * all it is: the user id on it is the member's id, so nothing downstream can mistake it for an
   * administrator's identity.
   */
  SessionUser verifyKin(UUID challengeId, String code);

  /**
   * Resolve an authorization-server subject to our user row, creating it on first sign-in.
   *
   * <p>The authorization server owns who a console user is and what roles they hold; this table
   * owns the mapping to a sponsor and the audit identity. Provisioning on first sign-in means an
   * officer added to the server can work immediately, without a second admin step nobody
   * remembers. Only console roles ever reach this: members and relatives hold no accounts.
   */
  SessionUser resolveOidcUser(String subject, String name, String email, Role role, UUID sponsorId);

  record Profile(String name, String email) {}

  /**
   * The console profile: name and email off the administrator's user row.
   *
   * <p>Member verification sessions have no user row, so this answers empty
   * for them — the session endpoint reads the member's name from the member
   * record instead.
   */
  Optional<Profile> profileOf(UUID userId);

  /** The member's display name, for a verification session that has no user row. */
  Optional<String> memberDisplayName(UUID memberId);
}
