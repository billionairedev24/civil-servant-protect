package ng.csp.api.integration;

import java.time.LocalDate;

/**
 * NIMC NIN verification, consent-based — the vNIN / NINAuth shape.
 *
 * <p>This is the interface the joining flow uses, and it is deliberately not the {@link Nimc}
 * interface. That one is the direct verification-service shape: it takes a raw 11-digit NIN and
 * speaks to NIMC's SOAP endpoint over an IPsec tunnel. This one takes a vNIN token — the
 * 16-character, per-enterprise, consent-based token the worker approves in NINAuth — so the
 * scheme never handles, stores, or logs a raw NIN. The design stores no raw NIN anywhere (§4,
 * §9); a vNIN token is what a member consents to share, and it expires.
 *
 * <p>What comes back is deliberately narrow: does the token resolve, does the name match, does
 * the date of birth match. Nothing else crosses this boundary — NIMC will return a photograph, an
 * address and a parent's name, and none of that belongs in this system.
 */
public interface NinVerification {

  /**
   * The answer to "is this person who they say they are".
   *
   * <p>{@code nameScore} rather than a boolean because Nigerian names do not compare exactly —
   * "ADAEZE N OKAFOR" on a payroll file and "Adaeze Nkiru Okafor" on the register are the same
   * person, and an adapter that answered false would have enrolment officers overriding it all
   * day until they stopped reading it. The threshold is the caller's decision. A score below it
   * routes to the manual-review queue; it never hard-fails on name alone.
   */
  record Verification(boolean found, int nameScore, boolean dobMatches, String reference) {}

  /**
   * Verify a vNIN token against a name and date of birth.
   *
   * <p>The token is passed in the clear because this is the one call that legitimately needs it —
   * it is what NIMC is being asked about. It does not reach the replay log: see Redacted. It is
   * also never stored: the verification receipt is kept, not the token.
   */
  Verification verifyVnin(String vnin, String fullName, LocalDate dateOfBirth, String subject);
}
