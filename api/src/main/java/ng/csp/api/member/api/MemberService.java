package ng.csp.api.member.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.member.CardQr;

/** A member's own record: dashboard, card, mandate, ledger, beneficiaries, dependants. */
public interface MemberService {

  // ── Records on the wire ────────────────────────────────────────────────────

  public record MemberInfo(String name, String fullName, String cspId, String grade) {}

  public record SponsorInfo(
      UUID id, String type, String name, String shortName, String method, String rail, String ref) {}

  /**
   * The family benefit a member holds, and what it costs them.
   *
   * <p>The contribution is here rather than worked out by a screen: the family-benefit page adds
   * it to the dependants' contributions to show one figure somebody is deciding about, and a
   * client that multiplies is a client that can be out of date about money.
   */
  public record BenefitInfo(String tier, long benefitAmountMinor, long contributionMinor, LocalDate memberSince) {}

  public record CollectionInfo(
      String state, LocalDate lastPeriod, LocalDate nextDate, Instant answerDueAt) {}

  /** Ranked by the server. Three surfaces render this and they must agree. */
  public record Attention(String key, String severity) {}

  public record Summary(
      MemberInfo member,
      SponsorInfo sponsor,
      BenefitInfo benefit,
      CollectionInfo collection,
      List<Attention> attention) {}

  /**
   * One call paints the whole dashboard.
   *
   * <p>{@code attention} is ranked here rather than in the client, because three surfaces render it
   * and they must agree on what the most important thing is. Letting each decide is how the phone
   * nags about a beneficiary while the web nags about a late deduction, for the same person, on the
   * same morning.
   */
  Summary summary(UUID memberId, Instant now);

  // ── Card ───────────────────────────────────────────────────────────────────

  public record Card(
      String cspId,
      String tier,
      LocalDate memberSince,
      String collectedBy,
      String qrPayload,
      /**
       * The same payload as a PNG data URI, because nothing was drawing it.
       *
       * <p>See {@link CardQr}: rendered here rather than on each surface, so the phone does not
       * carry a native SVG module to draw one square.
       */
      String qrImage,
      String signature,
      Instant expiresAt) {}

  Card card(UUID memberId, CardSigner signer, CardQr qr);

  /** Narrow seam so {@link MemberService} does not depend on the crypto. */
  public interface CardSigner {
    SignedCard sign(String cspId, String tier, LocalDate memberSince);
  }

  public record SignedCard(String qrPayload, String signature, Instant expiresAt) {}

  // ── Mandate ────────────────────────────────────────────────────────────────

  /** A member's deduction mandate (§10 Mandate), as the member screens read it. */
  public record MandateView(
      UUID mandateId,
      String status,
      String tierId,
      long contributionMinor,
      LocalDate effectiveFrom,
      String mda) {}

  /**
   * A member's own deduction mandate.
   *
   * <p>The row-level policy on mandates is sponsor-or-unscoped — a member-scoped connection sees
   * no mandate row at all — so this reads unscoped. The fence is the member id, which the caller
   * takes from the verified session, never from a request parameter: a member reads their own
   * mandate and nobody else's. The latest mandate by effective date is the live one; an exited
   * member's is the ended one, which is still their mandate to see. No mandate at all is a 404,
   * not an empty mandate — a member with no mandate has nothing deducted, and a screen must not
   * invent a contribution from an absent row.
   */
  MandateView mandate(UUID memberId);

  // ── Ledger ─────────────────────────────────────────────────────────────────

  public record LedgerRow(
      LocalDate period,
      long amountMinor,
      String source,
      String status,
      String railRef,
      Instant receivedAt,
      UUID reversesId) {}

  public record Totals(long paidMinor, int monthsCovered) {}

  public record Ledger(List<LedgerRow> rows, Totals totals) {}

  Ledger contributions(UUID memberId, LocalDate from, LocalDate to, String status, int limit);

  // ── Beneficiaries ──────────────────────────────────────────────────────────

  /**
   * A beneficiary as the member sees them.
   *
   * <p>No NIN. It is L3 and stored only as an HMAC plus ciphertext, so there is nothing to show
   * that is not either useless or a leak. {@code ninOnFile} is what a member actually needs to
   * know — whether a benefit request will move in days or in weeks.
   */
  public record Person(
      UUID id, String name, String relation, String msisdn, boolean ninOnFile, int sharePct) {}

  public record BeneficiarySet(List<Person> people, Instant lastConfirmedAt) {}

  BeneficiarySet beneficiaries(UUID memberId);

  public record PersonInput(String name, String relation, String msisdn, String nin, int sharePct) {}

  /**
   * Replace the whole set in one transaction.
   *
   * <p>PUT rather than PATCH deliberately: a half-saved split — 60% here, nothing there — is the one
   * state this record must never be in, and the only way to guarantee that is to make a partial
   * update unexpressible.
   */
  void replaceBeneficiaries(SessionUser session, List<PersonInput> people);

  Instant confirmBeneficiaries(SessionUser session);

  // ── Dependants ─────────────────────────────────────────────────────────────

  /**
   * Somebody on a member's record.
   *
   * <p>A dependant is a person, not a priced line: benefit amounts come from the tier/fund rules,
   * so there is no per-dependant amount here to quote, add, or remove.
   */
  public record Dependant(UUID id, String name, String relation, LocalDate dob, boolean active) {}

  List<Dependant> dependants(UUID memberId);

  public record RemovedDependant(String name, LocalDate effectiveFrom) {}

  /**
   * Take a dependant off the record.
   *
   * <p>Deactivated, not deleted. The row is what says this person was on the record from March to
   * September. Nothing is priced here: there is no per-dependant amount to stop, because benefit
   * amounts come from the tier/fund rules.
   */
  RemovedDependant removeDependant(UUID memberId, UUID dependantId);

  public record AddedDependant(String name, LocalDate effectiveFrom) {}

  /**
   * Add a dependant to the record.
   *
   * <p>A person on the record, not a priced line: no amount is quoted, because the family benefit
   * is set by the member's tier, not by who is named here.
   */
  AddedDependant addDependant(UUID memberId, String name, String relation, LocalDate dob);
}
