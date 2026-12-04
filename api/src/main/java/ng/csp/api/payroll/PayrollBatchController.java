package ng.csp.api.payroll;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.integration.IppisDeduction;
import ng.csp.api.integration.OfficerNotifications;
import ng.csp.api.payroll.api.PayrollBatchService;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * The monthly payroll batch, over HTTP (final design §6, §8.6).
 *
 * <p>Build (maker) → authorise (checker) → submit to IPPIS → ingest the remittance → reconcile,
 * with reversal batches for corrections. The service enforces the rules; this class only decides
 * which service call a request is, and which permission it needs.
 */
@RestController
@RequestMapping("/v1/sponsors/{sponsorId}/payroll-batches")
public class PayrollBatchController {

  private final PayrollBatchService batches;
  private final OfficerNotifications notifications;

  public PayrollBatchController(
      PayrollBatchService batches, OfficerNotifications notifications) {
    this.batches = batches;
    this.notifications = notifications;
  }

  public record BuildBody(
      @NotNull
          @Pattern(regexp = "^\\d{4}-\\d{2}-01$", message = "A payroll month is the first day of a month")
          String payrollMonth,
      @NotBlank String mda) {}

  /** Build the month's deduction batch for one MDA, from the mandate register. The maker's half. */
  @PostMapping
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  @ResponseStatus(HttpStatus.CREATED)
  public PayrollBatchService.BatchView build(
      SessionUser session, @PathVariable UUID sponsorId, @Valid @RequestBody BuildBody body) {
    session.assertSponsorScope(sponsorId);
    return batches.buildBatch(session, sponsorId, LocalDate.parse(body.payrollMonth()), body.mda());
  }

  /** A batch and its lines. */
  @GetMapping("/{batchId}")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, Object> get(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    return Map.of("batch", batches.getBatch(batchId), "lines", batches.lines(batchId));
  }

  /**
   * The batch history for the console: this sponsor's batches, newest month first.
   *
   * <p>Filter by month ({@code YYYY-MM}), lifecycle status, or batch type. The detail endpoint
   * above serves one batch; this one is the list it is picked from.
   */
  @GetMapping
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<PayrollBatchService.BatchView>> list(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @RequestParam(required = false) String month,
      @RequestParam(required = false) String status,
      @RequestParam(required = false) String type) {
    session.assertSponsorScope(sponsorId);
    return Map.of(
        "batches", batches.listBatches(sponsorId, parseMonth(month), status, type));
  }

  private static LocalDate parseMonth(String month) {
    if (month == null || month.isBlank()) {
      return null;
    }
    try {
      return YearMonth.parse(month.trim()).atDay(1);
    } catch (DateTimeParseException e) {
      throw ng.csp.api.web.ApiException.badRequest(
          "A month is YYYY-MM, for example 2026-11.");
    }
  }

  /** The deduction instruction file (§12.3), as text. */
  @GetMapping(value = "/{batchId}/instruction", produces = "text/csv")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public String instruction(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    return batches.instructionCsv(batchId);
  }

  /** Download a ready-to-upload IPPIS return remittance CSV stamped with this batch's UUID. */
  @GetMapping(value = "/{batchId}/sample-remittance", produces = "text/csv")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public String sampleRemittance(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    return batches.sampleRemittanceCsv(batchId);
  }

  /** Receive a return remittance from the MDA / IPPIS exchange (mock or remote feed). */
  @PostMapping("/{batchId}/exchange-return")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  public PayrollBatchService.IngestResult receiveExchangeReturn(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    var wasSubmitted = batches.getBatch(batchId).status();
    var result = batches.ingestMockRemittance(session, batchId);
    notifyReturnArrived(batchId, wasSubmitted, result);
    return result;
  }

  /** Authorise a draft batch. The checker's half — guarded by the maker–checker aspect. */
  @PostMapping("/{batchId}/authorise")
  @PreAuthorize("hasAuthority('PERM_BATCH_AUTHORISE')")
  public PayrollBatchService.BatchView authorise(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    var authorised = batches.authoriseBatch(session, batchId);
    // Template 4, to the maker: her batch was authorised, ready to submit.
    notifications.notifyBatchAuthorised(authorised, session.userId());
    return authorised;
  }

  /** Submit an authorised batch to IPPIS. */
  @PostMapping("/{batchId}/submit")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  public PayrollBatchService.BatchView submit(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    return batches.submitBatch(session, batchId);
  }

  public record RemittanceLineBody(
      @NotBlank String serviceNo,
      @Min(0) long deductedAmountMinor,
      @NotNull @Pattern(regexp = "MATCHED|PARTIAL|REJECTED") String status,
      String reason) {}

  public record RemittanceBody(@NotEmpty List<@Valid RemittanceLineBody> lines) {}

  /** Ingest a remittance as JSON lines. Posts to the ledger from the remittance, never from the instruction. */
  @PostMapping("/{batchId}/remittance")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  public PayrollBatchService.IngestResult ingest(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @PathVariable UUID batchId,
      @Valid @RequestBody RemittanceBody body) {
    session.assertSponsorScope(sponsorId);
    var wasSubmitted = batches.getBatch(batchId).status();
    var result =
        batches.ingestRemittance(
            session,
            batchId,
            body.lines().stream()
                .map(
                    l ->
                        new IppisDeduction.RemittanceLine(
                            l.serviceNo(),
                            l.deductedAmountMinor(),
                            IppisDeduction.RemittanceStatus.valueOf(l.status()),
                            l.reason()))
                .toList());
    notifyReturnArrived(batchId, wasSubmitted, result);
    return result;
  }

  /** Ingest a remittance file (§12.3 CSV), as it arrived from IPPIS. */
  @PostMapping(value = "/{batchId}/remittance", consumes = "text/csv")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  public PayrollBatchService.IngestResult ingestCsv(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @PathVariable UUID batchId,
      @RequestBody String csv) {
    session.assertSponsorScope(sponsorId);
    var wasSubmitted = batches.getBatch(batchId).status();
    var result = batches.ingestRemittanceCsv(session, batchId, csv);
    notifyReturnArrived(batchId, wasSubmitted, result);
    return result;
  }

  /**
   * Template 2, to the maker and the authoriser: the return file arrived.
   *
   * <p>Only when the batch was still "submitted" before this ingest — a re-uploaded file changes
   * nothing, and must not notify twice. The automated demo job ingests through the service
   * rather than this controller, so it calls
   * {@code OfficerNotifications.notifyReturnArrived} itself after its ingest; the same
   * "was submitted" guard applies there.
   */
  private void notifyReturnArrived(
      UUID batchId, String wasSubmitted, PayrollBatchService.IngestResult result) {
    if (!"submitted".equals(wasSubmitted)) {
      return;
    }
    notifications.notifyReturnArrived(batches.getBatch(batchId), result);
  }

  /** Reconcile a batch against its remittance: every line ends matched, partial, or rejected. */
  @PostMapping("/{batchId}/reconcile")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  public PayrollBatchService.ReconcileResult reconcile(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    return batches.reconcileBatch(session, batchId);
  }

  public record ReversalLineBody(
      @NotNull UUID memberId, @Min(1) long amountMinor, @NotBlank String reason) {}

  public record ReversalBody(@NotEmpty List<@Valid ReversalLineBody> lines) {}

  /** Build a reversal batch against a reconciled batch. A correction is a batch, never a quiet edit. */
  @PostMapping("/{batchId}/reversals")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  @ResponseStatus(HttpStatus.CREATED)
  public PayrollBatchService.BatchView createReversal(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @PathVariable UUID batchId,
      @Valid @RequestBody ReversalBody body) {
    session.assertSponsorScope(sponsorId);
    return batches.createReversalBatch(
        session,
        batchId,
        body.lines().stream()
            .map(l -> new PayrollBatchService.ReversalLine(l.memberId(), l.amountMinor(), l.reason()))
            .toList());
  }

  /** Post an authorised reversal batch to the ledger. */
  @PostMapping("/{reversalBatchId}/post-reversal")
  @PreAuthorize("hasAuthority('PERM_BATCH_BUILD')")
  public PayrollBatchService.BatchView postReversal(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID reversalBatchId) {
    session.assertSponsorScope(sponsorId);
    return batches.postReversal(session, reversalBatchId);
  }
}
