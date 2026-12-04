package ng.csp.api.sponsor;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.integration.OfficerNotifications;
import ng.csp.api.benefit.api.BenefitCaseService;
import ng.csp.api.member.api.MemberService;
import ng.csp.api.sponsor.api.ReportService;
import ng.csp.api.sponsor.api.SponsorService;
import ng.csp.api.web.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
public class SponsorController {

  private final SponsorService sponsors;
  private final BenefitCaseService benefitCases;
  private final ReportService reports;
  private final OfficerNotifications notifications;

  public SponsorController(
      SponsorService sponsors,
      BenefitCaseService benefitCases,
      ReportService reports,
      OfficerNotifications notifications) {
    this.sponsors = sponsors;
    this.benefitCases = benefitCases;
    this.reports = reports;
    this.notifications = notifications;
  }

  @GetMapping("/sponsors")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<SponsorService.SponsorSummary>> listSponsors(SessionUser session) {
    var onlyId = session.isCspBackOffice() ? null : session.requireSponsorId();
    return Map.of("sponsors", sponsors.listSponsors(onlyId));
  }

  @GetMapping("/sponsors/me/dashboard")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.Dashboard dashboard(SessionUser session) {
    if (session.sponsorId() != null) {
      return sponsors.dashboard(session.sponsorId());
    }
    if (session.isCspBackOffice()) {
      var first = sponsors.listSponsors(null).stream().findFirst()
          .orElseThrow(() -> ApiException.notFound("No participating MDA sponsors configured."));
      return sponsors.dashboard(first.id());
    }
    throw ApiException.forbidden(
        "This is a sponsor-scoped route; your session (%s) has no sponsor.".formatted(session.role().wire()));
  }

  @GetMapping("/sponsors/{sponsorId}/dashboard")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.Dashboard sponsorDashboard(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return sponsors.dashboard(sponsorId);
  }

  @GetMapping("/operations/dashboard")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.SchemeDashboard schemeDashboard(SessionUser session) {
    if (!session.isCspBackOffice()) {
      throw ApiException.forbidden("This view is for CSP scheme back-office staff.");
    }
    return sponsors.schemeDashboard();
  }

  public record ScheduleRowBody(
      @NotBlank String serviceNo, @NotBlank String name, @Min(0) long amountMinor) {}

  public record UploadSchedule(
      @NotNull
          @Pattern(regexp = "^\\d{4}-\\d{2}-01$", message = "A period is the first day of a month")
          String period,
      String filename,
      /*
       * A million rows, which is the build spec's ceiling.
       *
       * The cap was 20,000 when the loader did a SELECT and an INSERT per row;
       * it is now a bulk insert and a batch job, so the limit is the request
       * body rather than the loader. A million rows of JSON is large enough
       * that a real deployment should offer a file upload instead — which is
       * the SFTP poller, and is not written.
       */
      @NotEmpty @Size(max = 1_000_000) List<@Valid ScheduleRowBody> rows) {}

  /**
   * Hand over a schedule.
   *
   * <p>202, not 201. The rows are written down before this returns and the load runs behind it, so
   * what the caller has is a batch to watch rather than a finished result — see the status endpoint
   * below. A request that ran until a million rows were loaded would be cut by a proxy and retried
   * by an officer, and the retry would produce a second million rows.
   */
  @PostMapping("/sponsors/{sponsorId}/schedules")
  @PreAuthorize("hasAuthority('PERM_SCHEDULE_UPLOAD')")
  @ResponseStatus(HttpStatus.ACCEPTED)
  public SponsorService.UploadResult upload(
      SessionUser session, @PathVariable UUID sponsorId, @Valid @RequestBody UploadSchedule body) {
    session.assertSponsorScope(sponsorId);
    return sponsors.uploadSchedule(
        session,
        sponsorId,
        LocalDate.parse(body.period()),
        body.filename() == null ? "schedule.csv" : body.filename(),
        body.rows().stream()
            .map(r -> new SponsorService.ScheduleRow(r.serviceNo(), r.name(), r.amountMinor()))
            .toList());
  }

  /** Progress, for the console to poll while a load runs. */
  @GetMapping("/sponsors/{sponsorId}/schedules/{batchId}")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public ng.csp.api.schedule.api.ScheduleLoader.Batch scheduleStatus(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID batchId) {
    session.assertSponsorScope(sponsorId);
    return sponsors.batchStatus(batchId);
  }

  /**
   * Every schedule this sponsor has sent, newest first.
   *
   * <p>The shared home for an upload. The upload answers with a batch to watch, but that reference
   * lived only in the uploader's session, so no other officer — operations included — could open a
   * schedule somebody else sent. The list is the fix: any role that may read this sponsor opens any
   * row's load state and signed record from it.
   */
  @GetMapping("/sponsors/{sponsorId}/schedules")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<SponsorService.ScheduleLoad>> scheduleLoads(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return Map.of("schedules", sponsors.scheduleLoads(sponsorId));
  }

  /**
   * The money, month by month.
   *
   * <p>Derived from the ledger rather than from a table of its own: the cycle says what was asked
   * for, the contributions say what arrived, and the exceptions say what is still unexplained. A
   * stored summary would be a second place for the same facts and the one that goes stale.
   */
  @GetMapping("/sponsors/{sponsorId}/remittances")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<SponsorService.Remittance>> remittances(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @RequestParam(required = false) LocalDate from,
      @RequestParam(required = false) LocalDate to,
      @RequestParam(defaultValue = "24") int limit) {
    session.assertSponsorScope(sponsorId);
    return Map.of("remittances", sponsors.remittances(sponsorId, from, to, Math.clamp(limit, 1, 60)));
  }

  @GetMapping("/sponsors/{sponsorId}/exceptions/summary")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.ExceptionRangeSummary exceptionsSummary(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @RequestParam(required = false) LocalDate from,
      @RequestParam(required = false) LocalDate to) {
    session.assertSponsorScope(sponsorId);
    return sponsors.exceptionsSummary(sponsorId, from, to);
  }

  @GetMapping("/sponsors/{sponsorId}/exchanges")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<SponsorService.DataExchange>> exchanges(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return Map.of("exchanges", sponsors.exchanges(sponsorId));
  }

  @GetMapping("/sponsors/{sponsorId}/reconciliation/{cycleId}")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.Reconciliation reconciliation(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID cycleId) {
    session.assertSponsorScope(sponsorId);
    return sponsors.reconciliation(sponsorId, cycleId);
  }

  /**
   * One exception, by its own id or by the member CSP id on its closest match —
   * across every cycle, not just the latest one. The detail page reads here, so
   * an exception from an earlier cycle no longer reads as no exception at all.
   */
  @GetMapping("/sponsors/{sponsorId}/reconciliation/exceptions/{ref}")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.ExceptionDetail exceptionDetail(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable String ref) {
    session.assertSponsorScope(sponsorId);
    return sponsors.exceptionDetail(sponsorId, ref);
  }

  public record ProposeBody(
      @NotNull @Pattern(regexp = "match|waive|chase|remove") String action,
      @NotBlank @Size(min = 4, message = "Say why — this is kept on the audit trail.") String note) {}

  /** The maker's half: a preparer says what they think should happen. */
  @PostMapping("/reconciliation/exceptions/{id}/propose")
  @PreAuthorize("hasAuthority('PERM_EXCEPTION_PROPOSE')")
  public Map<String, Object> propose(
      SessionUser session, @PathVariable UUID id, @Valid @RequestBody ProposeBody body) {
    sponsors.propose(session, id, body.action(), body.note());
    // Template 3, to the approver: the proposal is the moment this exception starts
    // needing his decision.
    notifications.notifyExceptionsAwaitingDecision(id, body.action(), session.userId());
    return Map.of("proposed", body.action(), "awaiting", "approver");
  }

  public record ResolveBody(
      @NotBlank @Size(min = 4, message = "Say why — this is kept on the audit trail.") String note,
      UUID matchTo) {}

  /** The checker's half. Guarded by the maker–checker aspect, not by this method. */
  @PostMapping("/reconciliation/exceptions/{id}/resolve")
  public SponsorService.Resolution resolve(
      SessionUser session, @PathVariable UUID id, @Valid @RequestBody ResolveBody body) {
    return sponsors.resolve(session, id, body.note(), body.matchTo());
  }

  @PostMapping("/sponsors/{sponsorId}/cycles/{cycleId}/close")
  public SponsorService.CloseResult close(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID cycleId) {
    // cycleId first: the aspect takes the first UUID argument as the subject.
    return sponsors.closeCycle(session, cycleId, sponsorId);
  }

  @GetMapping("/sponsors/{sponsorId}/members")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.Roster roster(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @RequestParam(required = false) String search,
      @RequestParam(required = false) String filter,
      @RequestParam(defaultValue = "0") @Min(0) int page,
      @RequestParam(defaultValue = "50") @Min(1) @Max(200) int limit) {
    session.assertSponsorScope(sponsorId);
    return sponsors.roster(sponsorId, search, filter, page, limit);
  }

  /** The mandate register for the batch panel: who holds an active deduction mandate. */
  @GetMapping("/sponsors/{sponsorId}/mandates")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.MandateRegister mandates(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @RequestParam(required = false) String mda) {
    session.assertSponsorScope(sponsorId);
    return sponsors.mandateRegister(sponsorId, mda);
  }

  /** One member's deduction mandate, for HR — the same shape the member reads for themselves. */
  @GetMapping("/sponsors/{sponsorId}/members/{memberId}/mandate")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public MemberService.MandateView memberMandate(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID memberId) {
    session.assertSponsorScope(sponsorId);
    return sponsors.memberMandate(sponsorId, memberId);
  }

  /** One member's full record, for HR: member, latest consent, latest mandate, last six contributions. */
  @GetMapping("/sponsors/{sponsorId}/members/{memberId}")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public SponsorService.MemberDetail memberDetail(
      SessionUser session, @PathVariable UUID sponsorId, @PathVariable UUID memberId) {
    session.assertSponsorScope(sponsorId);
    return sponsors.memberDetail(sponsorId, memberId);
  }

  /** This sponsor's collection cycles, newest first — the picker for a past month's reconciliation. */
  @GetMapping("/sponsors/{sponsorId}/cycles")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<SponsorService.CycleRow>> cycles(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return Map.of("cycles", sponsors.cycles(sponsorId));
  }

  /**
   * Benefit cases on this sponsor's members, as a sponsor may see them.
   *
   * <p>Not {@code GET /v1/benefit-cases}, which is the benefit officer's queue across every
   * sponsor and needs {@code BENEFIT_CASE_READ_ANY}. A sponsor holds neither that permission nor
   * any business seeing another MDA's cases, and what comes back here carries no amount, cause or
   * document — see BenefitCaseService.SponsorCase.
   */
  @GetMapping("/sponsors/{sponsorId}/benefit-cases")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public BenefitCaseService.SponsorCases benefitCases(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return benefitCases.forSponsor(sponsorId);
  }

  /**
   * An export, as CSV.
   *
   * <p>Every one of these ends in a spreadsheet — an auditor reconciles it against their own
   * figures, a payroll officer sorts it — and each is a query over the same rows the screens count,
   * so an export and the console cannot disagree about a number somebody will quote back six months
   * later.
   *
   * <p>Read-only, so a viewer may take one. What a sponsor may see is already decided by row-level
   * security and by what the benefit-case projection carries; a report is not a way around either.
   */
  @GetMapping(value = "/sponsors/{sponsorId}/reports/{kind}", produces = "text/csv")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public ResponseEntity<String> report(
      SessionUser session,
      @PathVariable UUID sponsorId,
      @PathVariable String kind,
      @RequestParam(required = false) LocalDate period,
      @RequestParam(required = false) LocalDate from,
      @RequestParam(required = false) LocalDate to) {
    session.assertSponsorScope(sponsorId);
    var report = reports.of(sponsorId, kind, period, from, to);
    return ResponseEntity.ok()
        // Named, because a folder of report.csv, report(1).csv, report(2).csv is
        // how the wrong month gets sent to an auditor.
        .header("Content-Disposition", "attachment; filename=\"" + report.filename() + "\"")
        .header("Cache-Control", "no-store")
        .body(report.csv());
  }

  /** Who can do what here. Admin only — this screen hands out authority. */
  @GetMapping("/sponsors/{sponsorId}/users")
  @PreAuthorize("hasAuthority('PERM_ROLES_MANAGE')")
  public Map<String, List<SponsorService.ConsoleUser>> users(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return Map.of("users", sponsors.consoleUsers(sponsorId));
  }

  /** The sponsor's own audit trail — showing your working is the point. */
  @GetMapping("/sponsors/{sponsorId}/audit")
  @PreAuthorize("hasAuthority('PERM_SPONSOR_READ')")
  public Map<String, List<SponsorService.AuditEntry>> audit(
      SessionUser session, @PathVariable UUID sponsorId) {
    session.assertSponsorScope(sponsorId);
    return Map.of("entries", sponsors.auditTrail(sponsorId));
  }

}
