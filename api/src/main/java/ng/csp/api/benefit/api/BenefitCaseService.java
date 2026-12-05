package ng.csp.api.benefit.api;

import java.io.InputStream;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.evidence.Evidence;

/**
 * Benefit cases (§7, §8.9): eight kinds of benefit request, from notification to payment.
 *
 * <p>The flow is notification → verification → decision → payment → record.
 * The design doc (§7) defines only the death benefit — the family benefit
 * for a member who has died, paid to the nominated beneficiary's verified
 * account. Sam approved four more kinds on Dec 4, 2026, with the amounts
 * and papers in the build brief as their spec, and the Dec 4 alignment to
 * the proposal added three more: accidental death pays the life benefit
 * plus an additional accidental-death benefit per tier, temporary
 * disability pays a weekly rate for up to twelve weeks of incapacity, and
 * education support pays a flat ₦250,000 after an eligible death. The
 * funeral advance is a flat ₦250,000 paid fast for burial and is
 * ADDITIONAL to the family benefit, never deducted from it (proposal
 * §9.6). The amounts come from the served benefit-amounts configuration,
 * never from a constant here.
 *
 * <p>Implemented by {@code BenefitCaseServiceImpl}; callers inject this interface. The nested records
 * are the shapes callers read, so they live here, on the contract, rather than on the
 * implementation.
 */
public interface BenefitCaseService {

  public record Opened(String caseRef, List<String> requiredDocs) {}

  /**
   * Report what happened — the notification step (§7 step 1).
   *
   * <p>A next of kin can do this, which is the point: the person the benefit is about may have
   * died. What they cannot do is change who gets paid, and that separation lives in the role
   * rather than in this method. A member may also report it; a living member reporting their own
   * death is not a case this design has, so the only reporters are the member's session and the
   * next of kin bound to that member.
   *
   * @param kind which benefit is being requested, on the wire
   *     ({@code "death" | "accidental_death" | "accident" | "sickness" |
   *     "disability" | "temporary_disability" | "funeral_advance" |
   *     "education_support"}); the documents the case asks for follow the kind.
   *     The answers carry the kind's inputs: {@code disability_subtype}
   *     for a disability case, {@code medical_bills} (whole naira) for an
   *     accident case, {@code weeks} (1–12) for a temporary-disability case.
   */
  public Opened open(SessionUser session, String reporterRelation, UUID beneficiaryId, Object answers, String kind);

  /**
   * Report a death — the notification step (§7 step 1), before kinds existed.
   *
   * <p>Kept so the callers that only ever opened death cases keep working:
   * a case opened without a kind is a death case.
   */
  public default Opened open(SessionUser session, String reporterRelation, UUID beneficiaryId, Object answers) {
    return open(session, reporterRelation, beneficiaryId, answers, "death");
  }

  public record Stage(String key, String state, Instant at, String actor, String note) {}

  public record Document(String key, String state, String filename, Instant uploadedAt) {}

  public record BenefitOfficer(String name, String office) {}

  public record CaseDetail(
      String ref, String kind, String status, Long amountMinor,
      /** The benefit this kind pays for this member's tier — the computed payable, before any decision. */
      Long tierAmountMinor,
      /**
       * Funeral advance already paid to this member's family. Recorded so
       * the assessor sees it; additional to the family benefit, never
       * deducted from it (proposal §9.6).
       */
      long funeralAdvanceMinor,
      /** The payable broken into its parts, in minor — they sum to the payable. */
      Map<String, Long> components,
      /** The member's tier code, so a client can price the case from the served configuration. */
      String tier,
      /** The disability assessment (§9.3 scale), on disability cases; null otherwise. */
      String disabilitySubtype,
      /** Total medical bills, in minor, on accident cases — the reimbursement is min(bills, tier limit). */
      Long medicalBillsMinor,
      /** Weeks of incapacity (1–12), on temporary-disability cases; null otherwise. */
      Integer weeks,
      BenefitOfficer benefitOfficer, List<Stage> stages, List<Document> documents) {}

  /**
   * Read a benefit case by its reference.
   *
   * <p>{@code stages} is the audit log itself rather than a summary of it — the same rows, in the
   * same order, that the beneficiary is read back.
   */
  public CaseDetail byRef(SessionUser session, String ref);

  public record DocumentResult(String docKey, int outstanding) {}

  /**
   * Somewhere to put one document, and permission to put it there.
   *
   * <p>Two calls rather than one, because the bytes do not come through this service: the client
   * asks where to send the file, sends it to object storage itself, and then confirms. Ten
   * megabytes of scanned certificate through a request thread is a thread spent copying, and on a
   * benefit surge those threads are wanted for cases.
   *
   * <p>The storage key is chosen here and never accepted from the caller. A key a caller picks is a
   * path a caller can traverse, and until this existed the API wrote down whatever string it was
   * handed.
   */
  public Evidence.Upload beginUpload(
      SessionUser session, String ref, String docKey, String filename,
      String contentType, int byteSize);

  /**
   * Confirm the bytes arrived.
   *
   * <p>Checked against the store rather than believed. A client that says it uploaded and did not
   * — a dropped connection, a cancelled request, a presigned URL that expired mid-transfer — would
   * otherwise move the case to verification with nothing behind the row, and the first person to
   * find out would be the benefit officer with an empty document to read.
   */
  public DocumentResult attachDocument(SessionUser session, String ref, String docKey);

  /** A stored document, ready to stream. */
  public record StoredDocument(String filename, String contentType, InputStream body) {}

  /**
   * Read a document back.
   *
   * <p>A benefit officer may read anybody's, because deciding a case means looking at the
   * certificate; everybody else may read only their own, checked against the case's member rather
   * than against the reference, which is guessable enough to matter.
   */
  public StoredDocument document(SessionUser session, String ref, String docKey);

  /** Enough to be sure of the person, and no more. */
  public record Subject(String name, String cspId) {}

  public Subject subject(SessionUser session);

  public record MyCase(
      String ref, String kind, String status, Long amountMinor, Instant reportedAt,
      String tier, String disabilitySubtype, Long medicalBillsMinor, Integer weeks) {}

  /**
   * A member's own benefit cases, newest first.
   *
   * Without this the app cannot show a beneficiary the case they reported: it knows the reference
   * only for as long as the screen that created it is on screen, and after that there is nothing
   * to look up. The benefit officer's queue is not a substitute — it is a different role reading
   * every member's cases, and RLS refuses it here for exactly that reason.
   *
   * Scoped by the session's member id rather than by a parameter, so there is no request shape in
   * which one member asks for another's.
   */
  public List<MyCase> mine(SessionUser session);

  /**
   * A benefit case on a sponsor's member, as the sponsor may see it.
   *
   * <p>Deliberately thin, and the thinness is the product. A sponsor is the employer: they need to
   * know a case exists so an HR officer can be kind to a family walking into their office. They do
   * not need the cause of death, the medical documents, or the beneficiary's bank details, and
   * this record cannot carry them. The Benefit Fund checks membership against the contribution
   * ledger; no confirmation is asked of the sponsor, and no case waits on one (design §7).
   *
   * <p>The amount is not here either. What a family is paid is between them and the Benefit Fund;
   * an employer knowing their late colleague's household received ₦5,000,000 is a disclosure
   * nobody consented to. Aggregate figures are fine and are what the screen shows.
   */
  public record SponsorCase(
      String ref, String kind, String status, Instant reportedAt, String memberName, String cspId,
      /**
       * Whether the case is newly reported (status {@code reported}). The name is the
       * projection's: nothing is asked of the employer, and no case waits on an answer
       * from them — the Benefit Fund verifies the case from its own records.
       */
      boolean awaitingSponsor) {}

  public record SponsorCases(List<SponsorCase> cases, int open, int paidThisYear, long paidThisYearMinor) {}

  /**
   * Benefit cases on this sponsor's members.
   *
   * <p>Scoped by row-level security rather than by this query: the caller's scope is their own
   * sponsor, so a sponsor id in the request that is not theirs returns nothing rather than someone
   * else's members — see RlsScope and the members_by_rail policy.
   */
  public SponsorCases forSponsor(UUID sponsorId);

  public record QueueItem(
      String ref, String kind, String status, Instant reportedAt,
      String memberName, String cspId, int outstandingDocs, String mda,
      String tier, String disabilitySubtype, Long medicalBillsMinor, Integer weeks,
      Long amountMinor) {
    public QueueItem(
        String ref, String kind, String status, Instant reportedAt,
        String memberName, String cspId, int outstandingDocs) {
      this(ref, kind, status, reportedAt, memberName, cspId, outstandingDocs, null,
          null, null, null, null, null);
    }
  }

  /** The benefit officer's queue. A different role, and a different organisation. */
  public List<QueueItem> queue();

  /**
   * Decide a benefit case (§7 step 3).
   *
   * <p>The benefit amount comes from the scheme rules, not from the officer's judgement: an
   * approval sets the amount for the member's tier, and a caller-supplied amount that disagrees
   * with the tier is refused rather than recorded. A decline needs no amount.
   */
  public String decide(SessionUser session, String ref, String decision, String note, Long amountMinor);

  public record Paid(String ref, String status, String sessionId, long amountMinor, String accountName) {}

  /**
   * Send an approved benefit case's money (§7 step 4).
   *
   * <p>The last step of the product, and the one place in this system where a mistake cannot be
   * corrected by editing a row. Four things stand between an instruction and a wrong payment, and
   * none of them is a comment:
   *
   * <ol>
   *   <li>The case must already be approved. Paying an undecided case is not a shortcut, it is
   *       the control removed.
   *   <li>The payer is not the benefit officer — {@code PERM_BENEFIT_CASE_PAY} belongs to
   *       operations and {@code PERM_BENEFIT_CASE_DECIDE} to the benefit officer, and the
   *       {@code payer_is_not_decider} constraint says so again in the database, where it cannot
   *       be argued with.
   *   <li>The account is verified before anything is sent to it. The name the bank returns is what
   *       gets stored, because the point is to catch the digit that was typed wrong.
   *   <li>The case reference is the idempotency key. A second instruction for the same case is
   *       refused by a unique index in the replay log rather than by anyone remembering.
   * </ol>
   */
  public Paid pay(SessionUser session, String ref, String bankCode, String accountNumber);
}
