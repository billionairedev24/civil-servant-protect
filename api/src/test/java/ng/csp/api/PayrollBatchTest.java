package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.config.RlsScope;
import ng.csp.api.integration.IppisDeduction;
import ng.csp.api.payroll.api.PayrollBatchService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;

/**
 * The monthly batch cycle (final design §6.1, §6.2, §8.6), against a real Postgres.
 *
 * <p>Driven through the service rather than over HTTP, because that is where the rules live: the
 * maker–checker aspect wraps the service call, and everything else is enforced by the database.
 *
 * <p>Four members, all on the 'standard' tier (₦2,500 a month), all with a consent record
 * carrying the payroll deduction scope and an active mandate from 1 December 2026. Their service
 * numbers are the demo roster's, so the stub adapter accepts the instruction file the way the
 * mock would.
 */
@SpringBootTest
@ActiveProfiles("test")
class PayrollBatchTest {

  @Autowired PayrollBatchService batches;
  @Autowired JdbcClient db;

  private static final LocalDate MONTH = LocalDate.of(2026, 12, 1);
  private static final String MDA = "Federal Ministry of Works";

  private UUID sponsorId;
  private SessionUser preparer;
  private SessionUser approver;
  private UUID memberOne;
  private UUID memberTwo;
  private UUID memberThree;
  private UUID memberFour;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of(
            "payroll_batch_lines", "payroll_batches", "audit_log", "reconciliation_exceptions",
            "contributions", "collection_cycles", "mandates", "consent_records", "users",
            "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    sponsorId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES ('federal', 'Federal Ministry of Works', 'Works', 'WORKS', 'payroll',
                        'CSP-WKS', 'IPPIS deduction code CSP-WKS', 28)
                RETURNING id
                """)
            .query(UUID.class)
            .single();

    memberOne = member("5512001", "CSP-WKS-00001", "Adaeze Okafor");
    memberTwo = member("5512002", "CSP-WKS-00002", "Blessing Umoh");
    memberThree = member("5512003", "CSP-WKS-00003", "Chidi Eze");
    memberFour = member("5512005", "CSP-WKS-00005", "Fatima Bello");
    for (var member : List.of(memberOne, memberTwo, memberThree, memberFour)) {
      mandate(member, MONTH, true);
    }

    preparer =
        new SessionUser(user("Amina Bello", "sponsor_preparer"), Role.SPONSOR_PREPARER, null, sponsorId, null);
    approver =
        new SessionUser(user("Musa Danjuma", "sponsor_approver"), Role.SPONSOR_APPROVER, null, sponsorId, null);
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  // ── Build ──────────────────────────────────────────────────────────────────

  @Test
  @DisplayName("a build reads the register and carries control totals")
  void buildComputesControlTotals() {
    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);

    assertThat(batch.status()).isEqualTo("draft");
    assertThat(batch.batchType()).isEqualTo("deduction");
    assertThat(batch.lineCount()).isEqualTo(4);
    assertThat(batch.totalAmountMinor()).isEqualTo(1_000_000L);
    assertThat(batch.hashTotal())
        .isEqualTo(PayrollBatchService.hashTotal(List.of("5512001", "5512002", "5512003", "5512005")));

    var lines = batches.lines(batch.batchId());
    assertThat(lines).hasSize(4);
    assertThat(lines.stream().map(PayrollBatchService.BatchLineView::expectedAmountMinor))
        .containsOnly(250_000L);
    assertThat(lines.stream().map(PayrollBatchService.BatchLineView::status))
        .containsOnly("pending");

    // A second build for the same month and MDA would deduct the same members
    // twice, so it is refused rather than built.
    assertThatThrownBy(() -> batches.buildBatch(preparer, sponsorId, MONTH, MDA))
        .hasMessageContaining("already exists");
  }

  @Test
  @DisplayName("a mandate that starts after the month is not in the month's batch")
  void mandateStartingLaterIsNotInThisBatch() {
    var late = member("5512008", "CSP-WKS-00008", "Grace Adeyemi");
    mandate(late, LocalDate.of(2027, 1, 1), true);

    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);

    assertThat(batch.lineCount()).isEqualTo(4);
    assertThat(batches.lines(batch.batchId()).stream().map(PayrollBatchService.BatchLineView::serviceNo))
        .doesNotContain("5512008");
  }

  @Test
  @DisplayName("a build refuses an active mandate with no consent behind it")
  void buildRefusesMandateWithoutConsent() {
    var noConsent = member("5512009", "CSP-WKS-00009", "Hauwa Abdullahi");
    mandate(noConsent, MONTH, false);

    assertThatThrownBy(() -> batches.buildBatch(preparer, sponsorId, MONTH, MDA))
        .hasMessageContaining("no consent record covering the payroll deduction");
  }

  // ── Maker–checker ──────────────────────────────────────────────────────────

  @Test
  @DisplayName("the maker cannot authorise their own batch")
  void makerCannotAuthoriseOwnBatch() {
    // An approver may legitimately also prepare. What they may not do is
    // approve the thing they themselves built.
    var batch = batches.buildBatch(approver, sponsorId, MONTH, MDA);

    assertThatThrownBy(() -> batches.authoriseBatch(approver, batch.batchId()))
        .hasMessageContaining("You built this batch");
  }

  @Test
  @DisplayName("a preparer cannot authorise at all — that is the permission, not the person")
  void preparerCannotAuthorise() {
    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);

    assertThatThrownBy(() -> batches.authoriseBatch(preparer, batch.batchId()))
        .hasMessageContaining("cannot commit");
  }

  @Test
  @DisplayName("a batch cannot be submitted before it is authorised")
  void submitRequiresAuthorisation() {
    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);

    assertThatThrownBy(() -> batches.submitBatch(preparer, batch.batchId()))
        .hasMessageContaining("Only an authorised batch can be submitted");

    var authorised = batches.authoriseBatch(approver, batch.batchId());
    assertThat(authorised.status()).isEqualTo("authorised");
    assertThat(authorised.authorisedBy()).isEqualTo(approver.userId());

    var submitted = batches.submitBatch(preparer, batch.batchId());
    assertThat(submitted.status()).isEqualTo("submitted");
    assertThat(submitted.submittedAt()).isNotNull();
  }

  @Test
  @DisplayName("submitting moves the cycle to awaiting return")
  void submitMovesCycleToAwaitingReturn() {
    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);
    // No schedule was uploaded in this test, so the cycle starts as a draft.
    assertThat(cycleState()).isEqualTo("draft");

    batches.authoriseBatch(approver, batch.batchId());
    batches.submitBatch(preparer, batch.batchId());

    assertThat(cycleState()).isEqualTo("awaiting_return");
  }

  @Test
  @DisplayName("ingesting the return records its arrival on the cycle")
  void ingestRecordsReturnArrival() {
    var batch = submittedBatch();
    assertThat(cycleState()).isEqualTo("awaiting_return");
    assertThat(cycleHasReturn()).isFalse();

    batches.ingestRemittance(
        preparer,
        batch.batchId(),
        List.of(
            new IppisDeduction.RemittanceLine("5512001", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512002", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512003", 150_000L,
                IppisDeduction.RemittanceStatus.PARTIAL, "PARTIAL - net-pay floor applied"),
            new IppisDeduction.RemittanceLine("5512005", 0L,
                IppisDeduction.RemittanceStatus.REJECTED,
                "REJECTED - service number not on December payroll")));

    assertThat(cycleState()).isEqualTo("reconciling");
    assertThat(cycleHasReturn()).isTrue();
  }

  @Test
  @DisplayName("the instruction file carries the batch's own lines and totals")
  void instructionCsvMatchesBatch() {
    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);

    var csv = batches.instructionCsv(batch.batchId());
    var rows = csv.strip().split("\n");

    assertThat(rows[0]).isEqualTo("batch_id,payroll_month,mda,service_no,csp_id,amount,line_hash");
    assertThat(rows).hasSize(5);
    assertThat(csv).contains("5512001").contains("2500").contains(batch.batchId().toString());
  }

  // ── Remittance, reconciliation, idempotency ─────────────────────────────────

  @Test
  @DisplayName("the ledger posts from the remittance, never from the instruction")
  void ledgerPostsFromRemittance() {
    var batch = submittedBatch();

    // Nothing is posted by building, authorising, or submitting. A month
    // shows as received only when the remittance says so.
    assertThat(countContributions(batch.batchId())).isZero();

    var result =
        batches.ingestRemittance(
            preparer,
            batch.batchId(),
            List.of(
                new IppisDeduction.RemittanceLine("5512001", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512002", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512003", 150_000L,
                    IppisDeduction.RemittanceStatus.PARTIAL, "PARTIAL - net-pay floor applied"),
                new IppisDeduction.RemittanceLine("5512005", 0L,
                    IppisDeduction.RemittanceStatus.REJECTED,
                    "REJECTED - service number not on December payroll")));

    assertThat(result.posted()).isEqualTo(3);
    assertThat(result.partial()).isEqualTo(1);
    assertThat(result.rejected()).isEqualTo(1);
    assertThat(result.exceptions()).isEqualTo(2);
    assertThat(result.status()).isEqualTo("remitted");

    // The partial posts what arrived, not what was instructed.
    assertThat(sumContributions(batch.batchId())).isEqualTo(650_000L);
    assertThat(countContributions(batch.batchId())).isEqualTo(3);

    var lines = batches.lines(batch.batchId());
    assertThat(line(lines, "5512001").status()).isEqualTo("matched");
    assertThat(line(lines, "5512003").status()).isEqualTo("partial");
    assertThat(line(lines, "5512003").actualAmountMinor()).isEqualTo(150_000L);
    assertThat(line(lines, "5512005").status()).isEqualTo("rejected");
    assertThat(line(lines, "5512005").reason()).contains("not on December payroll");

    // The shortfall and the rejection are exceptions with reasons, not
    // rows somebody has to go looking for.
    assertThat(countExceptions(batch.cycleId(), "wrong_amount")).isEqualTo(1);
    assertThat(countExceptions(batch.cycleId(), "no_deduction")).isEqualTo(1);

    var reconciled = batches.reconcileBatch(preparer, batch.batchId());
    assertThat(reconciled.status()).isEqualTo("reconciled");
    assertThat(reconciled.rejected()).isZero();
  }

  @Test
  @DisplayName("the demo IPPIS simulator pulls the fixture's per-member rules, keyed by service number")
  void demoIppisSimulatorAppliesFixtureRules() {
    // Halima (5512015) and Mariam (5512033) carry the planted fixture outcomes — partial
    // and rejected — so they join the register for this test.
    var halima = member("5512015", "CSP-WKS-00015", "Halima Sani Ahmed");
    var mariam = member("5512033", "CSP-WKS-00033", "Mariam Suleiman Bello");
    mandate(halima, MONTH, true);
    mandate(mariam, MONTH, true);

    var batch = submittedBatch();
    assertThat(batch.lineCount()).isEqualTo(6);

    // The stub adapter has no return file for a freshly built batch, so the Receive path
    // falls back to the simulator — the same pull the automated job makes.
    var result = batches.ingestMockRemittance(preparer, batch.batchId());
    assertThat(result.posted()).isEqualTo(5);
    assertThat(result.partial()).isEqualTo(1);
    assertThat(result.rejected()).isEqualTo(1);
    assertThat(result.exceptions()).isEqualTo(2);
    assertThat(result.status()).isEqualTo("remitted");

    var lines = batches.lines(batch.batchId());
    assertThat(line(lines, "5512015").status()).isEqualTo("partial");
    assertThat(line(lines, "5512015").actualAmountMinor()).isEqualTo(150_000L);
    assertThat(line(lines, "5512015").reason()).contains("net-pay floor");
    assertThat(line(lines, "5512033").status()).isEqualTo("rejected");
    assertThat(line(lines, "5512033").actualAmountMinor()).isZero();
    assertThat(line(lines, "5512033").reason()).contains("not on December payroll");
    // Everyone else is matched in full: the fallback for members with no fixture outcome.
    assertThat(line(lines, "5512001").status()).isEqualTo("matched");
    assertThat(line(lines, "5512002").status()).isEqualTo("matched");
    assertThat(line(lines, "5512003").status()).isEqualTo("matched");
    assertThat(line(lines, "5512005").status()).isEqualTo("matched");
    assertThat(sumContributions(batch.batchId())).isEqualTo(1_150_000L);

    // The audit record says the return was simulator-generated (D11).
    var detail =
        db.sql(
                """
                SELECT detail::text FROM audit_log
                 WHERE action = 'batch.remittance_ingested' AND subject_id = :id
                 ORDER BY created_at DESC LIMIT 1
                """)
            .param("id", batch.batchId().toString())
            .query(String.class)
            .single();
    assertThat(detail).contains("demo-ippis-simulator");

    // Pulling again changes nothing: the return is already in, and the ingest will
    // not decide a line twice.
    var again = batches.ingestMockRemittance(preparer, batch.batchId());
    assertThat(again.posted()).isZero();
    assertThat(again.partial()).isZero();
    assertThat(again.rejected()).isZero();
    assertThat(again.exceptions()).isZero();
    assertThat(countContributions(batch.batchId())).isEqualTo(5);
  }

  @Test
  @DisplayName("an over-deduction labelled matched posts the instructed amount and flags the excess")
  void overDeductionLabelledMatchedDoesNotCrashIngest() {
    // Live defect, Dec 3 2026: the fixture remittance said "matched ₦5,000"
    // for enhanced-tier members whose mandate is ₦4,000. The old code marked
    // such a line 'partial' with the received amount, which violates
    // partial_is_short (a partial line must be short), so the whole ingest
    // rolled back and the batch stayed submitted. An over-deduction is not a
    // shortfall: post the instructed amount, mark the line matched for it,
    // and raise an exception for the excess.
    var batch = submittedBatch();

    var result =
        batches.ingestRemittance(
            preparer,
            batch.batchId(),
            List.of(
                new IppisDeduction.RemittanceLine("5512001", 500_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512002", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512003", 150_000L,
                    IppisDeduction.RemittanceStatus.PARTIAL, "PARTIAL - net-pay floor applied"),
                new IppisDeduction.RemittanceLine("5512005", 0L,
                    IppisDeduction.RemittanceStatus.REJECTED,
                    "REJECTED - service number not on December payroll")));

    // The rest of the file still ingests: no rollback, batch remitted.
    assertThat(result.posted()).isEqualTo(3);
    assertThat(result.partial()).isEqualTo(1);
    assertThat(result.rejected()).isEqualTo(1);
    assertThat(result.exceptions()).isEqualTo(3);
    assertThat(result.status()).isEqualTo("remitted");

    // The over-deduction posts the instructed ₦2,500, not the ₦5,000 received.
    assertThat(sumContributions(batch.batchId())).isEqualTo(650_000L);
    var lines = batches.lines(batch.batchId());
    assertThat(line(lines, "5512001").status()).isEqualTo("matched");
    assertThat(line(lines, "5512001").actualAmountMinor()).isEqualTo(250_000L);

    // Two wrong_amount exceptions: the shortfall and the excess.
    assertThat(countExceptions(batch.cycleId(), "wrong_amount")).isEqualTo(2);
    assertThat(countExceptions(batch.cycleId(), "no_deduction")).isEqualTo(1);
  }

  @Test
  @DisplayName("an over-deduction labelled partial is matched for the instructed amount, excess flagged")
  void overDeductionLabelledPartialFlagsExcess() {
    var batch = submittedBatch();

    var result =
        batches.ingestRemittance(
            preparer,
            batch.batchId(),
            List.of(
                new IppisDeduction.RemittanceLine("5512001", 500_000L,
                    IppisDeduction.RemittanceStatus.PARTIAL, "PARTIAL - net-pay floor applied"),
                new IppisDeduction.RemittanceLine("5512002", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512003", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512005", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null)));

    assertThat(result.posted()).isEqualTo(4);
    assertThat(result.partial()).isZero();
    assertThat(result.exceptions()).isEqualTo(1);
    assertThat(result.status()).isEqualTo("remitted");

    var lines = batches.lines(batch.batchId());
    assertThat(line(lines, "5512001").status()).isEqualTo("matched");
    assertThat(line(lines, "5512001").actualAmountMinor()).isEqualTo(250_000L);
    assertThat(sumContributions(batch.batchId())).isEqualTo(1_000_000L);
    assertThat(countExceptions(batch.cycleId(), "wrong_amount")).isEqualTo(1);
  }

  @Test
  @DisplayName("a line the remittance says nothing about is rejected at reconciliation, not dropped")
  void missingLineIsRejectedAtReconciliation() {
    var batch = submittedBatch();

    batches.ingestRemittance(
        preparer,
        batch.batchId(),
        List.of(
            new IppisDeduction.RemittanceLine("5512001", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512002", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512003", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null)));

    // 5512005 is still pending after ingest: the file said nothing about them.
    assertThat(line(batches.lines(batch.batchId()), "5512005").status()).isEqualTo("pending");

    var reconciled = batches.reconcileBatch(preparer, batch.batchId());
    assertThat(reconciled.rejected()).isEqualTo(1);
    assertThat(reconciled.exceptions()).isEqualTo(1);
    assertThat(line(batches.lines(batch.batchId()), "5512005").status()).isEqualTo("rejected");
    assertThat(line(batches.lines(batch.batchId()), "5512005").reason())
        .contains("No remittance line received");
    assertThat(countExceptions(batch.cycleId(), "no_deduction")).isEqualTo(1);
  }

  @Test
  @DisplayName("a remittance for a service number the batch never instructed is recorded, not dropped")
  void unknownServiceNumberIsAnException() {
    var batch = submittedBatch();

    var result =
        batches.ingestRemittance(
            preparer,
            batch.batchId(),
            List.of(
                new IppisDeduction.RemittanceLine("5512001", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512002", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512003", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("5512005", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null),
                new IppisDeduction.RemittanceLine("9999999", 250_000L,
                    IppisDeduction.RemittanceStatus.MATCHED, null)));

    assertThat(result.posted()).isEqualTo(4);
    assertThat(result.exceptions()).isEqualTo(1);
    assertThat(countExceptions(batch.cycleId(), "unmatched")).isEqualTo(1);
    // The unmatched money is not posted to anybody.
    assertThat(countContributions(batch.batchId())).isEqualTo(4);
  }

  @Test
  @DisplayName("re-posting the same remittance changes nothing")
  void repostingIsIdempotent() {
    var batch = submittedBatch();
    var remittance =
        List.of(
            new IppisDeduction.RemittanceLine("5512001", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512002", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512003", 150_000L,
                IppisDeduction.RemittanceStatus.PARTIAL, "PARTIAL - net-pay floor applied"),
            new IppisDeduction.RemittanceLine("5512005", 0L,
                IppisDeduction.RemittanceStatus.REJECTED, "REJECTED - not on payroll"));

    batches.ingestRemittance(preparer, batch.batchId(), remittance);
    batches.reconcileBatch(preparer, batch.batchId());
    var contributionsBefore = countContributions(batch.batchId());
    var exceptionsBefore = countExceptions(batch.cycleId(), null);

    var again = batches.ingestRemittance(preparer, batch.batchId(), remittance);
    var reconciledAgain = batches.reconcileBatch(preparer, batch.batchId());

    assertThat(again.posted()).isZero();
    assertThat(again.exceptions()).isZero();
    assertThat(reconciledAgain.rejected()).isZero();
    assertThat(countContributions(batch.batchId())).isEqualTo(contributionsBefore);
    assertThat(countExceptions(batch.cycleId(), null)).isEqualTo(exceptionsBefore);
  }

  @Test
  @DisplayName("a remittance file parses from CSV and refuses another batch's file")
  void remittanceCsvParsesAndRefusesForeignBatch() {
    var batch = submittedBatch();
    var csv =
        """
        batch_id,service_no,deducted_amount,status,reason
        %s,5512001,2500,matched,
        %s,5512002,2500,matched,
        %s,5512003,1500,partial,PARTIAL - net-pay floor applied
        %s,5512005,0,rejected,REJECTED - service number not on December payroll
        """
            .formatted(
                batch.batchId(), batch.batchId(), batch.batchId(), batch.batchId());

    var result = batches.ingestRemittanceCsv(preparer, batch.batchId(), csv);
    assertThat(result.posted()).isEqualTo(3);
    assertThat(sumContributions(batch.batchId())).isEqualTo(650_000L);

    var foreign =
        csv.replace(batch.batchId().toString(), UUID.randomUUID().toString());
    assertThatThrownBy(() -> batches.ingestRemittanceCsv(preparer, batch.batchId(), foreign))
        .hasMessageContaining("not this batch");
  }

  // ── Reversal batches ───────────────────────────────────────────────────────

  @Test
  @DisplayName("a reversal batch posts reversing entries and never edits the ledger")
  void reversalBatchReversesPostedContribution() {
    var batch = reconciledBatchWithPartial();

    var originalId = contributionId(batch.batchId(), memberThree);
    assertThat(originalId).isNotNull();
    var original = postedContribution(batch.batchId(), memberThree);
    assertThat(original).isNotNull();

    var reversal =
        batches.createReversalBatch(
            preparer,
            batch.batchId(),
            List.of(
                new PayrollBatchService.ReversalLine(
                    memberThree, 150_000L, "Deducted in error — member was on unpaid leave.")));
    assertThat(reversal.batchType()).isEqualTo("reversal");
    assertThat(reversal.reversalOf()).isEqualTo(batch.batchId());
    assertThat(reversal.totalAmountMinor()).isEqualTo(150_000L);
    assertThat(reversal.status()).isEqualTo("draft");

    // A reversal cannot exceed what was posted.
    assertThatThrownBy(
            () ->
                batches.createReversalBatch(
                    preparer,
                    batch.batchId(),
                    List.of(
                        new PayrollBatchService.ReversalLine(memberThree, 150_001L, "Too much."))))
        .hasMessageContaining("cannot exceed what was posted");

    batches.authoriseBatch(approver, reversal.batchId());
    var posted = batches.postReversal(preparer, reversal.batchId());
    assertThat(posted.status()).isEqualTo("reconciled");

    var reversing = postedContribution(reversal.batchId(), memberThree);
    assertThat(reversing).isNotNull();
    assertThat(reversing[0]).isEqualTo("reversal");
    assertThat(reversing[1]).isEqualTo("reversed");
    assertThat(reversing[2]).isEqualTo(originalId);
    assertThat((long) reversing[3]).isEqualTo(150_000L);

    // The original row is still exactly as it was.
    assertThat(postedContribution(batch.batchId(), memberThree)).isEqualTo(original);

    // Posting the reversal again is refused: it is already posted, and a
    // second post would write the correction twice.
    assertThatThrownBy(() -> batches.postReversal(preparer, reversal.batchId()))
        .hasMessageContaining("Only an authorised reversal batch can be posted");
    assertThat(countContributions(reversal.batchId())).isEqualTo(1);
  }

  @Test
  @DisplayName("a reversal batch cannot be sent through the deduction submit")
  void reversalCannotBeSubmittedToIppis() {
    var batch = reconciledBatchWithPartial();
    var reversal =
        batches.createReversalBatch(
            preparer,
            batch.batchId(),
            List.of(
                new PayrollBatchService.ReversalLine(
                    memberThree, 150_000L, "Deducted in error — member was on unpaid leave.")));
    batches.authoriseBatch(approver, reversal.batchId());

    assertThatThrownBy(() -> batches.submitBatch(preparer, reversal.batchId()))
        .hasMessageContaining("reversal")
        .hasMessageContaining("cannot be sent");
    // Refused, not half-sent: the reversal is still authorised, waiting for
    // its own posting step.
    assertThat(batches.getBatch(reversal.batchId()).status()).isEqualTo("authorised");
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /** Build → authorise → submit, the happy path every remittance test starts from. */
  private PayrollBatchService.BatchView submittedBatch() {
    var batch = batches.buildBatch(preparer, sponsorId, MONTH, MDA);
    batches.authoriseBatch(approver, batch.batchId());
    return batches.submitBatch(preparer, batch.batchId());
  }

  /** A reconciled batch with one partial line (5512003, ₦1,500 of ₦2,500). */
  private PayrollBatchService.BatchView reconciledBatchWithPartial() {
    var batch = submittedBatch();
    batches.ingestRemittance(
        preparer,
        batch.batchId(),
        List.of(
            new IppisDeduction.RemittanceLine("5512001", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512002", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null),
            new IppisDeduction.RemittanceLine("5512003", 150_000L,
                IppisDeduction.RemittanceStatus.PARTIAL, "PARTIAL - net-pay floor applied"),
            new IppisDeduction.RemittanceLine("5512005", 250_000L,
                IppisDeduction.RemittanceStatus.MATCHED, null)));
    batches.reconcileBatch(preparer, batch.batchId());
    return batches.getBatch(batch.batchId());
  }

  private UUID member(String serviceNo, String cspId, String name) {
    return db.sql(
                """
                INSERT INTO members
                  (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth, msisdn,
                   tier, in_force_since, status, enrolled_at, mda)
                VALUES (:csp, :s, :sn, :n, :n, DATE '1985-01-01', :m, 'standard', DATE '2026-12-01',
                        'enrolled', DATE '2026-12-01', 'Federal Ministry of Works')
                RETURNING id
                """)
            .param("csp", cspId)
            .param("s", sponsorId)
            .param("sn", serviceNo)
            .param("n", name)
            .param("m", "+2348030000" + serviceNo.substring(serviceNo.length() - 2))
            .query(UUID.class)
            .single();
  }

  /**
   * A consent record and the mandate it authorises.
   *
   * <p>{@code withPayrollScope} false records a consent that covers identity verification only —
   * the mandate it authorises has no consent behind it for the deduction, which is what the
   * build must refuse.
   */
  private void mandate(UUID memberId, LocalDate effectiveFrom, boolean withPayrollScope) {
    var scope =
        withPayrollScope
            ? "ARRAY['identity_verification', 'payroll_deduction', 'benefit_administration']"
            : "ARRAY['identity_verification']";
    var consentId =
        db.sql(
                """
                INSERT INTO consent_records (member_id, scope, method, artefact_ref)
                VALUES (:m, %s::text[], 'one_time_code', 'joining:test')
                RETURNING id
                """
                    .formatted(scope))
            .param("m", memberId)
            .query(UUID.class)
            .single();
    db.sql(
            """
            INSERT INTO mandates
              (member_id, tier_id, mda, effective_from, status, authorisation_ref,
               monthly_contribution_minor)
            VALUES (:m, 'standard', 'Federal Ministry of Works', :from, 'active', :c, 250000)
            """)
        .param("m", memberId)
        .param("from", effectiveFrom)
        .param("c", consentId)
        .update();
  }

  private UUID user(String name, String role) {
    return db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, role, sponsor_id)
            VALUES (:sub, :n, CAST(:r AS user_role), :s) RETURNING id
            """)
        .param("sub", "kc-" + name.replace(' ', '-'))
        .param("n", name)
        .param("r", role)
        .param("s", sponsorId)
        .query(UUID.class)
        .single();
  }

  private PayrollBatchService.BatchLineView line(
      List<PayrollBatchService.BatchLineView> lines, String serviceNo) {
    return lines.stream()
        .filter(l -> l.serviceNo().equals(serviceNo))
        .findFirst()
        .orElseThrow();
  }

  private int countContributions(UUID batchId) {
    return db.sql("SELECT count(*)::int FROM contributions WHERE batch_id = :b")
        .param("b", batchId)
        .query(Integer.class)
        .single();
  }

  /** The test month's cycle state, as the close gate and the screens read it. */
  private String cycleState() {
    return db.sql(
                """
                SELECT state::text FROM collection_cycles
                 WHERE sponsor_id = :s AND period = :p
                """)
        .param("s", sponsorId)
        .param("p", MONTH)
        .query(String.class)
        .single();
  }

  /** Whether the test month's cycle has a recorded return-file arrival. */
  private boolean cycleHasReturn() {
    return db.sql(
                """
                SELECT returned_at IS NOT NULL FROM collection_cycles
                 WHERE sponsor_id = :s AND period = :p
                """)
        .param("s", sponsorId)
        .param("p", MONTH)
        .query(Boolean.class)
        .single();
  }

  private long sumContributions(UUID batchId) {
    return db.sql(
            """
            SELECT COALESCE(SUM(amount_minor), 0)::bigint FROM contributions
             WHERE batch_id = :b AND source = 'payroll' AND status = 'confirmed'
            """)
        .param("b", batchId)
        .query(Long.class)
        .single();
  }

  private int countExceptions(UUID cycleId, String kind) {
    var sql =
        kind == null
            ? "SELECT count(*)::int FROM reconciliation_exceptions WHERE cycle_id = :c"
            : "SELECT count(*)::int FROM reconciliation_exceptions WHERE cycle_id = :c AND kind = CAST(:k AS exception_kind)";
    var query = db.sql(sql).param("c", cycleId);
    if (kind != null) {
      query = query.param("k", kind);
    }
    return query.query(Integer.class).single();
  }

  private UUID contributionId(UUID batchId, UUID memberId) {
    return db.sql("SELECT id FROM contributions WHERE batch_id = :b AND member_id = :m")
        .param("b", batchId)
        .param("m", memberId)
        .query(UUID.class)
        .optional()
        .orElse(null);
  }

  /** [source, status, reverses_id, amount] of one member's contribution in a batch, or null. */
  private Object[] postedContribution(UUID batchId, UUID memberId) {
    return db.sql(
                """
                SELECT source::text, status::text, reverses_id, amount_minor
                  FROM contributions WHERE batch_id = :b AND member_id = :m
                """)
            .param("b", batchId)
            .param("m", memberId)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getString("source"),
                      rs.getString("status"),
                      rs.getObject("reverses_id", UUID.class),
                      rs.getLong("amount_minor")
                    })
            .optional()
            .orElse(null);
  }
}
