package ng.csp.api.sponsor.api;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.member.api.MemberService;
import ng.csp.api.schedule.api.ScheduleLoader;

/**
 * What a sponsor — and scheme operations — can ask about one MDA's money, roster and exceptions.
 *
 * <p>Implemented by {@code SponsorServiceImpl}; callers inject this interface. The nested records
 * are the shapes the console reads, so they live here, on the contract, rather than on the
 * implementation.
 */
public interface SponsorService {

  record SponsorInfo(
      UUID id, String name, String shortName, String tag, String type, String method, String railCode) {}

  record CycleInfo(
      UUID id, LocalDate period, String state, String railRef,
      int scheduledCount, long scheduledMinor, Instant sentAt, Instant returnedAt) {}

  record RosterInfo(int members, int withoutBeneficiary) {}

  record ExceptionSummary(long total, long open, Map<String, Object> byKind) {}

  record Dashboard(
      SponsorInfo sponsor, CycleInfo cycle, RosterInfo roster, ExceptionSummary exceptions) {}

  record SponsorSummary(
      UUID id,
      String name,
      String shortName,
      String tag,
      String type,
      String method,
      String railCode,
      int membersCount,
      int enrolledCount,
      long openExceptions,
      long scheduledMinor,
      LocalDate latestPeriod,
      String latestCycleState,
      String latestBatchStatus) {}

  List<SponsorSummary> listSponsors(UUID onlySponsorId);

  /** The scheme's active sponsor id for an unscoped operations call that did not pick one. */
  Dashboard dashboard(UUID sponsorId);

  record SchemeTotals(int sponsors, int members, long openExceptions, long scheduledMinor) {}

  record SchemeCaseCounts(int toDecide, int toPay, int waitingPapers, int paidThisYear) {}

  record SchemeDashboard(
      List<Dashboard> sponsors, SchemeTotals totals, SchemeCaseCounts cases) {}

  /**
   * The scheme-wide dashboard for CSP operations: every sponsor's dashboard, summed, plus the
   * benefit-case queue counted by what it is waiting for.
   *
   * <p>Operations only — see the controller, which refuses any other role. A sponsor officer
   * must never see this: the per-sponsor dashboards carry another MDA's figures. The case
   * counts are the queue's own states: {@code verifying} is a case waiting for a decision,
   * {@code approved} is one waiting for operations to pay it, {@code reported} is one still
   * missing papers.
   */
  SchemeDashboard schemeDashboard();

  // ── Schedule upload ────────────────────────────────────────────────────────

  record ScheduleRow(String serviceNo, String name, long amountMinor) {}

  record Rejected(int row, String reason) {}

  /**
   * What an upload answers with.
   *
   * <p>No rejection list: rejection is decided by the job's match step, which has not run yet.
   * Returning an empty one would be claiming every row was fine before anything had looked at them.
   * The list is on the batch when it finishes.
   */
  record UploadResult(UUID cycleId, UUID batchId, int rowCount) {}

  /**
   * Upload the month's schedule. A preparer's job.
   *
   * <p>Take a payroll schedule and start turning it into money owed.
   *
   * <p>Returns as soon as the rows are safely written down, not when they are loaded. A federal
   * schedule is 8,412 rows and the spec's ceiling is a million; an HTTP request that runs for
   * minutes gets cut by a proxy, abandoned by a browser and retried by an officer, and the retry
   * produces a second million rows. So this stages and hands off — see ScheduleLoader and
   * ScheduleLoadJob — and the console watches the batch.
   */
  UploadResult uploadSchedule(
      SessionUser session, UUID sponsorId, LocalDate period, String filename, List<ScheduleRow> rows);

  /** Progress, for the console to poll while a load runs. */
  ScheduleLoader.Batch batchStatus(UUID batchId);

  /**
   * One schedule this sponsor has sent.
   *
   * <p>The shared home for an upload: the upload answers with a batch to watch, but that reference
   * lived only in the uploader's session, so no other officer — operations included — could open a
   * schedule somebody else sent. The list carries what a row needs to show and to open: the file,
   * the month, the load's state and counts, and who sent it.
   */
  record ScheduleLoad(
      UUID batchId,
      UUID cycleId,
      LocalDate period,
      String filename,
      int rowCount,
      String state,
      int stagedCount,
      int matchedCount,
      int loadedCount,
      Instant startedAt,
      Instant finishedAt,
      String failure,
      Instant createdAt,
      String uploadedBy) {}

  /** Every schedule this sponsor has sent, newest first. */
  List<ScheduleLoad> scheduleLoads(UUID sponsorId);

  // ── Reconciliation ─────────────────────────────────────────────────────────

  record ExceptionRow(
      UUID id, UUID memberId, String memberName, String cspId, String ourServiceNo,
      String kind, String nameAsWritten, String serviceNoAsWritten, String railResponse,
      long expectedMinor, long receivedMinor,
      String proposedAction, String proposedNote, Instant proposedAt, UUID proposedBy,
      String resolvedAction, String resolvedNote, Instant resolvedAt) {}

  record Reconciliation(
      String method, int matched, List<ExceptionRow> exceptions, ExceptionSummary summary) {}

  /**
   * One exception on its own, wherever in the sponsor's history it sits — the
   * permalink read.
   *
   * <p>The reconciliation read is pinned to one cycle, so a detail page built on
   * it can only ever show the latest cycle's rows: an exception from an
   * earlier cycle reads as no exception at all. This read searches every cycle
   * instead, and says which cycle the row belongs to, so the page can say
   * which month it is deciding.
   */
  record ExceptionDetail(ExceptionRow exception, UUID cycleId, LocalDate period) {}

  /**
   * One exception, by its own id or by the member CSP id on its closest match.
   *
   * <p>The reference in the address bar is the member's CSP id, not the
   * exception's own id — an officer pastes "the November exception on
   * CSP-114-88214", not a UUID — so both shapes resolve here. An unmatched row
   * carries no member of its own; it resolves by the closest match the read
   * model carries, the same one the queue shows.
   */
  ExceptionDetail exceptionDetail(UUID sponsorId, String ref);

  // ── Remittances ─────────────────────────────────────────────────────────────

  /**
   * One month's money, as the ledger has it.
   *
   * <p>A credit arriving is not cover. On a payroll rail one transfer covers thousands of members,
   * and it only becomes cover when it is matched to the return file member by member — so
   * {@code receivedMinor} is the sum of what was actually credited to members, not a number a bank
   * statement quoted. The difference between that and {@code scheduledMinor} is the variance
   * somebody has to explain.
   */
  record Remittance(
      UUID cycleId,
      LocalDate period,
      String state,
      String railRef,
      Instant valueDate,
      long scheduledMinor,
      long receivedMinor,
      int scheduledCount,
      int creditedCount,
      long varianceMinor,
      int openExceptions) {}

  /**
   * The last year of them, newest first.
   *
   * <p>Derived rather than stored. A remittances table would be a second place for the same facts
   * and a second thing to keep true: the cycle already says what was asked for, the contributions
   * say what arrived, and the exceptions say what is still unexplained. A figure that disagrees with
   * the ledger is worse than no figure, because it will be believed.
   */
  List<Remittance> remittances(UUID sponsorId, int limit);

  default List<Remittance> remittances(UUID sponsorId, LocalDate from, LocalDate to, int limit) {
    return remittances(sponsorId, limit);
  }

  record ExceptionRangeSummary(
      long total,
      long open,
      long resolved,
      Map<String, Object> byKind,
      Map<String, Object> openByKind,
      Map<String, Object> resolvedByKind) {}

  ExceptionRangeSummary exceptionsSummary(UUID sponsorId, LocalDate from, LocalDate to);

  record DataExchange(
      UUID id,
      String direction,
      String channel,
      LocalDate period,
      String mda,
      int lineCount,
      long totalMinor,
      String hashTotal,
      String status,
      Instant occurredAt,
      String note) {}

  List<DataExchange> exchanges(UUID sponsorId);

  Reconciliation reconciliation(UUID sponsorId, UUID cycleId);

  /** A preparer says what they think should happen. Nothing moves yet. */
  void propose(SessionUser session, UUID exceptionId, String action, String note);

  /**
   * What resolving an exception leaves the member as.
   *
   * <p>Resolving records a decision about the exception. It does not itself change membership:
   * ending a membership is the leaver flow's job — it ends the mandate, so the next batch leaves
   * the member out. There is no grace period here any more: a member is not kept on the scheme
   * by a clock, and 'remove' does not start one.
   */
  record Resolution(String memberState) {}

  /**
   * An approver commits it.
   *
   * <p>The aspect checks the permission, that a proposal exists, and that the approver is not the
   * person who proposed it. The database constraint refuses the row if it somehow gets past.
   */
  Resolution resolve(SessionUser session, UUID exceptionId, String note, UUID matchTo);

  record CloseResult(boolean closed, int credited) {}

  /**
   * Close the cycle.
   *
   * <p>Refused while anything is undecided. This is the console's whole reason to exist: an officer
   * cannot make fifty-seven problems disappear by pressing one button.
   *
   * <p>Checker-only rather than maker–checker: the month's work is the proposal, so there is no
   * separate one to require.
   */
  CloseResult closeCycle(SessionUser session, UUID cycleId, UUID sponsorId);

  // ── Roster, roles, audit ───────────────────────────────────────────────────

  /**
   * A member, as the roster screen reads one.
   *
   * <p>Carries the two facts the screen exists to show, and neither of them is on the members table.
   * "Who has not been deducted this month" is the reason an HR officer opens this page at all, and a
   * roster that only lists names makes them go and look at reconciliation instead — which is a
   * different screen answering a different question about a different month.
   *
   * <p>{@code hasBeneficiary} is the other one. An unnominated member is a benefit case that will take
   * twelve months instead of twenty days, and chasing them is work somebody does from this list.
   *
   * <p>{@code status} is the member's own standing — invited, enrolled, declined, exited — so the
   * roster can say who is a member and who only ever was invited, without a second call.
   */
  record RosterMember(
      UUID id,
      String cspId,
      String serviceNo,
      String name,
      String grade,
      String tier,
      /** invited, enrolled, declined, or exited — the members.status value. */
      String status,
      LocalDate memberSince,
      /** The latest contribution's status: confirmed, expected, failed — or null if never any. */
      String collectionState,
      String lastPeriod,
      boolean hasBeneficiary,
      /*
       * Null for almost everybody. Set together or not at all: the last day on
       * the payroll and the day cover stops being free — the second is what an
       * officer is chasing a direct debit against, and what somebody will be
       * asked about at a benefit case.
       */
      LocalDate leftOn,
      LocalDate graceUntil) {}

  /** The chip counts, so the filters say something true rather than something fixed. */
  record RosterCounts(int all, int paid, int notDeducted, int noBeneficiary) {}

  record Roster(List<RosterMember> members, RosterCounts counts, int page, int limit, int total) {
    public Roster(List<RosterMember> members, RosterCounts counts) {
      this(members, counts, 0, members.size(), counts.all());
    }
  }

  default Roster roster(UUID sponsorId, String search, int limit) {
    return roster(sponsorId, search, null, 0, limit);
  }

  Roster roster(UUID sponsorId, String search, String filter, int page, int limit);

  /**
   * One member's deduction mandate, as an HR officer reads it.
   *
   * <p>The same shape the member reads for themselves ({@link MemberService.MandateView}), and
   * the same latest-by-effective-date rule. The membership check is the fence: a sponsor reads
   * its own members' mandates and nobody else's. The read itself is sponsor-scoped, which the
   * mandates policy allows — unlike the member-side read, which has to run unscoped because the
   * policy has no member clause.
   */
  /**
   * The mandate register (final design §6.1, step 1): the live list of members with an active
   * deduction mandate. Only members who opted in appear — a mandate is created at enrolment,
   * and this is what a batch is built from. The sponsor fence is the members table: a sponsor
   * reads its own members' mandates and nobody else's. An optional MDA narrows it to the one
   * MDA a batch is built for.
   */
  record MandateRegisterLine(
      UUID mandateId,
      UUID memberId,
      String serviceNo,
      String cspId,
      String name,
      String tierId,
      long contributionMinor,
      LocalDate effectiveFrom,
      String mda) {}

  record MandateRegister(List<MandateRegisterLine> mandates) {}

  MandateRegister mandateRegister(UUID sponsorId, String mda);

  MemberService.MandateView memberMandate(UUID sponsorId, UUID memberId);

  /**
   * One member's full record, for HR.
   *
   * <p>Member fields on top; the latest consent, the latest mandate, and the last six ledger rows
   * underneath. Consent and mandate are null when there is nothing there yet — an invited member
   * has neither — rather than an invented empty record. The consent's tier comes from the mandate
   * that consent authorised (a consent record itself names no tier); before enrolment it is null.
   */
  record MemberConsent(
      UUID consentRecordId, String tierId, Instant consentedAt, String method) {}

  record MemberMandate(
      UUID mandateId, String status, long contributionMinor, LocalDate effectiveFrom) {}

  record MemberDetail(
      UUID id,
      String cspId,
      String serviceNo,
      String name,
      String grade,
      String mda,
      String status,
      String tier,
      LocalDate memberSince,
      MemberConsent consent,
      MemberMandate mandate,
      List<MemberService.LedgerRow> contributions) {}

  MemberDetail memberDetail(UUID sponsorId, UUID memberId);

  /**
   * This sponsor's collection cycles, newest month first, so the console can pick a past month's
   * reconciliation. The slim shape — id, period, state — is the picker; the remittances and
   * reconciliation endpoints carry the month's figures.
   */
  record CycleRow(UUID cycleId, LocalDate period, String state) {}

  List<CycleRow> cycles(UUID sponsorId);

  record ConsoleUser(
      UUID id, String name, String email, String role, String roleLabel,
      List<String> permissions, Instant lastSeenAt, boolean disabled) {}

  List<ConsoleUser> consoleUsers(UUID sponsorId);

  record AuditEntry(
      Instant at, String action, String subjectType, String subjectId,
      String actorName, String actorRole,
      /**
       * The audit detail's {@code origin} marker, if one was recorded — the
       * demo IPPIS simulator's returns carry {@code demo-ippis-simulator},
       * so the trail itself says the return was simulator-generated (D11).
       * Null for rows recorded without an origin.
       */
      String origin) {}

  List<AuditEntry> auditTrail(UUID sponsorId);
}
