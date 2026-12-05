package ng.csp.api.enrolment.api;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;

/**
 * Joining the scheme, the way the design has it (final design §4.2).
 *
 * <p>Five steps, self-service, no accounts:
 *
 * <ol>
 *   <li><b>Identify.</b> The worker enters their NIN or service number.
 *   <li><b>Resolve.</b> The scheme looks them up in the source (the IPPIS
 *       payroll record, §11) and shows the matched record for confirmation.
 *   <li><b>Verify.</b> A one-time code goes to the phone on record.
 *   <li><b>Confirm and consent.</b> One screen shows what was loaded, from
 *       where, what it will be used for, the contribution, the benefit, and
 *       the deduction mandate — and the worker explicitly agrees. This screen
 *       is the NDPA consent record.
 *   <li><b>Enrol.</b> CSP-ID issued, tier set, beneficiaries nominated, and
 *       the mandate joins the next payroll batch.
 * </ol>
 *
 * <p>Enrolment is member self-service plus HR-assisted joining as the
 * fallback (§4.3): a worker with no phone on record, or a record that does
 * not resolve cleanly, joins in person at their MDA, and an HR officer
 * records the consent as {@code assisted}.
 *
 * <p>Nothing here enrols anyone without a consent record. The consent step
 * writes the row; the enrol step names it, and {@link EnrolmentService}
 * refuses to proceed without one. Consent before mandate, enforced.
 *
 * <p>Every step runs unscoped and enforces its own scoping instead: before
 * verification the joining id is the bearer (an unguessable UUID minted at
 * resolve time), and after verification the session is bound to the resolved
 * member id (Appendix B.1) and every step checks the two agree.
 */
public interface JoiningService {

  // ── Records on the wire ────────────────────────────────────────────────────

  public record Resolved(
      UUID joiningId,
      UUID memberId,
      String fullName,
      String mda,
      String grade,
      String maskedPhone,
      boolean needsReview,
      String reviewReason,
      String status,
      String cspId) {}

  public record Challenge(UUID challengeId, long expiresIn, String devCode) {}

  public record Verified(String accessToken, long expiresIn, UUID memberId, String cspId) {}

  public record TierOption(
      String tierId,
      String name,
      long contributionMinor,
      long benefitMinor,
      Long takeHomeMinor,
      boolean recommended) {}

  public record ConsentPreview(
      String fullName,
      String mda,
      String grade,
      Long grossPayMonthlyMinor,
      String source,
      String recommendedTierId,
      List<TierOption> tiers) {}

  public record Consented(
      UUID consentRecordId, String tierId, long contributionMinor, long benefitMinor) {}

  public record ReviewItem(
      UUID profileId,
      String fullName,
      String mda,
      String grade,
      String reviewNote,
      Instant retrievedAt) {}

  /**
   * Where a joining stands, for resuming it.
   *
   * <p>{@code status} is the member's status when a member is resolved (invited, enrolled,
   * declined, exited), {@code under_review} while the record waits for HR, {@code rejected} when
   * HR turned the case away, and {@code unresolved} when no member was resolved and no review is
   * open. {@code reviewReason} is the queue's reason — a name mismatch, a missing invitation —
   * or null when there is none.
   */
  public record JoiningStatus(
      UUID joiningId,
      String status,
      UUID memberId,
      boolean needsReview,
      String reviewReason) {}

  /** The consent record a joining made, read back with the tier it authorised. */
  public record ConsentReadBack(
      UUID consentRecordId,
      String tierId,
      Long contributionMinor,
      Long benefitMinor,
      Instant consentedAt,
      String method) {}

  // ── Step 1 + 2: identify and resolve ───────────────────────────────────────

  /**
   * Look the worker up in the source and snapshot what it returned.
   *
   * <p>The snapshot is a {@code source_profiles} row and its id is the joining
   * id the rest of the flow carries. Nothing is resolved twice: the consent
   * screen shows what this lookup returned, and the audit trail can point at
   * it.
   *
   * <p>A lookup that does not resolve cleanly does not fail the worker. It
   * goes to the manual-review queue with a reason, and the worker is told
   * what is happening and what to bring (§4.3).
   */
  Resolved identify(String identifier);

  // ── Step 3: verify ─────────────────────────────────────────────────────────

  /**
   * Send the one-time code to the phone on record.
   *
   * <p>The code goes only to a number the source record holds. A member with
   * no phone on record cannot be verified this way — that is the HR-assisted
   * path, in person at their MDA, not a code to a number somebody typed in.
   *
   * <p>This is the general member verification of Appendix B.1, not only the
   * joining step: an enrolled member runs the same identify → resolve →
   * verify to open a fresh short-lived session and goes straight in. The
   * consent and enrolment steps below are the joining-only part, and they
   * still refuse somebody who is already a member.
   */
  Challenge sendCode(UUID joiningId);

  /**
   * Exchange the code for a short-lived verification session.
   *
   * <p>Minutes, bound to this one member, no refresh token (Appendix B.1).
   * The session permits viewing and confirming this member's data and nobody
   * else's — every later step checks the token's member against the joining
   * record.
   */
  Verified verifyCode(UUID joiningId, UUID challengeId, String code);

  /**
   * Where this joining stands, for resuming it.
   *
   * <p>A pure read: it creates no session and mints no token. The joining id is the bearer here,
   * as on the code step — an unguessable UUID minted at resolve time — and what comes back is
   * the status, not the record: no name, no phone, nothing to reuse.
   */
  JoiningStatus status(UUID joiningId);

  // ── Step 4: confirm and consent ────────────────────────────────────────────

  /**
   * What the consent screen shows: what was loaded, from where, the tiers
   * with their own numbers, and the recommended tier for this grade.
   *
   * <p>The take-home figure is the pay on record less the contribution. Where
   * the source supplied no pay figure it is absent rather than invented —
   * the worker still sees the contribution and the benefit, which are the
   * figures the mandate commits them to.
   */
  ConsentPreview consentPreview(UUID joiningId, SessionUser session);

  /**
   * The consent record itself: scope, method, timestamp, artefact.
   *
   * <p>The artefact is the joining lookup that was verified — the receipt, not
   * the NIN. A member who has not been verified cannot reach this step: the
   * session is the proof, and the check below is what makes that true.
   */
  Consented consent(UUID joiningId, SessionUser session, String tierId);

  /**
   * Read back the consent record this joining made.
   *
   * <p>The record this joining's consent step wrote — found by its artefact, {@code
   * joining:<joiningId>}, latest first. The tier and its figures come from the mandate that
   * consent authorised: a consent record itself names no tier, so before enrolment creates the
   * mandate those three are null rather than invented — the consent step's own response already
   * gave the worker the figures, and this read-back is the record, not a second offer.
   */
  ConsentReadBack consentRecord(UUID joiningId, SessionUser session);

  /**
   * Record a consent for a member.
   *
   * <p>Used by the self-service flow (method {@code one_time_code}) and by
   * HR-assisted joining (method {@code assisted}, with the officer's identity
   * in {@code givenBy}). The scope is always the full three: identity
   * verification, the payroll deduction mandate, and benefit administration —
   * a consent that does not cover the mandate cannot authorise one.
   */
  UUID recordConsent(
      UUID memberId, String tierId, String method, String artefactRef, UUID givenBy);

  // ── Step 5: enrol ──────────────────────────────────────────────────────────

  /**
   * Enrol, on the back of the consent record this joining produced.
   *
   * <p>The consent record is named, not implied: {@link EnrolmentService}
   * loads it, checks it belongs to this member and carries the payroll
   * deduction scope, and refuses without it.
   */
  EnrolmentService.Enrolled enrol(
      UUID joiningId,
      SessionUser session,
      String tierId,
      UUID consentRecordId,
      List<EnrolmentService.NewBeneficiary> beneficiaries);

  // ── Declining ──────────────────────────────────────────────────────────────

  /**
   * Record a decline. They are not chased, and they can join at the next
   * enrolment window (§4.3). Declining changes nothing about their
   * employment, pay, or statutory cover.
   */
  String decline(UUID joiningId, SessionUser session);

  // ── HR-assisted joining ────────────────────────────────────────────────────

  /**
   * Join in person at the MDA (§4.3).
   *
   * <p>The officer verifies the worker with documents, the consent is
   * recorded as {@code assisted} with the officer's identity on it, and the
   * enrolment runs on the same consent-gated path as self-service. There is
   * no officer-only enrolment that skips consent.
   */
  EnrolmentService.Enrolled assistedEnrol(
      UUID sponsorId,
      SessionUser admin,
      String nin,
      String serviceNo,
      String tierId,
      List<EnrolmentService.NewBeneficiary> beneficiaries);

  // ── The manual-review queue ────────────────────────────────────────────────

  /** The cases waiting for an HR officer at one MDA, oldest first. */
  List<ReviewItem> listReviews(UUID sponsorId);

  /**
   * Resolve a review case.
   *
   * <p>{@code cleared} means the officer verified the worker with documents
   * and the worker can now identify again and proceed; {@code rejected} turns
   * the case away with the reason in the note. Either way the decision and
   * the officer behind it are on the audit trail.
   */
  ReviewItem resolveReview(
      UUID sponsorId, SessionUser admin, UUID profileId, String decision, String note);
}
