package ng.csp.api.payroll;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.MakerChecker;
import ng.csp.api.identity.Permission;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.integration.IntegrationException;
import ng.csp.api.integration.IppisDeduction;
import ng.csp.api.web.ApiException;
import ng.csp.api.util.Rows;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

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
 */
@Service
public class PayrollBatchService {

  private static final Logger log = LoggerFactory.getLogger(PayrollBatchService.class);

  private final JdbcClient db;
  private final IppisDeduction ippis;
  private final ObjectMapper json;

  public PayrollBatchService(JdbcClient db, IppisDeduction ippis, ObjectMapper json) {
    this.db = db;
    this.ippis = ippis;
    this.json = json;
  }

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

  private record RegisterLine(
      UUID mandateId, UUID memberId, String serviceNo, String cspId, long amountMinor) {}

  private record BatchRow(
      UUID id,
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

  private record LineRow(
      UUID id,
      UUID mandateId,
      UUID memberId,
      String serviceNo,
      String cspId,
      long expectedAmountMinor,
      Long actualAmountMinor,
      String status,
      String reason) {}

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
  @Transactional
  public BatchView buildBatch(
      SessionUser maker, UUID sponsorId, LocalDate payrollMonth, String mda) {
    maker.assertSponsorScope(sponsorId);
    var month = firstOfMonth(payrollMonth);
    var sponsor = sponsorOr404(sponsorId);
    if (!"payroll".equals(sponsor.method())) {
      throw ApiException.conflict(
          "no_batch_on_this_method",
          "Payroll batches are built for payroll sponsors. This sponsor does not collect by payroll.");
    }
    if (mda == null || mda.isBlank()) {
      throw ApiException.badRequest("Give the MDA this batch is for.");
    }

    var existing =
        db.sql(
                """
                SELECT count(*)::int FROM payroll_batches
                 WHERE payroll_month = :m AND mda = :mda AND batch_type = 'deduction'
                """)
            .param("m", month)
            .param("mda", mda)
            .query(Integer.class)
            .single();
    if (existing > 0) {
      throw ApiException.conflict(
          "batch_already_built",
          "A deduction batch already exists for %s, %s. Rebuilding it would deduct the same members twice."
              .formatted(mda, month));
    }

    // An active mandate with no valid consent behind it refuses the build.
    // The database already refuses a mandate with no consent record at all
    // (authorisation_ref is NOT NULL with a foreign key); this is the scope
    // half — a consent whose scope does not include the payroll deduction
    // cannot authorise a deduction, whoever recorded it.
    var withoutConsent =
        db.sql(
                """
                SELECT count(*)::int
                  FROM mandates m JOIN members mem ON mem.id = m.member_id
                 WHERE m.mda = :mda AND m.status = 'active' AND mem.status = 'enrolled'
                   AND m.effective_from <= :month
                   AND (m.effective_to IS NULL OR m.effective_to >= :month)
                   AND NOT EXISTS (
                     SELECT 1 FROM consent_records c
                      WHERE c.id = m.authorisation_ref
                        AND c.member_id = m.member_id
                        AND 'payroll_deduction' = ANY(c.scope))
                """)
            .param("mda", mda)
            .param("month", month)
            .query(Integer.class)
            .single();
    if (withoutConsent > 0) {
      throw ApiException.conflict(
          "mandate_without_consent",
          "%d active mandate(s) for %s have no consent record covering the payroll deduction. "
              + "No batch line may exist without a mandate, and no mandate without a consent record — "
              + "fix the mandates before building this batch.".formatted(withoutConsent, mda));
    }

    var register =
        db.sql(
                """
                SELECT m.mandate_id, m.member_id, mem.service_no, mem.csp_id,
                       m.monthly_contribution_minor
                  FROM mandates m JOIN members mem ON mem.id = m.member_id
                 WHERE m.mda = :mda AND m.status = 'active' AND mem.status = 'enrolled'
                   AND m.effective_from <= :month
                   AND (m.effective_to IS NULL OR m.effective_to >= :month)
                   AND EXISTS (
                     SELECT 1 FROM consent_records c
                      WHERE c.id = m.authorisation_ref
                        AND c.member_id = m.member_id
                        AND 'payroll_deduction' = ANY(c.scope))
                 ORDER BY mem.service_no
                """)
            .param("mda", mda)
            .param("month", month)
            .query(
                (rs, n) ->
                    new RegisterLine(
                        rs.getObject("mandate_id", UUID.class),
                        rs.getObject("member_id", UUID.class),
                        rs.getString("service_no"),
                        rs.getString("csp_id"),
                        rs.getLong("monthly_contribution_minor")))
            .list();
    if (register.isEmpty()) {
      throw ApiException.conflict(
          "no_active_mandates",
          "There are no active mandates with consent for %s in %s. Nothing to deduct."
              .formatted(mda, month));
    }

    var cycleId = cycleFor(sponsorId, sponsor.railCode(), month);
    var totals = totalsOf(register.stream().map(r -> r.serviceNo()).toList(),
        register.stream().mapToLong(RegisterLine::amountMinor).sum(), register.size());

    var batchId =
        db.sql(
                """
                INSERT INTO payroll_batches
                  (cycle_id, batch_type, payroll_month, mda, line_count, total_amount_minor,
                   hash_total, status, created_by)
                VALUES (:c, 'deduction', :m, :mda, :n, :total, :hash, 'draft', :by)
                RETURNING id
                """)
            .param("c", cycleId)
            .param("m", month)
            .param("mda", mda)
            .param("n", totals.lineCount())
            .param("total", totals.totalMinor())
            .param("hash", totals.hashTotal())
            .param("by", maker.userId())
            .query(UUID.class)
            .single();

    for (var line : register) {
      db.sql(
              """
              INSERT INTO payroll_batch_lines
                (batch_id, mandate_id, member_id, service_no, csp_id, expected_amount_minor)
              VALUES (:b, :mandate, :m, :no, :csp, :amt)
              """)
          .param("b", batchId)
          .param("mandate", line.mandateId())
          .param("m", line.memberId())
          .param("no", line.serviceNo())
          .param("csp", line.cspId())
          .param("amt", line.amountMinor())
          .update();
    }

    audit(maker, sponsorId, "batch.built", batchId,
        Map.of("payrollMonth", month.toString(), "mda", mda, "lines", register.size(),
            "totalMinor", totals.totalMinor()));
    log.info("batch {} built for {} {}: {} lines, {} kobo", batchId, mda, month,
        register.size(), totals.totalMinor());
    return getBatch(batchId);
  }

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
  @Transactional
  @MakerChecker(commits = Permission.BATCH_AUTHORISE, subject = "batch", requiresProposal = false)
  public BatchView authoriseBatch(SessionUser checker, UUID batchId) {
    var batch = loadBatch(batchId);
    if (!"draft".equals(batch.status())) {
      throw ApiException.conflict(
          "batch_not_draft", "Only a draft batch can be authorised. This one is " + batch.status() + ".");
    }
    if (checker.userId() != null && checker.userId().equals(batch.createdBy())) {
      throw ApiException.conflict(
          "maker_is_checker",
          "You built this batch. Someone else has to authorise it — that is the whole point of the check.");
    }
    db.sql(
            """
            UPDATE payroll_batches
               SET status = 'authorised', authorised_by = :u
             WHERE id = :id AND status = 'draft'
            """)
        .param("u", checker.userId())
        .param("id", batchId)
        .update();
    audit(checker, sponsorOf(batch), "batch.authorised", batchId, Map.of());
    return getBatch(batchId);
  }

  // ── Step 3: the instruction file ───────────────────────────────────────────

  /**
   * The deduction instruction file for a batch (§12.3).
   *
   * <p>One line per member: batch, month, MDA, service number, CSP-ID, amount in naira, and a
   * line hash. The file is generated from the batch lines, never hand-edited — the totals on the
   * batch are the totals of the file, because they were computed from the same lines.
   */
  public String instructionCsv(UUID batchId) {
    var batch = loadBatch(batchId);
    var lines = loadLines(batchId);
    var out = new StringBuilder("batch_id,payroll_month,mda,service_no,csp_id,amount,line_hash\n");
    for (var line : lines) {
      out.append(batchId).append(',')
          .append(batch.payrollMonth().toString().substring(0, 7)).append(',')
          .append(csvField(batch.mda())).append(',')
          .append(line.serviceNo()).append(',')
          .append(line.cspId() == null ? "" : line.cspId()).append(',')
          .append(nairaOf(line.expectedAmountMinor())).append(',')
          .append(lineHash(line.serviceNo(), line.expectedAmountMinor()))
          .append('\n');
    }
    return out.toString();
  }

  /**
   * Submit an authorised batch to IPPIS.
   *
   * <p>Submitting validates, it does not apply: the deduction happens on the payroll run, and the
   * outcome arrives later as a remittance file. The control totals are recomputed from the lines
   * first — a file whose totals do not match is rejected whole, not partially applied. Nothing is
   * posted to the ledger here: a month shows as received only when the remittance says so.
   */
  @Transactional
  public BatchView submitBatch(SessionUser actor, UUID batchId) {
    var batch = loadBatch(batchId);
    actor.assertSponsorScope(sponsorOf(batch));
    if (!"authorised".equals(batch.status())) {
      throw ApiException.conflict(
          "batch_not_authorised",
          "Only an authorised batch can be submitted. This one is " + batch.status() + ".");
    }
    var lines = loadLines(batchId);
    verifyTotals(batch, lines);

    var instruction =
        new IppisDeduction.DeductionInstruction(
            batchId.toString(),
            batch.payrollMonth().toString().substring(0, 7),
            batch.mda(),
            lines.stream()
                .map(l -> new IppisDeduction.DeductionLine(
                    l.serviceNo(), l.cspId(), l.expectedAmountMinor()))
                .toList());
    try {
      ippis.submit(instruction, "batch:" + batchId);
    } catch (IntegrationException.Refused refused) {
      throw ApiException.conflict("ippis_refused", refused.getMessage());
    } catch (IntegrationException.Unavailable unavailable) {
      throw ApiException.serviceUnavailable(
          "IPPIS is not answering at the moment. The batch is still authorised — try again shortly.");
    }

    db.sql(
            """
            UPDATE payroll_batches SET status = 'submitted', submitted_at = now()
             WHERE id = :id AND status = 'authorised'
            """)
        .param("id", batchId)
        .update();
    audit(actor, sponsorOf(batch), "batch.submitted", batchId,
        Map.of("lines", lines.size(), "totalMinor", batch.totalAmountMinor()));
    return getBatch(batchId);
  }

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
  @Transactional
  public IngestResult ingestRemittance(
      SessionUser actor, UUID batchId, List<IppisDeduction.RemittanceLine> remittance) {
    var batch = loadBatch(batchId);
    actor.assertSponsorScope(sponsorOf(batch));
    if (!List.of("submitted", "remitted", "reconciled").contains(batch.status())) {
      throw ApiException.conflict(
          "batch_not_submitted",
          "A remittance can only be ingested for a submitted batch. This one is " + batch.status() + ".");
    }
    db.sql("SELECT csp.ensure_contribution_partition(:p)")
        .param("p", batch.payrollMonth())
        .query(String.class)
        .single();

    var lines = loadLines(batchId);
    var byServiceNo = new java.util.HashMap<String, LineRow>();
    for (var line : lines) {
      byServiceNo.put(line.serviceNo(), line);
    }

    int posted = 0, partial = 0, rejected = 0, exceptions = 0;
    for (var entry : remittance) {
      var line = byServiceNo.get(entry.serviceNo());
      if (line == null) {
        // Real money, from a real person, unassignable to this batch. It is
        // recorded, not dropped: the exceptions queue is where it waits for
        // somebody to say who it belongs to.
        exceptions += raiseUnmatched(batch, entry);
        continue;
      }
      if (!"pending".equals(line.status())) {
        // Already decided by an earlier ingest of this file. Deciding it
        // again would post the contribution twice.
        continue;
      }
      switch (entry.status()) {
        case MATCHED -> {
          var received = entry.deductedAmountMinor();
          if (received != line.expectedAmountMinor()) {
            // The file says "matched" but the money disagrees with the
            // instruction. The money is the truth: post what arrived and
            // flag the shortfall, rather than trusting the label.
            posted += postContribution(batch, line, received);
            partial++;
            markLine(batch, line, "partial", received,
                "Remittance says matched but deducted %s of %s expected."
                    .formatted(nairaOf(received), nairaOf(line.expectedAmountMinor())));
            exceptions += raiseException(batch, line, "wrong_amount", line.expectedAmountMinor(),
                received, "Partial deduction: received less than instructed.");
          } else {
            posted += postContribution(batch, line, received);
            markLine(batch, line, "matched", received, null);
          }
        }
        case PARTIAL -> {
          if (entry.deductedAmountMinor() >= line.expectedAmountMinor()) {
            // The file says "partial" but the money is whole. The money is
            // the truth: a full deduction is matched, whatever the label says.
            posted += postContribution(batch, line, line.expectedAmountMinor());
            markLine(batch, line, "matched", line.expectedAmountMinor(), null);
          } else {
            posted += postContribution(batch, line, entry.deductedAmountMinor());
            partial++;
            markLine(batch, line, "partial", entry.deductedAmountMinor(),
                entry.reason() == null
                    ? "Partial deduction: received less than instructed."
                    : entry.reason());
            exceptions += raiseException(batch, line, "wrong_amount", line.expectedAmountMinor(),
                entry.deductedAmountMinor(),
                entry.reason() == null ? "Partial deduction." : entry.reason());
          }
        }
        case REJECTED -> {
          rejected++;
          markLine(batch, line, "rejected", 0L,
              entry.reason() == null ? "Not deducted." : entry.reason());
          exceptions += raiseException(batch, line, "no_deduction", line.expectedAmountMinor(),
              entry.deductedAmountMinor(),
              entry.reason() == null ? "Not deducted." : entry.reason());
        }
      }
    }

    db.sql("UPDATE payroll_batches SET status = 'remitted' WHERE id = :id AND status = 'submitted'")
        .param("id", batchId)
        .update();
    audit(actor, sponsorOf(batch), "batch.remittance_ingested", batchId,
        Map.of("posted", posted, "partial", partial, "rejected", rejected));
    return new IngestResult(posted, partial, rejected, exceptions, getBatch(batchId).status());
  }

  /**
   * Ingest a remittance file (§12.3): {@code batch_id,service_no,deducted_amount,status,reason},
   * amounts in naira.
   */
  @Transactional
  public IngestResult ingestRemittanceCsv(SessionUser actor, UUID batchId, String csv) {
    return ingestRemittance(actor, batchId, parseRemittanceCsv(batchId, csv));
  }

  /** Read the remittance through the IPPIS adapter and ingest it. The demo path. */
  @Transactional
  public IngestResult ingestMockRemittance(SessionUser actor, UUID batchId) {
    var remittance = ippis.readRemittance(batchId.toString(), "batch:" + batchId);
    return ingestRemittance(actor, batchId, remittance.lines());
  }

  // ── Step 6: reconciliation ─────────────────────────────────────────────────

  /**
   * Reconcile a batch against its remittance.
   *
   * <p>Every line must end matched, partial, or rejected. A line the remittance said nothing
   * about is rejected here — not deducted, with the reason on the record — and an exception is
   * raised for it. Nothing is silently dropped: reconciling is the step that makes the absence
   * of a line a decision somebody can see. Reconciling an already reconciled batch is a no-op.
   */
  @Transactional
  public ReconcileResult reconcileBatch(SessionUser actor, UUID batchId) {
    var batch = loadBatch(batchId);
    actor.assertSponsorScope(sponsorOf(batch));
    if (!List.of("remitted", "reconciled").contains(batch.status())) {
      throw ApiException.conflict(
          "batch_not_remitted",
          "Only a batch with an ingested remittance can be reconciled. This one is " + batch.status() + ".");
    }
    if ("reconciled".equals(batch.status())) {
      return new ReconcileResult(0, 0, "reconciled");
    }

    int rejected = 0, exceptions = 0;
    for (var line : loadLines(batchId)) {
      if (!"pending".equals(line.status())) {
        continue;
      }
      rejected++;
      markLine(batch, line, "rejected", 0L,
          "No remittance line received for this member.");
      exceptions += raiseException(batch, line, "no_deduction", line.expectedAmountMinor(), 0L,
          "No remittance line received for this member.");
    }

    db.sql("UPDATE payroll_batches SET status = 'reconciled' WHERE id = :id AND status = 'remitted'")
        .param("id", batchId)
        .update();
    audit(actor, sponsorOf(batch), "batch.reconciled", batchId,
        Map.of("rejected", rejected, "exceptions", exceptions));
    return new ReconcileResult(rejected, exceptions, "reconciled");
  }

  // ── Reversal batches (§6.2) ────────────────────────────────────────────────

  /**
   * Build a reversal batch against a reconciled batch.
   *
   * <p>A reversal is itself a batch, with its own control totals and its own maker–checker
   * authorisation — the correction is never a quiet edit to the ledger. Each line names a member
   * whose contribution was posted from the original batch and how much of it comes back, and
   * why. A reversal cannot exceed what was posted.
   */
  @Transactional
  public BatchView createReversalBatch(
      SessionUser maker, UUID originalBatchId, List<ReversalLine> lines) {
    var original = loadBatch(originalBatchId);
    maker.assertSponsorScope(sponsorOf(original));
    if (!"deduction".equals(original.batchType())) {
      throw ApiException.badRequest("A reversal batch reverses a deduction batch, not another reversal.");
    }
    if (!"reconciled".equals(original.status())) {
      throw ApiException.conflict(
          "batch_not_reconciled",
          "Only a reconciled batch can be reversed. This one is " + original.status() + ".");
    }
    if (lines == null || lines.isEmpty()) {
      throw ApiException.badRequest("A reversal batch needs at least one line.");
    }

    var seen = new java.util.HashSet<UUID>();
    var reversalLines = new ArrayList<RegisterLine>();
    for (var line : lines) {
      if (line.memberId() == null || line.amountMinor() <= 0) {
        throw ApiException.badRequest("A reversal line needs a member and a positive amount.");
      }
      if (line.reason() == null || line.reason().isBlank()) {
        throw ApiException.badRequest("Say why this contribution is being reversed — the reason is kept on the audit trail.");
      }
      if (!seen.add(line.memberId())) {
        throw ApiException.badRequest("A member can appear once in a reversal batch.");
      }
      var posted =
          db.sql(
                  """
                  SELECT c.id, c.member_id, m.service_no, m.csp_id, c.amount_minor,
                         m2.mandate_id
                    FROM contributions c
                    JOIN members m ON m.id = c.member_id
                    JOIN payroll_batch_lines m2 ON m2.batch_id = c.batch_id AND m2.member_id = c.member_id
                   WHERE c.batch_id = :b AND c.member_id = :m AND c.source = 'payroll'
                     AND c.status = 'confirmed'
                  """)
              .param("b", originalBatchId)
              .param("m", line.memberId())
              .query(
                  (rs, n) ->
                      new Object[] {
                        rs.getObject("id", UUID.class),
                        rs.getString("service_no"),
                        rs.getString("csp_id"),
                        rs.getLong("amount_minor"),
                        rs.getObject("mandate_id", UUID.class)
                      })
              .optional()
              .orElseThrow(
                  () ->
                      ApiException.badRequest(
                          "No posted contribution for this member in the original batch — nothing to reverse."));
      var postedAmount = (long) posted[3];
      if (line.amountMinor() > postedAmount) {
        throw ApiException.badRequest(
            "A reversal cannot exceed what was posted. Posted: %s, reversal asked: %s."
                .formatted(nairaOf(postedAmount), nairaOf(line.amountMinor())));
      }
      reversalLines.add(new RegisterLine(
          (UUID) posted[4], line.memberId(), (String) posted[1], (String) posted[2], line.amountMinor()));
    }

    var totals = totalsOf(reversalLines.stream().map(RegisterLine::serviceNo).toList(),
        reversalLines.stream().mapToLong(RegisterLine::amountMinor).sum(), reversalLines.size());
    var reversalId =
        db.sql(
                """
                INSERT INTO payroll_batches
                  (cycle_id, batch_type, reversal_of, payroll_month, mda, line_count,
                   total_amount_minor, hash_total, status, created_by)
                VALUES (:c, 'reversal', :orig, :m, :mda, :n, :total, :hash, 'draft', :by)
                RETURNING id
                """)
            .param("c", original.cycleId())
            .param("orig", originalBatchId)
            .param("m", original.payrollMonth())
            .param("mda", original.mda())
            .param("n", totals.lineCount())
            .param("total", totals.totalMinor())
            .param("hash", totals.hashTotal())
            .param("by", maker.userId())
            .query(UUID.class)
            .single();

    for (int i = 0; i < reversalLines.size(); i++) {
      var line = reversalLines.get(i);
      db.sql(
              """
              INSERT INTO payroll_batch_lines
                (batch_id, mandate_id, member_id, service_no, csp_id, expected_amount_minor, reason)
              VALUES (:b, :mandate, :m, :no, :csp, :amt, :reason)
              """)
          .param("b", reversalId)
          .param("mandate", line.mandateId())
          .param("m", line.memberId())
          .param("no", line.serviceNo())
          .param("csp", line.cspId())
          .param("amt", line.amountMinor())
          .param("reason", lines.get(i).reason())
          .update();
    }

    audit(maker, sponsorOf(original), "batch.reversal_built", reversalId,
        Map.of("reverses", originalBatchId.toString(), "lines", reversalLines.size(),
            "totalMinor", totals.totalMinor()));
    return getBatch(reversalId);
  }

  /**
   * Post an authorised reversal batch to the ledger.
   *
   * <p>Each line writes a reversing contribution: source {@code reversal}, status
   * {@code reversed}, linked to the original contribution through
   * {@code reverses_id}. The original row stays exactly as it was — the ledger is append-only,
   * so the member can see what was taken and what was given back. Posting twice is a no-op:
   * the unique index on {@code (batch_id, member_id, period)} refuses the second insert.
   */
  @Transactional
  public BatchView postReversal(SessionUser actor, UUID reversalBatchId) {
    var batch = loadBatch(reversalBatchId);
    actor.assertSponsorScope(sponsorOf(batch));
    if (!"reversal".equals(batch.batchType())) {
      throw ApiException.badRequest("Only a reversal batch can be posted as a reversal.");
    }
    if (!"authorised".equals(batch.status())) {
      throw ApiException.conflict(
          "batch_not_authorised",
          "Only an authorised reversal batch can be posted. This one is " + batch.status() + ".");
    }
    db.sql("SELECT csp.ensure_contribution_partition(:p)")
        .param("p", batch.payrollMonth())
        .query(String.class)
        .single();

    for (var line : loadLines(reversalBatchId)) {
      if (!"pending".equals(line.status())) {
        continue;
      }
      var original =
          db.sql(
                  """
                  SELECT id FROM contributions
                   WHERE batch_id = :orig AND member_id = :m AND source = 'payroll'
                     AND status = 'confirmed'
                  """)
              .param("orig", batch.reversalOf())
              .param("m", line.memberId())
              .query(UUID.class)
              .optional()
              .orElseThrow(
                  () -> ApiException.conflict(
                      "nothing_to_reverse",
                      "No posted contribution for this member in the original batch."));
      db.sql(
              """
              INSERT INTO contributions
                (member_id, cycle_id, batch_id, period, amount_minor, source, status,
                 rail_ref, reverses_id, received_at)
              SELECT :m, :c, :b, :p, :amt, 'reversal', 'reversed', rail_ref, :orig, now()
                FROM contributions WHERE id = :origId
              ON CONFLICT (batch_id, member_id, period) WHERE batch_id IS NOT NULL DO NOTHING
              """)
          .param("m", line.memberId())
          .param("c", batch.cycleId())
          .param("b", reversalBatchId)
          .param("p", batch.payrollMonth())
          .param("amt", line.expectedAmountMinor())
          .param("orig", original)
          .param("origId", original)
          .update();
      markLine(batch, line, "matched", line.expectedAmountMinor(), null);
    }

    db.sql("UPDATE payroll_batches SET status = 'reconciled' WHERE id = :id AND status = 'authorised'")
        .param("id", reversalBatchId)
        .update();
    audit(actor, sponsorOf(batch), "batch.reversal_posted", reversalBatchId,
        Map.of("reverses", batch.reversalOf().toString()));
    return getBatch(reversalBatchId);
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** A batch and its lines, for the console. */
  public BatchView getBatch(UUID batchId) {
    return toView(loadBatch(batchId));
  }

  /**
   * One sponsor's batches, newest month first, for the console batch-history view.
   *
   * <p>Filtered, not paged: the filters are the month, the lifecycle status, and the batch type,
   * and a sponsor builds at most a few batches a month. The join to the cycle is the sponsor
   * fence — a batch names its sponsor only through its cycle, and payroll batches carry no
   * row-level policy of their own.
   */
  public List<BatchView> listBatches(
      UUID sponsorId, LocalDate month, String status, String batchType) {
    sponsorOr404(sponsorId);
    if (status != null
        && !List.of("draft", "authorised", "submitted", "remitted", "reconciled").contains(status)) {
      throw ApiException.badRequest(
          "Unknown batch status '%s'. One of: draft, authorised, submitted, remitted, reconciled."
              .formatted(status));
    }
    if (batchType != null && !List.of("deduction", "reversal").contains(batchType)) {
      throw ApiException.badRequest(
          "Unknown batch type '%s'. One of: deduction, reversal.".formatted(batchType));
    }
    return db.sql(
                """
                SELECT b.id, b.cycle_id, b.batch_type, b.reversal_of, b.payroll_month, b.mda,
                       b.line_count, b.total_amount_minor, b.hash_total,
                       b.status, b.created_by, b.authorised_by, b.submitted_at, b.created_at
                  FROM payroll_batches b
                  JOIN collection_cycles c ON c.id = b.cycle_id
                 WHERE c.sponsor_id = :s
                   AND (CAST(:m AS date) IS NULL OR b.payroll_month = CAST(:m AS date))
                   AND (CAST(:status AS text) IS NULL OR b.status = CAST(:status AS text))
                   AND (CAST(:type AS text) IS NULL OR b.batch_type = CAST(:type AS text))
                 ORDER BY b.payroll_month DESC, b.created_at DESC
                """)
            .param("s", sponsorId)
            .param("m", month)
            .param("status", status)
            .param("type", batchType)
            .query(
                (rs, n) ->
                    new BatchRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("cycle_id", UUID.class),
                        rs.getString("batch_type"),
                        rs.getObject("reversal_of", UUID.class),
                        rs.getObject("payroll_month", LocalDate.class),
                        rs.getString("mda"),
                        rs.getInt("line_count"),
                        rs.getLong("total_amount_minor"),
                        rs.getString("hash_total"),
                        rs.getString("status"),
                        rs.getObject("created_by", UUID.class),
                        rs.getObject("authorised_by", UUID.class),
                        Rows.instant(rs, "submitted_at"),
                        Rows.instant(rs, "created_at")))
            .list()
            .stream()
            .map(this::toView)
            .toList();
  }

  public List<BatchLineView> lines(UUID batchId) {
    loadBatch(batchId);
    return loadLines(batchId).stream()
        .map(
            l ->
                new BatchLineView(
                    l.id(), l.mandateId(), l.memberId(), l.serviceNo(), l.cspId(),
                    l.expectedAmountMinor(), l.actualAmountMinor(), l.status(), l.reason()))
        .toList();
  }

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

  /** One line's hash, as carried on the instruction file (§12.3). */
  static String lineHash(String serviceNo, long amountMinor) {
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      var bytes =
          digest.digest(
              (serviceNo + "|" + amountMinor).getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(bytes).substring(0, 12);
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  private record Totals(int lineCount, long totalMinor, String hashTotal) {}

  private static Totals totalsOf(List<String> serviceNos, long totalMinor, int lineCount) {
    return new Totals(lineCount, totalMinor, hashTotal(serviceNos));
  }

  /**
   * Recompute the control totals from the lines and compare with what the batch carries.
   *
   * <p>A mismatch means the batch and its lines disagree, and the file must not go out — rejected
   * whole, not partially applied (§6.2).
   */
  private void verifyTotals(BatchRow batch, List<LineRow> lines) {
    var recomputed =
        totalsOf(
            lines.stream().map(LineRow::serviceNo).toList(),
            lines.stream().mapToLong(LineRow::expectedAmountMinor).sum(),
            lines.size());
    if (recomputed.lineCount() != batch.lineCount()
        || recomputed.totalMinor() != batch.totalAmountMinor()
        || !recomputed.hashTotal().equals(batch.hashTotal())) {
      throw ApiException.conflict(
          "control_totals_mismatch",
          "The batch's control totals do not match its lines. The file has not been sent.");
    }
  }

  // ── Ledger posting ─────────────────────────────────────────────────────────

  /**
   * Post one contribution from the remittance.
   *
   * <p>Returns 1 when a row was written, 0 when this member's contribution for this batch was
   * already posted — the idempotency half of §6.2, backed by the unique index on
   * {@code (batch_id, member_id, period)}.
   */
  private int postContribution(BatchRow batch, LineRow line, long amountMinor) {
    if (amountMinor <= 0) {
      return 0;
    }
    return db.sql(
                """
                INSERT INTO contributions
                  (member_id, cycle_id, batch_id, period, amount_minor, source, status,
                   rail_ref, received_at)
                VALUES (:m, :c, :b, :p, :amt, 'payroll', 'confirmed', :ref, now())
                ON CONFLICT (batch_id, member_id, period) WHERE batch_id IS NOT NULL DO NOTHING
                """)
            .param("m", line.memberId())
            .param("c", batch.cycleId())
            .param("b", batch.id())
            .param("p", batch.payrollMonth())
            .param("amt", amountMinor)
            .param("ref", railCodeOf(batch))
            .update();
  }

  private String railCodeOf(BatchRow batch) {
    return db.sql("SELECT rail_code FROM sponsors s JOIN collection_cycles c ON c.sponsor_id = s.id WHERE c.id = :c")
        .param("c", batch.cycleId())
        .query(String.class)
        .optional()
        .orElse("");
  }

  // ── Line and exception bookkeeping ─────────────────────────────────────────

  /**
   * Decide a line. The exception the decision raises is the caller's job, because a matched line
   * raises none and a partial or rejected one always does.
   */
  private void markLine(BatchRow batch, LineRow line, String status, Long actual, String reason) {
    db.sql(
            """
            UPDATE payroll_batch_lines
               SET status = :s, actual_amount_minor = :actual, reason = :reason
             WHERE id = :id AND status = 'pending'
            """)
        .param("s", status)
        .param("actual", actual)
        .param("reason", reason)
        .param("id", line.id())
        .update();
  }

  /**
   * Raise a reconciliation exception for a line, unless one is already open for it.
   *
   * <p>The exceptions queue is the record of what still needs a decision. Re-ingesting the same
   * file must not raise the same exception twice — the open one is the one waiting, and a second
   * row would let an officer resolve one and believe the problem gone while its twin still sat
   * open.
   */
  private int raiseException(
      BatchRow batch, LineRow line, String kind, long expected, long received, String note) {
    var open =
        db.sql(
                """
                SELECT count(*)::int FROM reconciliation_exceptions
                 WHERE cycle_id = :c AND member_id = :m AND kind = CAST(:k AS exception_kind)
                   AND resolved_action IS NULL
                """)
            .param("c", batch.cycleId())
            .param("m", line.memberId())
            .param("k", kind)
            .query(Integer.class)
            .single();
    if (open > 0) {
      return 0;
    }
    return db.sql(
                """
                INSERT INTO reconciliation_exceptions
                  (cycle_id, member_id, kind, service_no_as_written, rail_response,
                   expected_minor, received_minor)
                VALUES (:c, :m, CAST(:k AS exception_kind), :no, :note, :exp, :rec)
                """)
            .param("c", batch.cycleId())
            .param("m", line.memberId())
            .param("k", kind)
            .param("no", line.serviceNo())
            .param("note", note)
            .param("exp", expected)
            .param("rec", received)
            .update();
  }

  /** A remittance line for a service number this batch never instructed. */
  private int raiseUnmatched(BatchRow batch, IppisDeduction.RemittanceLine entry) {
    var memberId =
        db.sql(
                """
                SELECT id FROM members m
                 JOIN collection_cycles c ON c.sponsor_id = m.sponsor_id
                 WHERE c.id = :cycle AND m.service_no = :no
                """)
            .param("cycle", batch.cycleId())
            .param("no", entry.serviceNo())
            .query(UUID.class)
            .optional()
            .orElse(null);
    var open =
        db.sql(
                """
                SELECT count(*)::int FROM reconciliation_exceptions
                 WHERE cycle_id = :c AND kind = 'unmatched'
                   AND service_no_as_written = :no AND resolved_action IS NULL
                """)
            .param("c", batch.cycleId())
            .param("no", entry.serviceNo())
            .query(Integer.class)
            .single();
    if (open > 0) {
      return 0;
    }
    return db.sql(
                """
                INSERT INTO reconciliation_exceptions
                  (cycle_id, member_id, kind, service_no_as_written, rail_response,
                   expected_minor, received_minor)
                VALUES (:c, :m, 'unmatched', :no, :note, 0, :rec)
                """)
            .param("c", batch.cycleId())
            .param("m", memberId)
            .param("no", entry.serviceNo())
            .param("note", entry.reason() == null
                ? "Remittance names a service number this batch did not instruct."
                : entry.reason())
            .param("rec", entry.deductedAmountMinor())
            .update();
  }

  // ── Remittance CSV ─────────────────────────────────────────────────────────

  /**
   * Parse a remittance file (§12.3): {@code batch_id,service_no,deducted_amount,status,reason},
   * amounts in naira. The batch id on the file must be this batch — a file for another batch is
   * refused, not applied to the wrong members.
   */
  static List<IppisDeduction.RemittanceLine> parseRemittanceCsv(UUID batchId, String csv) {
    if (csv == null || csv.isBlank()) {
      throw ApiException.badRequest("The remittance file is empty.");
    }
    var rows = new ArrayList<IppisDeduction.RemittanceLine>();
    var lines = csv.split("\\r?\\n");
    if (lines.length < 2) {
      throw ApiException.badRequest("The remittance file has no lines.");
    }
    var header = parseLine(lines[0]);
    var expected = new String[] {"batch_id", "service_no", "deducted_amount", "status", "reason"};
    if (header.length != expected.length) {
      throw ApiException.badRequest("The remittance file has the wrong columns.");
    }
    for (int i = 0; i < expected.length; i++) {
      if (!header[i].trim().equals(expected[i])) {
        throw ApiException.badRequest(
            "The remittance file column %d is '%s', expected '%s'.".formatted(i + 1, header[i], expected[i]));
      }
    }
    for (int n = 1; n < lines.length; n++) {
      if (lines[n].isBlank()) {
        continue;
      }
      var fields = parseLine(lines[n]);
      if (fields.length != expected.length) {
        throw ApiException.badRequest("Remittance line %d has %d fields, expected %d.".formatted(n + 1, fields.length, expected.length));
      }
      if (!fields[0].trim().equals(batchId.toString())) {
        throw ApiException.badRequest(
            "Remittance line %d is for batch %s, not this batch.".formatted(n + 1, fields[0].trim()));
      }
      IppisDeduction.RemittanceStatus status;
      try {
        status = IppisDeduction.RemittanceStatus.valueOf(fields[3].trim().toUpperCase());
      } catch (IllegalArgumentException e) {
        throw ApiException.badRequest(
            "Remittance line %d has an unknown status '%s'.".formatted(n + 1, fields[3].trim()));
      }
      long amount;
      try {
        amount = nairaToKobo(fields[2]);
      } catch (RuntimeException e) {
        throw ApiException.badRequest("Remittance line %d has an amount that is not naira.".formatted(n + 1));
      }
      rows.add(new IppisDeduction.RemittanceLine(
          fields[1].trim(), amount, status, fields[4].isBlank() ? null : fields[4].trim()));
    }
    return rows;
  }

  /** One CSV line, with double-quoted fields — the same rule as the demo fixture loader. */
  static String[] parseLine(String line) {
    var fields = new ArrayList<String>();
    var current = new StringBuilder();
    boolean quoted = false;
    for (int i = 0; i < line.length(); i++) {
      char c = line.charAt(i);
      if (quoted) {
        if (c == '"') {
          if (i + 1 < line.length() && line.charAt(i + 1) == '"') {
            current.append('"');
            i++;
          } else {
            quoted = false;
          }
        } else {
          current.append(c);
        }
      } else if (c == '"') {
        quoted = true;
      } else if (c == ',') {
        fields.add(current.toString().trim());
        current.setLength(0);
      } else {
        current.append(c);
      }
    }
    if (quoted) {
      throw ApiException.badRequest("A remittance line has an unterminated quoted field.");
    }
    fields.add(current.toString().trim());
    return fields.toArray(String[]::new);
  }

  static long nairaToKobo(String naira) {
    return new BigDecimal(naira.trim()).movePointRight(2).longValueExact();
  }

  static String nairaOf(long minor) {
    return BigDecimal.valueOf(minor).movePointLeft(2).stripTrailingZeros().toPlainString();
  }

  private static String csvField(String value) {
    if (value == null) {
      return "";
    }
    return value.contains(",") || value.contains("\"")
        ? "\"" + value.replace("\"", "\"\"") + "\""
        : value;
  }

  // ── Lookups ────────────────────────────────────────────────────────────────

  private BatchRow loadBatch(UUID batchId) {
    return db.sql(
                """
                SELECT id, cycle_id, batch_type, reversal_of, payroll_month, mda, line_count,
                       total_amount_minor, hash_total, status::text AS status, created_by,
                       authorised_by, submitted_at, created_at
                  FROM payroll_batches WHERE id = :id
                """)
            .param("id", batchId)
            .query(
                (rs, n) ->
                    new BatchRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("cycle_id", UUID.class),
                        rs.getString("batch_type"),
                        rs.getObject("reversal_of", UUID.class),
                        rs.getObject("payroll_month", LocalDate.class),
                        rs.getString("mda"),
                        rs.getInt("line_count"),
                        rs.getLong("total_amount_minor"),
                        rs.getString("hash_total"),
                        rs.getString("status"),
                        rs.getObject("created_by", UUID.class),
                        rs.getObject("authorised_by", UUID.class),
                        Rows.instant(rs, "submitted_at"),
                        Rows.instant(rs, "created_at")))
            .optional()
            .orElseThrow(() -> ApiException.notFound("No payroll batch with that reference."));
  }

  private List<LineRow> loadLines(UUID batchId) {
    return db.sql(
                """
                SELECT id, mandate_id, member_id, service_no, csp_id, expected_amount_minor,
                       actual_amount_minor, status::text AS status, reason
                  FROM payroll_batch_lines WHERE batch_id = :b ORDER BY service_no
                """)
            .param("b", batchId)
            .query(
                (rs, n) ->
                    new LineRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("mandate_id", UUID.class),
                        rs.getObject("member_id", UUID.class),
                        rs.getString("service_no"),
                        rs.getString("csp_id"),
                        rs.getLong("expected_amount_minor"),
                        rs.getObject("actual_amount_minor", Long.class),
                        rs.getString("status"),
                        rs.getString("reason")))
            .list();
  }

  private BatchView toView(BatchRow b) {
    return new BatchView(
        b.id(), b.cycleId(), b.batchType(), b.reversalOf(), b.payrollMonth(), b.mda(),
        b.lineCount(), b.totalAmountMinor(), b.hashTotal(), b.status(), b.createdBy(),
        b.authorisedBy(), b.submittedAt(), b.createdAt());
  }

  private record SponsorRow(UUID id, String method, String railCode) {}

  private SponsorRow sponsorOr404(UUID sponsorId) {
    return db.sql("SELECT id, method::text AS method, rail_code FROM sponsors WHERE id = :id")
        .param("id", sponsorId)
        .query(
            (rs, n) ->
                new SponsorRow(
                    rs.getObject("id", UUID.class),
                    rs.getString("method"),
                    rs.getString("rail_code")))
        .optional()
        .orElseThrow(() -> ApiException.badRequest("No such sponsor."));
  }

  private UUID sponsorOf(BatchRow batch) {
    return db.sql("SELECT sponsor_id FROM collection_cycles WHERE id = :c")
        .param("c", batch.cycleId())
        .query(UUID.class)
        .single();
  }

  /**
   * The cycle for a sponsor and a month, created in draft when it does not exist yet.
   *
   * <p>A cycle that already exists — from a schedule upload, say — is reused, not replaced: the
   * batch is the file's view of the month and the cycle is the ledger's, and there is one of
   * each per sponsor per month.
   */
  private UUID cycleFor(UUID sponsorId, String railCode, LocalDate month) {
    var created =
        db.sql(
                """
                INSERT INTO collection_cycles (sponsor_id, period, state, rail_ref)
                VALUES (:s, :p, 'draft', :ref)
                ON CONFLICT (sponsor_id, period) DO NOTHING
                RETURNING id
                """)
            .param("s", sponsorId)
            .param("p", month)
            .param("ref", "%s/%02d".formatted(railCode, month.getMonthValue()))
            .query(UUID.class)
            .optional()
            .orElse(null);
    if (created != null) {
      return created;
    }
    return db.sql("SELECT id FROM collection_cycles WHERE sponsor_id = :s AND period = :p")
        .param("s", sponsorId)
        .param("p", month)
        .query(UUID.class)
        .single();
  }

  private static LocalDate firstOfMonth(LocalDate month) {
    if (month == null) {
      throw ApiException.badRequest("Give the payroll month.");
    }
    return month.withDayOfMonth(1);
  }

  private void audit(
      SessionUser session, UUID sponsorId, String action, UUID batchId, Object detail) {
    db.sql(
            """
            INSERT INTO audit_log
              (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
            VALUES (:u, CAST(:r AS user_role), :s, :a, 'batch', :si, CAST(:d AS jsonb))
            """)
        .param("u", session.userId())
        .param("r", session.role().wire())
        .param("s", sponsorId)
        .param("a", action)
        .param("si", batchId.toString())
        .param("d", json.writeValueAsString(detail))
        .update();
  }
}
