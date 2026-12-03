package ng.csp.api.enrolment.api;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Putting a civil servant on the scheme — on the back of their consent.
 *
 * <p>This used to be a back-office job: an HR officer enrolled people from
 * what the ministry knew and the member was told afterwards. That is gone.
 * Joining is member self-service through {@link JoiningService} (identify,
 * resolve, verify, consent, enrol) or HR-assisted joining in person — and in
 * both cases the enrolment step names a consent record, and this service
 * refuses to proceed without one. Consent before mandate, enforced: no
 * consent record, no mandate, no deduction.
 *
 * <p>The member row already exists by the time this runs: invitation loads
 * the roster into members with status {@code invited}, and the joining flow
 * resolves the worker to that row. Enrolment does not create members; it
 * moves one from invited (or declined, re-joining at a later window) to
 * enrolled, issues the CSP-ID, sets the tier, creates the mandate, and
 * records the beneficiaries.
 *
 * <p>Three things have to be true before somebody is enrolled:
 *
 * <ol>
 *   <li><b>They are who the source says they are.</b> Resolved from the
 *       payroll record and, where a NIN was given, confirmed against NIMC —
 *       by the joining flow, before this step.
 *   <li><b>They agreed.</b> A consent record naming this member, carrying the
 *       payroll deduction scope, that no mandate has used yet.
 *   <li><b>They are told.</b> A member who never hears they joined will not
 *       know there is anything for their family — so the SMS goes after the
 *       commit, and a failure to send it does not un-enrol them.
 * </ol>
 */
public interface EnrolmentService {

  // ── Is this person who payroll says ─────────────────────────────────────────

  public record Identity(
      boolean verified, String reason, String fullName, LocalDate dateOfBirth, String reference) {}

  /**
   * Check a NIN against NIMC.
   *
   * <p>Nothing is written down on a failure, and nothing is written down on success either — this
   * returns an answer and the caller decides. That matters because a half-enrolled member is worse
   * than an unenrolled one: they believe they are a member.
   *
   * <p>The NIN never reaches the replay log, the application log, or this method's return value.
   * Only the answer does.
   */
  Identity verifyIdentity(String rawNin, String fullName, LocalDate dateOfBirth);

  // ── Put them on the scheme ──────────────────────────────────────────────────

  public record NewBeneficiary(String name, String relation, String msisdn, int sharePct) {}

  public record Enrolled(
      UUID memberId,
      String cspId,
      String tier,
      long contributionMinor,
      LocalDate memberSince,
      UUID mandateId,
      boolean beneficiariesNamed) {}

  /**
   * Enrol an invited member, on the back of a consent record.
   *
   * <p>One transaction, on purpose. A member who exists with no mandate, or a
   * mandate with no consent behind it, is a record somebody reconciles by hand
   * later — and "later" here means at a benefit request, which is the worst
   * possible time.
   *
   * <p>The consent record must name this member, carry the payroll deduction
   * scope, and not already authorise a mandate. The tier must be an active
   * tier. The member must be invited — or declined and re-joining at a later
   * window. Anything else is refused, not worked around.
   *
   * <p>The SMS goes after the commit rather than inside it. A message telling
   * somebody they are a member, sent from a transaction that then rolls back,
   * is worse than no message.
   */
  Enrolled enrol(
      UUID memberId, String tierId, UUID consentRecordId, List<NewBeneficiary> beneficiaries);

  // ── helpers ────────────────────────────────────────────────────────────────

  /**
   * "Adaeze Okafor" from "Adaeze Nkiru Okafor", and from "OKAFOR, ADAEZE NKIRU".
   *
   * <p>What the app greets somebody with, and what the invitation SMS says. A middle name on a home
   * screen reads as a form rather than a greeting, and the full name stays on the record for
   * benefit requests.
   *
   * <p>The comma is the half of this that matters. Half of payroll exports write a name surname
   * first — "UMOH, BLESSING UCHE" — and taking the first and last words of that greets somebody as
   * "UMOH, UCHE", which is not a name anybody has ever been called. So a comma is read as the
   * boundary it is and the surname goes to the back.
   */
  static String shortNameOf(String fullName) {
    var trimmed = fullName.trim();

    var comma = trimmed.indexOf(',');
    if (comma > 0) {
      var surname = trimmed.substring(0, comma).trim();
      var given = trimmed.substring(comma + 1).trim().split("\\s+");
      if (!surname.isEmpty() && given.length > 0 && !given[0].isEmpty()) {
        return given[0] + " " + surname;
      }
    }

    var parts = trimmed.split("\\s+");
    return parts.length <= 2 ? trimmed : parts[0] + " " + parts[parts.length - 1];
  }
}
