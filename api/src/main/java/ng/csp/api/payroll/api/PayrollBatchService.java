package ng.csp.api.payroll.api;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.integration.IppisDeduction;

/**
 * The payroll batch engine (final design §6, §8.6).
 *
 * <p>The monthly cycle, six steps, against the mandate register:
 *
 * <ol>
 *   <li><b>Mandate register.</b> The live list of members with an active deduction mandate. Only
 *       members who opted in appear — a mandate is created at enrolment, changed at tier windows,
 *       and stopped on exit.
 *   <li><b>Batch build.</b> One deduction batch per MDA per payroll month, built from the register,
 *       with control totals (line count, total amount, hash total of service numbers). Built by a
 *       maker, authorised by a checker — no single person builds and approves the same batch.
 *   <li><b>IPPIS validates and deducts.</b> The instruction file goes to IPPIS (via the agreed
 *       OAGF route; the mock adapter in mock mode). IPPIS validates service numbers against the
 *       payroll and deducts at source before net pay.
 *   <li><b>Bulk settlement + remittance file.</b> One bulk settlement per MDA lands with a
 *       remittance file: what was deducted, per member, and what was not, with reasons.
 *   <li><b>Ledger posting.</b> Each member's contribution ledger is posted <em>from the remittance
 *       file — never from the instruction file</em>. A month shows as received only when the
 *       remittance says so.
 *   <li><b>Reconciliation and reversal batch.</b> The remittance is reconciled line by line
 *       against the instruction: matched, partial (less than expected), or rejected (not deducted).
 *       Differences go to the exceptions queue; corrections and reversals go out as a reversal
 *       batch, never as a quiet edit to the ledger.
 * </ol>
 *
 * <p>Discipline that holds across all six steps (§6.2): cut-off (mandate changes close on a fixed
 * day; here the build reads the register as it stands for the month, and a mandate whose
 * {@code effective_from} falls after the month is not in it); control totals (a file whose totals
 * do not match is rejected whole); idempotency (a re-sent remittance cannot double-post — the
 * unique index on {@code (batch_id, member_id, period)} backs it); partial and rejected lines
 * (a partial posts what arrived and flags the shortfall; a rejected line posts nothing and
 * creates an exception with the reason — neither is silently dropped); reversibility (the ledger
 * is append-only, so a correction is a new reversing entry, never an edit).
 *
 * <p>There is no per-person debit here, no real-time collection, and no direct debit against a
 * member's bank account for serving staff. Contributions come from the payroll run, or from a
 * reversal batch. Nothing else.
 *
 * <p>Implemented by {@code PayrollBatchServiceImpl}; callers inject this interface. The nested records
 * are the shapes callers read, so they live here, on the contract, rather than on the
 * implementation.
 */
public interface PayrollBatchService {

  // ── Views ──────────────────────────────────────────────────────────────────

  /** A batch (§10 Batch), as the console reads one. */
  public record BatchView(
      UUID batchId,
      UUID cycleId,
      String batchType,
      UUID reversalOf,
      LocalDate payrollMonth,
      String mda,
      int lineCount,
      long totalAmountMinor,
      String hashTotal,
      String status,
      UUID createdBy,
      UUID authorisedBy,
      Instant submittedAt,
      Instant createdAt) {}

  /** One line of a batch (§10 BatchLine). */
  public record BatchLineView(
      UUID lineId,
      UUID mandateId,
      UUID memberId,
      String serviceNo,
      String cspId,
      long expectedAmountMinor,
      Long actualAmountMinor,
      String status,
      String reason) {}

  /** One line of a reversal batch: the member, how much of their posted contribution comes back, and why. */
  public record ReversalLine(UUID memberId, long amountMinor, String reason) {}

  /** What ingesting a remittance did. */
  public record IngestResult(int posted, int partial, int rejected, int exceptions, String status) {}

  /** What reconciling a batch did. */
  public record ReconcileResult(int rejected, int exceptions, String status) {}

  // ── Step 2: batch build ────────────────────────────────────────────────────

  /**
   * Build the month's deduction batch for one MDA, from the mandate register.
   *
   * <p>The maker. A second build for the same month and MDA is refused — the register is the same
   * either way, so a second batch would deduct the same members twice.
   *
   * <p>Consent before mandate, enforced at the build as well as at enrolment: a batch is only
   * built from active mandates whose consent record carries the payroll deduction scope for that
   * member. An active mandate without a valid consent behind it refuses the whole build, loudly
   * — it is never silently left out of the file, because a member deducted without consent is
   * worse than a batch that was not built.
   */
  public BatchView buildBatch(
      SessionUser maker, UUID sponsorId, LocalDate payrollMonth, String mda);

  // ── Maker–checker authorisation ────────────────────────────────────────────

  /**
   * Authorise a draft batch.
   *
   * <p>The checker's half. The aspect checks the caller holds the committing permission; this
   * method checks the caller is not the person who built the batch — the database refuses it too
   * (see the CHECK on payroll_batches), because the constraint is the guarantee and this is the
   * message a person can act on. Like closing a cycle, there is no separate proposal: the batch
   * itself is the proposal.
   */
  public BatchView authoriseBatch(SessionUser checker, UUID batchId);

  // ── Step 3: the instruction file ───────────────────────────────────────────

  /**
   * The deduction instruction file for a batch (§12.3).
   *
   * <p>One line per member: batch, month, MDA, service number, CSP-ID, amount in naira, and a
   * line hash. The file is generated from the batch lines, never hand-edited — the totals on the
   * batch are the totals of the file, because they were computed from the same lines.
   */
  public String instructionCsv(UUID batchId);

  /**
   * Submit an authorised batch to IPPIS.
   *
   * <p>Submitting validates, it does not apply: the deduction happens on the payroll run, and the
   * outcome arrives later as a remittance file. The control totals are recomputed from the lines
   * first — a file whose totals do not match is rejected whole, not partially applied. Nothing is
   * posted to the ledger here: a month shows as received only when the remittance says so.
   */
  public BatchView submitBatch(SessionUser actor, UUID batchId);

  // ── Step 5: ledger posting, from the remittance ────────────────────────────

  /**
   * Post a remittance to the ledger.
   *
   * <p>From the remittance file — never from the instruction file. Each line is decided once:
   * matched posts the full amount, partial posts the amount actually received, rejected posts
   * nothing. Lines the remittance says nothing about stay pending here; reconciliation decides
   * them. Re-posting the same remittance changes nothing: the contribution insert is guarded by
   * the unique index on {@code (batch_id, member_id, period)}, and lines already decided are
   * not decided again — so a re-sent file cannot double-post a contribution.
   */
  public IngestResult ingestRemittance(
      SessionUser actor, UUID batchId, List<IppisDeduction.RemittanceLine> remittance);

  /**
   * Ingest a remittance file (§12.3): {@code batch_id,service_no,deducted_amount,status,reason},
   * amounts in naira.
   */
  public IngestResult ingestRemittanceCsv(SessionUser actor, UUID batchId, String csv);

  /** Read the remittance through the IPPIS adapter and ingest it. The demo path. */
  public IngestResult ingestMockRemittance(SessionUser actor, UUID batchId);

  /** Build a sample remittance return CSV stamped with this batch's UUID and member lines. */
  public String sampleRemittanceCsv(UUID batchId);

  // ── Step 6: reconciliation ─────────────────────────────────────────────────

  /**
   * Reconcile a batch against its remittance.
   *
   * <p>Every line must end matched, partial, or rejected. A line the remittance said nothing
   * about is rejected here — not deducted, with the reason on the record — and an exception is
   * raised for it. Nothing is silently dropped: reconciling is the step that makes the absence
   * of a line a decision somebody can see. Reconciling an already reconciled batch is a no-op.
   */
  public ReconcileResult reconcileBatch(SessionUser actor, UUID batchId);

  // ── Reversal batches (§6.2) ────────────────────────────────────────────────

  /**
   * Build a reversal batch against a reconciled batch.
   *
   * <p>A reversal is itself a batch, with its own control totals and its own maker–checker
   * authorisation — the correction is never a quiet edit to the ledger. Each line names a member
   * whose contribution was posted from the original batch and how much of it comes back, and
   * why. A reversal cannot exceed what was posted.
   */
  public BatchView createReversalBatch(
      SessionUser maker, UUID originalBatchId, List<ReversalLine> lines);

  /**
   * Post an authorised reversal batch to the ledger.
   *
   * <p>Each line writes a reversing contribution: source {@code reversal}, status
   * {@code reversed}, linked to the original contribution through
   * {@code reverses_id}. The original row stays exactly as it was — the ledger is append-only,
   * so the member can see what was taken and what was given back. Posting twice is a no-op:
   * the unique index on {@code (batch_id, member_id, period)} refuses the second insert.
   */
  public BatchView postReversal(SessionUser actor, UUID reversalBatchId);

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** A batch and its lines, for the console. */
  public BatchView getBatch(UUID batchId);

  /**
   * One sponsor's batches, newest month first, for the console batch-history view.
   *
   * <p>Filtered, not paged: the filters are the month, the lifecycle status, and the batch type,
   * and a sponsor builds at most a few batches a month. The join to the cycle is the sponsor
   * fence — a batch names its sponsor only through its cycle, and payroll batches carry no
   * row-level policy of their own.
   */
  public List<BatchView> listBatches(
      UUID sponsorId, LocalDate month, String status, String batchType);

  public List<BatchLineView> lines(UUID batchId);

  // ── Control totals ─────────────────────────────────────────────────────────

  /**
   * The hash total: SHA-256 over the sorted service numbers, joined with '|'.
   *
   * <p>A file that gained or lost a member has a different hash even when the money agrees, and a
   * file whose lines were reordered has the same one — the sort is what makes the total about the
   * set, not the sequence.
   */
  public static String hashTotal(List<String> serviceNos) {
    var sorted = serviceNos.stream().sorted().toList();
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      var bytes = digest.digest(String.join("|", sorted).getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(bytes);
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }
}
