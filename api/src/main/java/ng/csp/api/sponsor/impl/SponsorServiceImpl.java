package ng.csp.api.sponsor.impl;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.TextStyle;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import ng.csp.api.identity.MakerChecker;
import ng.csp.api.identity.Permission;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.member.api.MemberService;
import ng.csp.api.schedule.api.ScheduleLoader;
import ng.csp.api.sponsor.api.SponsorService;
import ng.csp.api.web.ApiException;
import ng.csp.api.util.Rows;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** The {@link SponsorService} implementation: one MDA's money, roster and exceptions, from the ledger. */
@Service
public class SponsorServiceImpl implements SponsorService {

  private final JdbcClient db;
  private final ScheduleLoader loader;
  private final ObjectMapper json;

  public SponsorServiceImpl(JdbcClient db, ObjectMapper json, ScheduleLoader loader) {
    this.db = db;
    this.json = json;
    this.loader = loader;
  }

  private SponsorInfo sponsorOr404(UUID sponsorId) {
    return db.sql(
            """
            SELECT id, name, short_name, tag, type::text AS type,
                   method::text AS method, rail_code
              FROM sponsors WHERE id = :id
            """)
        .param("id", sponsorId)
        .query(
            (rs, n) ->
                new SponsorInfo(
                    rs.getObject("id", UUID.class),
                    rs.getString("name"),
                    rs.getString("short_name"),
                    rs.getString("tag"),
                    rs.getString("type"),
                    rs.getString("method"),
                    rs.getString("rail_code")))
        .optional()
        .orElseThrow(() -> ApiException.notFound("No such sponsor."));
  }

  @Override
  public List<SponsorSummary> listSponsors(UUID onlySponsorId) {
    return db.sql(
            """
            SELECT s.id, s.name, s.short_name, s.tag, s.type::text AS type,
                   s.method::text AS method, s.rail_code,
                   (SELECT count(*)::int FROM members m WHERE m.sponsor_id = s.id) AS members_count,
                   (SELECT count(*)::int FROM members m WHERE m.sponsor_id = s.id AND m.status = 'enrolled') AS enrolled_count,
                   COALESCE((SELECT count(*)::bigint FROM reconciliation_exceptions e
                              JOIN collection_cycles cc ON cc.id = e.cycle_id
                             WHERE cc.sponsor_id = s.id AND e.resolved_at IS NULL), 0) AS open_exceptions,
                   c.period AS latest_period,
                   c.state::text AS latest_cycle_state,
                   COALESCE(c.scheduled_minor, 0) AS scheduled_minor,
                   pb.status AS latest_batch_status
              FROM sponsors s
              LEFT JOIN LATERAL (
                SELECT id, period, state, scheduled_minor
                  FROM collection_cycles
                 WHERE sponsor_id = s.id
                 ORDER BY period DESC
                 LIMIT 1
              ) c ON true
              LEFT JOIN LATERAL (
                SELECT b.status
                  FROM payroll_batches b
                  JOIN collection_cycles cc ON cc.id = b.cycle_id
                 WHERE cc.sponsor_id = s.id AND b.batch_type = 'deduction'
                 ORDER BY b.payroll_month DESC, b.created_at DESC
                 LIMIT 1
              ) pb ON true
             WHERE (CAST(:onlyId AS uuid) IS NULL OR s.id = CAST(:onlyId AS uuid))
             ORDER BY s.name
            """)
        .param("onlyId", onlySponsorId)
        .query(
            (rs, n) ->
                new SponsorSummary(
                    rs.getObject("id", UUID.class),
                    rs.getString("name"),
                    rs.getString("short_name"),
                    rs.getString("tag"),
                    rs.getString("type"),
                    rs.getString("method"),
                    rs.getString("rail_code"),
                    rs.getInt("members_count"),
                    rs.getInt("enrolled_count"),
                    rs.getLong("open_exceptions"),
                    rs.getLong("scheduled_minor"),
                    rs.getObject("latest_period", LocalDate.class),
                    rs.getString("latest_cycle_state"),
                    rs.getString("latest_batch_status")))
        .list();
  }

  @Override
  public Dashboard dashboard(UUID sponsorId) {
    var sponsor = sponsorOr404(sponsorId);

    var cycle =
        db.sql(
                """
                SELECT id, period, state::text AS state, rail_ref, scheduled_count,
                       scheduled_minor, sent_at, returned_at
                  FROM collection_cycles WHERE sponsor_id = :id
                 ORDER BY period DESC LIMIT 1
                """)
            .param("id", sponsorId)
            .query(
                (rs, n) ->
                    new CycleInfo(
                        rs.getObject("id", UUID.class),
                        rs.getObject("period", LocalDate.class),
                        rs.getString("state"),
                        rs.getString("rail_ref"),
                        rs.getInt("scheduled_count"),
                        rs.getLong("scheduled_minor"),
                        Rows.instant(rs, "sent_at"),
                        Rows.instant(rs, "returned_at")))
            .optional()
            .orElse(null);

    var members =
        db.sql("SELECT count(*)::int FROM members WHERE sponsor_id = :id")
            .param("id", sponsorId)
            .query(Integer.class)
            .single();

    var noBeneficiary =
        db.sql(
                """
                SELECT count(*)::int FROM members m
                 WHERE m.sponsor_id = :id AND NOT m.has_payee_beneficiary
                """)
            .param("id", sponsorId)
            .query(Integer.class)
            .single();

    var summary = cycle == null ? emptySummary() : summaryFor(cycle.id());

    return new Dashboard(sponsor, cycle, new RosterInfo(members, noBeneficiary), summary);
  }

  private ExceptionSummary summaryFor(UUID cycleId) {
    return db.sql("SELECT total, open, by_kind FROM cycle_exception_summary WHERE cycle_id = :id")
        .param("id", cycleId)
        .query(
            (rs, n) -> {
              var raw = rs.getString("by_kind");
              Map<String, Object> byKind =
                  raw == null ? Map.of() : json.readValue(raw, Map.class);
              return new ExceptionSummary(rs.getLong("total"), rs.getLong("open"), byKind);
            })
        .optional()
        .orElseGet(SponsorServiceImpl::emptySummary);
  }

  private static ExceptionSummary emptySummary() {
    return new ExceptionSummary(0, 0, Map.of());
  }

  @Override
  public SchemeDashboard schemeDashboard() {
    var dashboards =
        db.sql("SELECT id FROM sponsors ORDER BY name")
            .query(UUID.class)
            .list()
            .stream()
            .map(this::dashboard)
            .toList();

    var totals =
        new SchemeTotals(
            dashboards.size(),
            dashboards.stream().mapToInt(d -> d.roster().members()).sum(),
            dashboards.stream().mapToLong(d -> d.exceptions().open()).sum(),
            dashboards.stream()
                .mapToLong(d -> d.cycle() == null ? 0 : d.cycle().scheduledMinor())
                .sum());

    var cases =
        db.sql(
                """
                SELECT count(*) FILTER (WHERE status = 'verifying')::int AS to_decide,
                       count(*) FILTER (WHERE status = 'approved')::int AS to_pay,
                       count(*) FILTER (WHERE status = 'reported')::int AS waiting,
                       count(*) FILTER (WHERE status = 'paid'
                                          AND paid_at >= date_trunc('year', now()))::int AS paid_year
                  FROM benefit_cases
                """)
            .query(
                (rs, n) ->
                    new SchemeCaseCounts(
                        rs.getInt("to_decide"),
                        rs.getInt("to_pay"),
                        rs.getInt("waiting"),
                        rs.getInt("paid_year")))
            .single();

    return new SchemeDashboard(dashboards, totals, cases);
  }

  // ── Schedule upload ────────────────────────────────────────────────────────

  @Override
  @Transactional
  public UploadResult uploadSchedule(
      SessionUser session, UUID sponsorId, LocalDate period, String filename, List<ScheduleRow> rows) {

    var sponsor = sponsorOr404(sponsorId);
    if (!"payroll".equals(sponsor.method())) {
      throw ApiException.conflict(
          "no_schedule_on_this_rail",
          "Self-paying sponsors have no schedule to send — collection is by direct debit.");
    }

    db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", period).query(String.class).single();

    /*
     * A closed month is a settled record, and a schedule file for it must
     * not reopen the cycle: the upsert below would reset the state to
     * 'sent' and stage a second load whose finalise recomputes the cycle's
     * totals — and the close step would then confirm both loads' expected
     * rows. A correction to a closed month is a reversal batch against the
     * reconciled deduction batch, never a new schedule file.
     *
     * 'closed' is the cycle state machine's only terminal state (V2
     * cycle_state: draft, sent, awaiting_return, reconciling, closed — there
     * is no 'reconciled' cycle state; that is a batch status). A cycle
     * still in flight keeps today's behaviour and may be re-uploaded.
     *
     * FOR UPDATE, so a close landing between this read and the upsert
     * cannot slip a re-upload past the guard: the close's own update waits
     * on this row until this transaction ends.
     */
    var existingState =
        db.sql(
                """
                SELECT state::text AS state FROM collection_cycles
                 WHERE sponsor_id = :s AND period = :p FOR UPDATE
                """)
            .param("s", sponsorId)
            .param("p", period)
            .query(String.class)
            .optional();
    if (existingState.isPresent() && "closed".equals(existingState.get())) {
      var month =
          period.getMonth().getDisplayName(TextStyle.FULL, Locale.ENGLISH)
              + " "
              + period.getYear();
      throw ApiException.conflict(
          "cycle_closed",
          "The schedule for %s cannot be uploaded — that month is closed. A closed month is a settled record: correct it with a reversal batch against the reconciled deduction batch, not a new schedule file."
              .formatted(month));
    }

    /*
     * The cycle is created with zero totals and filled in by the job's last
     * step, from what was actually loaded. A file claiming a million rows and a
     * load that produced 900,000 contributions disagree, and the number worth
     * having is the one backed by rows.
     */
    var railRef = "%s/%02d".formatted(sponsor.railCode(), period.getMonthValue());
    var cycleId =
        db.sql(
                """
                INSERT INTO collection_cycles
                  (sponsor_id, period, state, rail_ref, scheduled_count, scheduled_minor, sent_at)
                VALUES (:s, :p, 'sent', :ref, 0, 0, now())
                ON CONFLICT (sponsor_id, period) DO UPDATE
                  SET state = 'sent', sent_at = now()
                RETURNING id
                """)
            .param("s", sponsorId)
            .param("p", period)
            .param("ref", railRef)
            .query(UUID.class)
            .single();

    var batchId =
        loader.stage(
            cycleId,
            filename,
            session.userId(),
            rows.stream()
                .map(r -> new ScheduleLoader.Row(r.serviceNo(), r.name(), r.amountMinor()))
                .toList());

    audit(session, sponsorId, "schedule.uploaded", "cycle", cycleId.toString(),
        Map.of("period", period.toString(), "rows", rows.size(), "batch", batchId.toString()));

    loader.launch(batchId, sponsorId, cycleId, period, sponsor.railCode());

    // Nothing is rejected yet — rejection is decided by the match step, and the
    // list is on the batch once it finishes. Reporting an empty list here would
    // be claiming every row was fine before anything had looked.
    return new UploadResult(cycleId, batchId, rows.size());
  }

  @Override
  public ScheduleLoader.Batch batchStatus(UUID batchId) {
    return loader.status(batchId);
  }

  @Override
  public List<ScheduleLoad> scheduleLoads(UUID sponsorId) {
    sponsorOr404(sponsorId);
    return db.sql(
            """
            SELECT sb.id, sb.cycle_id, cc.period, sb.filename, sb.row_count,
                   sb.state, sb.staged_count, sb.matched_count, sb.loaded_count,
                   sb.started_at, sb.finished_at, sb.failure, sb.created_at,
                   u.full_name AS uploaded_by
              FROM schedule_batches sb
              JOIN collection_cycles cc ON cc.id = sb.cycle_id
              LEFT JOIN users u ON u.id = sb.uploaded_by
             WHERE cc.sponsor_id = :s AND sb.direction = 'outbound'
             ORDER BY sb.created_at DESC
            """)
        .param("s", sponsorId)
        .query(
            (rs, n) ->
                new ScheduleLoad(
                    rs.getObject("id", UUID.class),
                    rs.getObject("cycle_id", UUID.class),
                    rs.getObject("period", LocalDate.class),
                    rs.getString("filename"),
                    rs.getInt("row_count"),
                    rs.getString("state"),
                    rs.getInt("staged_count"),
                    rs.getInt("matched_count"),
                    rs.getInt("loaded_count"),
                    Rows.instant(rs, "started_at"),
                    Rows.instant(rs, "finished_at"),
                    rs.getString("failure"),
                    Rows.instant(rs, "created_at"),
                    rs.getString("uploaded_by")))
        .list();
  }

  // ── Reconciliation ─────────────────────────────────────────────────────────

  @Override
  public List<Remittance> remittances(UUID sponsorId, int limit) {
    return remittances(sponsorId, null, null, limit);
  }

  @Override
  public List<Remittance> remittances(UUID sponsorId, LocalDate from, LocalDate to, int limit) {
    var start = from == null ? null : from.withDayOfMonth(1);
    var end = to == null ? null : to.withDayOfMonth(1);
    if (start != null && end != null && end.isBefore(start)) {
      var tmp = start;
      start = end;
      end = tmp;
    }
    return db.sql(
            """
            SELECT c.id, c.period, c.state::text AS state, c.rail_ref, c.returned_at,
                   c.scheduled_count, c.scheduled_minor,
                   COALESCE((SELECT SUM(k.amount_minor) FROM contributions k
                              WHERE k.cycle_id = c.id AND k.status = 'confirmed'), 0) AS received,
                   COALESCE((SELECT count(*) FROM contributions k
                              WHERE k.cycle_id = c.id AND k.status = 'confirmed'), 0) AS credited,
                   COALESCE((SELECT count(*) FROM reconciliation_exceptions e
                              WHERE e.cycle_id = c.id AND e.resolved_at IS NULL), 0) AS open_exceptions
              FROM collection_cycles c
             WHERE c.sponsor_id = :s
               AND (CAST(:fromDate AS date) IS NULL OR c.period >= CAST(:fromDate AS date))
               AND (CAST(:toDate AS date) IS NULL OR c.period <= CAST(:toDate AS date))
             ORDER BY c.period DESC
             LIMIT :limit
            """)
        .param("s", sponsorId)
        .param("fromDate", start)
        .param("toDate", end)
        .param("limit", limit)
        .query(
            (rs, n) -> {
              var scheduled = rs.getLong("scheduled_minor");
              var received = rs.getLong("received");
              return new Remittance(
                  rs.getObject("id", UUID.class),
                  rs.getObject("period", LocalDate.class),
                  rs.getString("state"),
                  rs.getString("rail_ref"),
                  Rows.instant(rs, "returned_at"),
                  scheduled,
                  received,
                  rs.getInt("scheduled_count"),
                  rs.getInt("credited"),
                  // Negative when less arrived than was asked for, which is the
                  // direction that costs somebody their cover.
                  received - scheduled,
                  rs.getInt("open_exceptions"));
            })
        .list();
  }

  @Override
  public ExceptionRangeSummary exceptionsSummary(UUID sponsorId, LocalDate from, LocalDate to) {
    sponsorOr404(sponsorId);
    var start = from == null ? null : from.withDayOfMonth(1);
    var end = to == null ? null : to.withDayOfMonth(1);
    if (start != null && end != null && end.isBefore(start)) {
      var tmp = start;
      start = end;
      end = tmp;
    }
    var byKind = new java.util.LinkedHashMap<String, Object>();
    var openByKind = new java.util.LinkedHashMap<String, Object>();
    var resolvedByKind = new java.util.LinkedHashMap<String, Object>();
    final long[] totals = new long[3];
    db.sql(
            """
            SELECT e.kind::text AS kind,
                   count(*)::bigint AS total,
                   count(*) FILTER (WHERE e.resolved_at IS NULL)::bigint AS open_count,
                   count(*) FILTER (WHERE e.resolved_at IS NOT NULL)::bigint AS resolved_count
              FROM reconciliation_exceptions e
              JOIN collection_cycles c ON c.id = e.cycle_id
             WHERE c.sponsor_id = :s
               AND (CAST(:fromDate AS date) IS NULL OR c.period >= CAST(:fromDate AS date))
               AND (CAST(:toDate AS date) IS NULL OR c.period <= CAST(:toDate AS date))
             GROUP BY e.kind
             ORDER BY total DESC
            """)
        .param("s", sponsorId)
        .param("fromDate", start)
        .param("toDate", end)
        .query(rs -> {
          var kind = rs.getString("kind");
          long t = rs.getLong("total");
          long o = rs.getLong("open_count");
          long r = rs.getLong("resolved_count");
          byKind.put(kind, t);
          openByKind.put(kind, o);
          resolvedByKind.put(kind, r);
          totals[0] += t;
          totals[1] += o;
          totals[2] += r;
        });
    return new ExceptionRangeSummary(totals[0], totals[1], totals[2], byKind, openByKind, resolvedByKind);
  }

  @Override
  public List<DataExchange> exchanges(UUID sponsorId) {
    sponsorOr404(sponsorId);
    var list = new java.util.ArrayList<DataExchange>();
    db.sql(
            """
            SELECT b.id, b.payroll_month, b.mda, b.line_count, b.total_amount_minor,
                   b.hash_total, b.status, b.submitted_at, b.created_at,
                   COUNT(l.id) FILTER (WHERE l.status IN ('matched', 'partial'))::int AS returned_lines,
                   COALESCE(SUM(l.actual_amount_minor), 0)::bigint AS received_minor
              FROM payroll_batches b
              JOIN collection_cycles c ON c.id = b.cycle_id
              LEFT JOIN payroll_batch_lines l ON l.batch_id = b.id
             WHERE c.sponsor_id = :s
             GROUP BY b.id
             ORDER BY COALESCE(b.submitted_at, b.created_at) DESC
             LIMIT 40
            """)
        .param("s", sponsorId)
        .query(rs -> {
          var id = rs.getObject("id", UUID.class);
          var period = rs.getObject("payroll_month", LocalDate.class);
          var mda = rs.getString("mda");
          var count = rs.getInt("line_count");
          var total = rs.getLong("total_amount_minor");
          var hash = rs.getString("hash_total");
          var status = rs.getString("status");
          var submittedAt = Rows.instant(rs, "submitted_at");
          var createdAt = Rows.instant(rs, "created_at");
          int retLines = rs.getInt("returned_lines");
          long recMinor = rs.getLong("received_minor");
          if ("remitted".equals(status) || "reconciled".equals(status)) {
            list.add(
                new DataExchange(
                    id, "inbound", "IPPIS -> CSP", period, mda, retLines > 0 ? retLines : count,
                    recMinor > 0 ? recMinor : total, hash, status,
                    submittedAt != null ? submittedAt : createdAt,
                    "Return remittance received & matched line by line"));
          }
          list.add(
              new DataExchange(
                  id, "outbound", "CSP -> MDA / IPPIS", period, mda, count, total, hash, status,
                  submittedAt != null ? submittedAt : createdAt,
                  "submitted".equals(status)
                      ? "Deduction instruction dispatched; awaiting IPPIS return extract"
                      : "draft".equals(status)
                          ? "Prepared outbound batch awaiting checker authorisation"
                          : "authorised".equals(status)
                              ? "Authorised instruction ready for dispatch to IPPIS"
                              : "Deduction instruction sent to IPPIS payroll unit"));
        });
    return list;
  }

  @Override
  public Reconciliation reconciliation(UUID sponsorId, UUID cycleId) {
    var sponsor = sponsorOr404(sponsorId);
    /*
     * How many rows on the schedule came back without a question against them.
     *
     * Deliberately not "how many contributions are confirmed". Nothing is
     * credited until the cycle is closed, so that count is zero for every cycle
     * that is still being reconciled — which is every cycle this screen is ever
     * looked at. It made the match bar read "0 of 8,412 reconciled" on a file
     * where all but three rows were fine.
     *
     * What an officer is asking here is about the *file*: of everything we sent,
     * how much came back needing a decision. That is the schedule less the
     * exceptions still open against it — resolved rows do not count against
     * the month any more, or the bar would still read "42 of 46 reconciled"
     * after every row had an answer, and a closed cycle would read "40 of 42"
     * forever. Resolved rows stay reachable on their permalink and in the
     * audit trail; they are only out of this queue.
     */
    var matched =
        db.sql(
                """
                SELECT GREATEST(
                         c.scheduled_count
                           - (SELECT count(*)::int FROM reconciliation_exceptions e
                               WHERE e.cycle_id = c.id AND e.resolved_at IS NULL),
                         0)::int
                  FROM collection_cycles c
                 WHERE c.id = :c
                """)
            .param("c", cycleId)
            .query(Integer.class)
            .single();

    var exceptions =
        db.sql(
                """
                SELECT e.id, e.member_id, e.kind::text AS kind, e.name_as_written,
                       e.service_no_as_written, e.rail_response, e.expected_minor, e.received_minor,
                       e.proposed_action::text AS proposed_action, e.proposed_note, e.proposed_at, e.proposed_by,
                       e.resolved_action::text AS resolved_action, e.resolved_note, e.resolved_at,
                       m.full_name, m.csp_id, m.service_no
                  FROM reconciliation_exceptions e
                  LEFT JOIN members m ON m.id = e.member_id
                 WHERE e.cycle_id = :c AND e.resolved_at IS NULL
                 ORDER BY e.created_at
                """)
            .param("c", cycleId)
            .query((rs, n) -> mapExceptionRow(rs))
            .list();

    // The client branches on this, never on the sponsor's name.
    // `summary` still counts every exception raised in the cycle, resolved
    // or not: the exceptions-by-kind chart reads it, and the chart shows
    // what went wrong, not only what is still open. The queue above is the
    // open rows; the summary is the whole month.
    return new Reconciliation(
        sponsor.method(), matched, fillClosestMatches(sponsorId, exceptions), summaryFor(cycleId));
  }

  /**
   * One exception row, as the queue and the detail page both read it.
   *
   * <p>The member columns come from the member the row is linked to, when it
   * has one. An unmatched row has none — its closest match is filled in by
   * {@link #fillClosestMatches} after the read, never by this mapper.
   */
  private ExceptionRow mapExceptionRow(ResultSet rs) throws SQLException {
    return new ExceptionRow(
        rs.getObject("id", UUID.class),
        rs.getObject("member_id", UUID.class),
        rs.getString("full_name"),
        rs.getString("csp_id"),
        rs.getString("service_no"),
        rs.getString("kind"),
        rs.getString("name_as_written"),
        rs.getString("service_no_as_written"),
        rs.getString("rail_response"),
        rs.getLong("expected_minor"),
        rs.getLong("received_minor"),
        rs.getString("proposed_action"),
        rs.getString("proposed_note"),
        Rows.instant(rs, "proposed_at"),
        rs.getObject("proposed_by", UUID.class),
        rs.getString("resolved_action"),
        rs.getString("resolved_note"),
        Rows.instant(rs, "resolved_at"));
  }

  /** One exception row with the cycle it belongs to, for the permalink read. */
  private record LoadedException(ExceptionRow row, UUID cycleId, LocalDate period) {}

  /** A roster member as a candidate for the closest match: the names the file could have meant. */
  private record MemberCandidate(UUID id, String fullName, String displayName, String cspId, String serviceNo) {}

  /**
   * The closest member match for rows the file never linked to a member.
   *
   * <p>An unmatched row has no {@code member_id}, so the member columns the
   * mapper read are all null and the "closest member match" panel is a row of
   * dashes — even when the member is on the roster and the only thing wrong
   * is the spelling on the file. The match is computed here, at read time,
   * and it is a suggestion, not a link: nothing is written back, and the row
   * is only ever linked to the member when an approver resolves it with that
   * member as {@code matchTo}. A suggestion that became a link on its own
   * would credit the wrong person with nobody deciding it.
   *
   * <p>An exact service number wins outright — it is the member's own number.
   * Otherwise the written name must have at least two tokens (a surname alone
   * matches a family, not a person) and every one of its tokens must appear
   * in the member's full name, case aside, so "ADAEZE OKAFOR" finds "Adaeze
   * Nkiru Okafor" — the middle name the file left out does not break it —
   * while "OKAFOR" alone, or a name with a token no member carries, matches
   * nobody. Among members that qualify, the one whose name has the fewest
   * extra tokens wins; a tie is no match rather than a guess between two
   * people with the same name.
   */
  private List<ExceptionRow> fillClosestMatches(UUID sponsorId, List<ExceptionRow> rows) {
    if (rows.stream().noneMatch(r -> r.memberId() == null)) {
      return rows;
    }
    var candidates =
        db.sql(
                """
                SELECT id, full_name, display_name, csp_id, service_no
                  FROM members WHERE sponsor_id = :s
                """)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    new MemberCandidate(
                        rs.getObject("id", UUID.class),
                        rs.getString("full_name"),
                        rs.getString("display_name"),
                        rs.getString("csp_id"),
                        rs.getString("service_no")))
            .list();
    if (candidates.isEmpty()) {
      return rows;
    }
    return rows.stream()
        .map(
            row -> {
              if (row.memberId() != null) {
                return row;
              }
              var match = closestMatch(row, candidates);
              if (match == null) {
                return row;
              }
              return new ExceptionRow(
                  row.id(),
                  match.id(),
                  match.fullName(),
                  match.cspId(),
                  match.serviceNo(),
                  row.kind(),
                  row.nameAsWritten(),
                  row.serviceNoAsWritten(),
                  row.railResponse(),
                  row.expectedMinor(),
                  row.receivedMinor(),
                  row.proposedAction(),
                  row.proposedNote(),
                  row.proposedAt(),
                  row.proposedBy(),
                  row.resolvedAction(),
                  row.resolvedNote(),
                  row.resolvedAt());
            })
        .toList();
  }

  /** The one member a written name and service number point at, or null when it points at nobody. */
  private MemberCandidate closestMatch(ExceptionRow row, List<MemberCandidate> candidates) {
    if (row.serviceNoAsWritten() != null && !row.serviceNoAsWritten().isBlank()) {
      var byServiceNo =
          candidates.stream().filter(c -> row.serviceNoAsWritten().equals(c.serviceNo())).toList();
      if (byServiceNo.size() == 1) {
        return byServiceNo.getFirst();
      }
    }
    var written = tokens(row.nameAsWritten());
    if (written.size() < 2) {
      return null;
    }
    MemberCandidate best = null;
    var bestExtra = Integer.MAX_VALUE;
    var tied = false;
    for (var candidate : candidates) {
      var nameTokens = tokens(candidate.fullName() != null ? candidate.fullName() : candidate.displayName());
      if (!nameTokens.containsAll(written)) {
        continue;
      }
      var extra = nameTokens.size() - written.size();
      if (extra < bestExtra) {
        best = candidate;
        bestExtra = extra;
        tied = false;
      } else if (extra == bestExtra) {
        tied = true;
      }
    }
    return tied ? null : best;
  }

  /** A name as the tokens it is made of, case aside: "ADAEZE OKAFOR" is {ADAEZE, OKAFOR}. */
  private static Set<String> tokens(String name) {
    if (name == null) {
      return Set.of();
    }
    var out = new LinkedHashSet<String>();
    for (var part : name.toUpperCase(Locale.ROOT).split("[^\\p{L}]+")) {
      if (!part.isBlank()) {
        out.add(part);
      }
    }
    return out;
  }

  @Override
  public ExceptionDetail exceptionDetail(UUID sponsorId, String ref) {
    sponsorOr404(sponsorId);
    var loaded =
        db.sql(
                """
                SELECT e.id, e.member_id, e.kind::text AS kind, e.name_as_written,
                       e.service_no_as_written, e.rail_response, e.expected_minor, e.received_minor,
                       e.proposed_action::text AS proposed_action, e.proposed_note, e.proposed_at, e.proposed_by,
                       e.resolved_action::text AS resolved_action, e.resolved_note, e.resolved_at,
                       m.full_name, m.csp_id, m.service_no,
                       e.cycle_id, c.period
                  FROM reconciliation_exceptions e
                  LEFT JOIN members m ON m.id = e.member_id
                  JOIN collection_cycles c ON c.id = e.cycle_id
                 WHERE c.sponsor_id = :s
                 ORDER BY e.resolved_at NULLS FIRST, c.period DESC, e.created_at
                """)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    new LoadedException(
                        mapExceptionRow(rs),
                        rs.getObject("cycle_id", UUID.class),
                        rs.getObject("period", LocalDate.class)))
            .list();
    var filled =
        fillClosestMatches(sponsorId, loaded.stream().map(LoadedException::row).toList());
    var refId = tryParseUuid(ref);
    for (var i = 0; i < loaded.size(); i++) {
      var row = filled.get(i);
      var byId = refId != null && refId.equals(row.id());
      var byCsp = row.cspId() != null && row.cspId().equalsIgnoreCase(ref);
      if (byId || byCsp) {
        return new ExceptionDetail(row, loaded.get(i).cycleId(), loaded.get(i).period());
      }
    }
    throw ApiException.notFound("No exception with that reference.");
  }

  /** A reference as an exception id, or null when it is a member CSP id instead. */
  private static UUID tryParseUuid(String ref) {
    try {
      return UUID.fromString(ref);
    } catch (IllegalArgumentException e) {
      return null;
    }
  }

  @Override
  @Transactional
  public void propose(SessionUser session, UUID exceptionId, String action, String note) {
    var sponsorId = sponsorOfException(exceptionId);
    session.assertSponsorScope(sponsorId);

    var updated =
        db.sql(
                """
                UPDATE reconciliation_exceptions
                   SET proposed_action = CAST(:a AS exception_action),
                       proposed_note = :note, proposed_by = :u, proposed_at = now()
                 WHERE id = :id AND resolved_action IS NULL
                """)
            .param("a", action)
            .param("note", note)
            .param("u", session.userId())
            .param("id", exceptionId)
            .update();
    if (updated == 0) {
      throw ApiException.conflict("already_resolved", "That exception is already resolved.");
    }
    audit(session, sponsorId, "exception.proposed", "exception", exceptionId.toString(),
        Map.of("action", action, "note", note));
  }

  @Override
  @Transactional
  @MakerChecker(commits = Permission.EXCEPTION_RESOLVE, subject = "exception")
  public Resolution resolve(SessionUser session, UUID exceptionId, String note, UUID matchTo) {
    var sponsorId = sponsorOfException(exceptionId);
    session.assertSponsorScope(sponsorId);

    var row =
        db.sql(
                """
                SELECT e.cycle_id, e.member_id, e.kind::text AS kind, e.received_minor,
                       e.proposed_action::text AS proposed_action, e.resolved_action,
                       c.period, s.rail_code
                  FROM reconciliation_exceptions e
                  JOIN collection_cycles c ON c.id = e.cycle_id
                  JOIN sponsors s ON s.id = c.sponsor_id
                 WHERE e.id = :id
                   FOR UPDATE OF e
                """)
            .param("id", exceptionId)
            .query(
                (rs, n) ->
                    Map.of(
                        "cycleId", rs.getObject("cycle_id", UUID.class),
                        "memberId", String.valueOf(rs.getObject("member_id", UUID.class)),
                        "received", rs.getLong("received_minor"),
                        "action", String.valueOf(rs.getString("proposed_action")),
                        "resolved", String.valueOf(rs.getString("resolved_action")),
                        "period", rs.getObject("period", LocalDate.class),
                        "railCode", rs.getString("rail_code")))
            .optional()
            .orElseThrow(() -> ApiException.notFound("No such exception."));

    if (!"null".equals(row.get("resolved"))) {
      throw ApiException.conflict("already_resolved", "That exception is already resolved.");
    }

    var action = (String) row.get("action");
    var memberId =
        matchTo != null
            ? matchTo
            : "null".equals(row.get("memberId")) ? null : UUID.fromString((String) row.get("memberId"));

    if ("match".equals(action) && memberId == null) {
      throw ApiException.badRequest("Matching needs the member to match to.");
    }

    db.sql(
            """
            UPDATE reconciliation_exceptions
               SET resolved_action = proposed_action, resolved_note = :note,
                   resolved_by = :u, resolved_at = now(),
                   member_id = COALESCE(:m, member_id)
             WHERE id = :id
            """)
        .param("note", note)
        .param("u", session.userId())
        .param("m", memberId)
        .param("id", exceptionId)
        .update();

    // Matching credits the member with a new row, never an edit — which is why a
    // mistake here is recoverable and visible rather than quiet. The credit is
    // always a payroll contribution: there is no other collection.
    if ("match".equals(action) && memberId != null) {
      db.sql(
              """
              INSERT INTO contributions
                (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
              VALUES (:m, :c, :p, :amt, 'payroll', 'confirmed', :ref, now())
              """)
          .param("m", memberId)
          .param("c", row.get("cycleId"))
          .param("p", row.get("period"))
          .param("amt", row.get("received"))
          .param("ref", row.get("railCode"))
          .update();
    }

    audit(session, sponsorId, "exception." + action, "exception", exceptionId.toString(),
        Map.of("note", note, "memberId", String.valueOf(memberId)));

    return new Resolution("in_force");
  }

  @Override
  @Transactional
  @MakerChecker(commits = Permission.CYCLE_CLOSE, subject = "cycle", requiresProposal = false)
  public CloseResult closeCycle(SessionUser session, UUID cycleId, UUID sponsorId) {
    session.assertSponsorScope(sponsorId);

    var open =
        db.sql(
                """
                SELECT count(*)::int FROM reconciliation_exceptions
                 WHERE cycle_id = :c AND resolved_action IS NULL
                """)
            .param("c", cycleId)
            .query(Integer.class)
            .single();
    if (open > 0) {
      throw ApiException.conflict(
          "exceptions_open",
          "%d exception(s) still need a decision before this cycle can close.".formatted(open));
    }

    // Closing is permanent and confirms every expected contribution as if the
    // money arrived, so it is gated on the money, not just on the queue being
    // empty: the return file must have arrived — a cycle that was only just
    // sent has zero exceptions and would otherwise close with nothing behind
    // it — and the deduction batch must have been reconciled against it.
    var returnedAt =
        db.sql(
                """
                SELECT returned_at FROM collection_cycles
                 WHERE id = :c AND sponsor_id = :s
                """)
            .param("c", cycleId)
            .param("s", sponsorId)
            .query((rs, n) -> Rows.instant(rs, "returned_at"))
            .optional()
            .orElseThrow(() -> ApiException.notFound("No such cycle."));
    if (returnedAt == null) {
      throw ApiException.conflict(
          "return_not_received",
          "The return file for this month has not arrived yet — there is nothing to close. Close the month only after the return file is received and reconciled.");
    }
    var batchStatus =
        db.sql(
                """
                SELECT status FROM payroll_batches
                 WHERE cycle_id = :c AND batch_type = 'deduction'
                 ORDER BY payroll_month DESC, created_at DESC
                 LIMIT 1
                """)
            .param("c", cycleId)
            .query(String.class)
            .optional()
            .orElse(null);
    if (!"reconciled".equals(batchStatus)) {
      throw ApiException.conflict(
          "batch_not_reconciled",
          "The deduction batch for this month has not been reconciled yet — reconcile it before closing the month.");
    }

    var closed =
        db.sql(
                """
                UPDATE collection_cycles
                   SET state = 'closed', closed_at = now(), closed_by = :u
                 WHERE id = :c AND sponsor_id = :s AND state <> 'closed'
                """)
            .param("u", session.userId())
            .param("c", cycleId)
            .param("s", sponsorId)
            .update();
    if (closed == 0) {
      throw ApiException.conflict("already_closed", "That cycle is already closed.");
    }

    // Everything still merely expected on a closed cycle is now confirmed.
    var credited =
        db.sql(
                """
                INSERT INTO contributions
                  (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
                SELECT member_id, cycle_id, period, amount_minor, source, 'confirmed', rail_ref, now()
                  FROM contributions
                 WHERE cycle_id = :c AND status = 'expected'
                """)
            .param("c", cycleId)
            .update();

    audit(session, sponsorId, "cycle.closed", "cycle", cycleId.toString(), Map.of("credited", credited));
    return new CloseResult(true, credited);
  }

  // ── Roster, roles, audit ───────────────────────────────────────────────────

  @Override
  public Roster roster(UUID sponsorId, String search, String filter, int page, int limit) {
    String cleanSearch = (search == null || search.isBlank()) ? null : search.trim();
    String cleanFilter = (filter == null || filter.isBlank()) ? "all" : filter.trim().toLowerCase();
    int safePage = Math.max(0, page);
    int safeLimit = Math.clamp(limit, 1, 200);
    int offset = safePage * safeLimit;

    var members =
        db.sql(
                """
                SELECT m.id, m.csp_id, m.service_no, m.full_name, m.grade, m.tier,
                       m.status::text AS status,
                       m.member_since,
                       c.status::text AS collection_state,
                       c.period       AS last_period,
                       m.has_payee_beneficiary AS has_beneficiary,
                       m.left_payroll_on, m.grace_until
                  FROM members m
                  LEFT JOIN LATERAL (
                    SELECT status, period FROM contributions
                     WHERE member_id = m.id
                     ORDER BY period DESC
                     LIMIT 1
                  ) c ON true
                 WHERE m.sponsor_id = :s
                   AND (CAST(:q AS text) IS NULL
                        OR m.full_name     ILIKE '%' || CAST(:q AS text) || '%'
                        OR m.display_name ILIKE '%' || CAST(:q AS text) || '%'
                        OR m.csp_id       ILIKE '%' || CAST(:q AS text) || '%'
                        OR m.service_no   ILIKE '%' || CAST(:q AS text) || '%')
                   AND (
                     :f = 'all'
                     OR (:f = 'paid' AND c.status = 'confirmed')
                     OR (:f = 'not_deducted' AND c.status IS DISTINCT FROM 'confirmed' AND m.left_payroll_on IS NULL)
                     OR (:f = 'no_beneficiary' AND NOT m.has_payee_beneficiary)
                   )
                 ORDER BY m.full_name, m.id
                 LIMIT :limit OFFSET :offset
                """)
            .param("s", sponsorId)
            .param("q", cleanSearch)
            .param("f", cleanFilter)
            .param("limit", safeLimit)
            .param("offset", offset)
            .query(
                (rs, n) ->
                    new RosterMember(
                        rs.getObject("id", UUID.class),
                        rs.getString("csp_id"),
                        rs.getString("service_no"),
                        rs.getString("full_name"),
                        rs.getString("grade"),
                        rs.getString("tier"),
                        rs.getString("status"),
                        rs.getObject("member_since", LocalDate.class),
                        rs.getString("collection_state"),
                        String.valueOf(rs.getObject("last_period", LocalDate.class)),
                        rs.getBoolean("has_beneficiary"),
                        rs.getObject("left_payroll_on", LocalDate.class),
                        rs.getObject("grace_until", LocalDate.class)))
            .list();

    var total =
        db.sql(
                """
                SELECT count(*)::int
                  FROM members m
                  LEFT JOIN LATERAL (
                    SELECT status FROM contributions
                     WHERE member_id = m.id ORDER BY period DESC LIMIT 1
                  ) c ON true
                 WHERE m.sponsor_id = :s
                   AND (CAST(:q AS text) IS NULL
                        OR m.full_name     ILIKE '%' || CAST(:q AS text) || '%'
                        OR m.display_name ILIKE '%' || CAST(:q AS text) || '%'
                        OR m.csp_id       ILIKE '%' || CAST(:q AS text) || '%'
                        OR m.service_no   ILIKE '%' || CAST(:q AS text) || '%')
                   AND (
                     :f = 'all'
                     OR (:f = 'paid' AND c.status = 'confirmed')
                     OR (:f = 'not_deducted' AND c.status IS DISTINCT FROM 'confirmed' AND m.left_payroll_on IS NULL)
                     OR (:f = 'no_beneficiary' AND NOT m.has_payee_beneficiary)
                   )
                """)
            .param("s", sponsorId)
            .param("q", cleanSearch)
            .param("f", cleanFilter)
            .query(Integer.class)
            .single();

    var counts =
        db.sql(
                """
                SELECT count(*)::int AS all_members,
                       count(*) FILTER (WHERE c.status = 'confirmed')::int AS paid,
                       count(*) FILTER (WHERE c.status IS DISTINCT FROM 'confirmed'
                                          AND m.left_payroll_on IS NULL)::int
                         AS not_deducted,
                       count(*) FILTER (WHERE NOT m.has_payee_beneficiary)::int
                         AS no_beneficiary
                  FROM members m
                  LEFT JOIN LATERAL (
                    SELECT status FROM contributions
                     WHERE member_id = m.id ORDER BY period DESC LIMIT 1
                  ) c ON true
                 WHERE m.sponsor_id = :s
                """)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    new RosterCounts(
                        rs.getInt("all_members"),
                        rs.getInt("paid"),
                        rs.getInt("not_deducted"),
                        rs.getInt("no_beneficiary")))
            .single();

    return new Roster(members, counts, safePage, safeLimit, total);
  }

  @Override
  public MandateRegister mandateRegister(UUID sponsorId, String mda) {
    sponsorOr404(sponsorId);
    var lines =
        db.sql(
                """
                SELECT m.mandate_id, m.member_id, mem.service_no, mem.csp_id,
                       mem.full_name, m.tier_id, m.monthly_contribution_minor,
                       m.effective_from, m.mda
                  FROM mandates m JOIN members mem ON mem.id = m.member_id
                 WHERE mem.sponsor_id = :s AND m.status = 'active' AND mem.status = 'enrolled'
                   AND (CAST(:mda AS text) IS NULL OR m.mda = CAST(:mda AS text))
                 ORDER BY mem.service_no
                """)
            .param("s", sponsorId)
            .param("mda", mda == null || mda.isBlank() ? null : mda)
            .query(
                (rs, n) ->
                    new MandateRegisterLine(
                        rs.getObject("mandate_id", UUID.class),
                        rs.getObject("member_id", UUID.class),
                        rs.getString("service_no"),
                        rs.getString("csp_id"),
                        rs.getString("full_name"),
                        rs.getString("tier_id"),
                        rs.getLong("monthly_contribution_minor"),
                        rs.getObject("effective_from", LocalDate.class),
                        rs.getString("mda")))
            .list();
    return new MandateRegister(lines);
  }

  @Override
  public MemberService.MandateView memberMandate(UUID sponsorId, UUID memberId) {
    sponsorOr404(sponsorId);
    var belongs =
        db.sql("SELECT count(*)::int FROM members WHERE id = :m AND sponsor_id = :s")
            .param("m", memberId)
            .param("s", sponsorId)
            .query(Integer.class)
            .single();
    if (belongs == 0) {
      throw ApiException.notFound("No such member at this sponsor.");
    }
    return db.sql(
                """
                SELECT mandate_id, status::text AS status, tier_id,
                       monthly_contribution_minor, effective_from, mda
                  FROM mandates
                 WHERE member_id = :m
                 ORDER BY effective_from DESC
                 LIMIT 1
                """)
            .param("m", memberId)
            .query(
                (rs, n) ->
                    new MemberService.MandateView(
                        rs.getObject("mandate_id", UUID.class),
                        rs.getString("status"),
                        rs.getString("tier_id"),
                        rs.getLong("monthly_contribution_minor"),
                        rs.getObject("effective_from", LocalDate.class),
                        rs.getString("mda")))
            .optional()
            .orElseThrow(
                () ->
                    ApiException.notFound(
                        "No deduction mandate on this membership yet. "
                            + "A mandate is created at enrolment."));
  }

  private record DetailRow(
      UUID id,
      String cspId,
      String serviceNo,
      String name,
      String grade,
      String mda,
      String status,
      String tier,
      LocalDate memberSince) {}

  @Override
  public MemberDetail memberDetail(UUID sponsorId, UUID memberId) {
    sponsorOr404(sponsorId);
    var member =
        db.sql(
                """
                SELECT id, csp_id, service_no, full_name, grade, mda,
                       status::text AS status, tier, member_since
                  FROM members
                 WHERE id = :m AND sponsor_id = :s
                """)
            .param("m", memberId)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    new DetailRow(
                        rs.getObject("id", UUID.class),
                        rs.getString("csp_id"),
                        rs.getString("service_no"),
                        rs.getString("full_name"),
                        rs.getString("grade"),
                        rs.getString("mda"),
                        rs.getString("status"),
                        rs.getString("tier"),
                        rs.getObject("member_since", LocalDate.class)))
            .optional()
            .orElseThrow(() -> ApiException.notFound("No such member at this sponsor."));
    var consent =
        db.sql(
                """
                SELECT c.id, c.given_at, c.method::text AS method, md.tier_id
                  FROM consent_records c
                  LEFT JOIN mandates md ON md.authorisation_ref = c.id
                 WHERE c.member_id = :m
                 ORDER BY c.given_at DESC
                 LIMIT 1
                """)
            .param("m", memberId)
            .query(
                (rs, n) ->
                    new MemberConsent(
                        rs.getObject("id", UUID.class),
                        rs.getString("tier_id"),
                        Rows.instant(rs, "given_at"),
                        rs.getString("method")))
            .optional()
            .orElse(null);
    var mandate =
        db.sql(
                """
                SELECT mandate_id, status::text AS status, monthly_contribution_minor,
                       effective_from
                  FROM mandates
                 WHERE member_id = :m
                 ORDER BY effective_from DESC
                 LIMIT 1
                """)
            .param("m", memberId)
            .query(
                (rs, n) ->
                    new MemberMandate(
                        rs.getObject("mandate_id", UUID.class),
                        rs.getString("status"),
                        rs.getLong("monthly_contribution_minor"),
                        rs.getObject("effective_from", LocalDate.class)))
            .optional()
            .orElse(null);
    var contributions =
        db.sql(
                """
                SELECT period, amount_minor, source::text AS source, status::text AS status,
                       rail_ref, received_at, reverses_id
                  FROM contributions
                 WHERE member_id = :m
                 ORDER BY period DESC, created_at DESC
                 LIMIT 6
                """)
            .param("m", memberId)
            .query(
                (rs, n) ->
                    new MemberService.LedgerRow(
                        rs.getObject("period", LocalDate.class),
                        rs.getLong("amount_minor"),
                        rs.getString("source"),
                        rs.getString("status"),
                        rs.getString("rail_ref"),
                        Rows.instant(rs, "received_at"),
                        rs.getObject("reverses_id", UUID.class)))
            .list();
    return new MemberDetail(
        member.id(),
        member.cspId(),
        member.serviceNo(),
        member.name(),
        member.grade(),
        member.mda(),
        member.status(),
        member.tier(),
        member.memberSince(),
        consent,
        mandate,
        contributions);
  }

  @Override
  public List<CycleRow> cycles(UUID sponsorId) {
    sponsorOr404(sponsorId);
    return db.sql(
                """
                SELECT id, period, state::text AS state
                  FROM collection_cycles
                 WHERE sponsor_id = :s
                 ORDER BY period DESC
                """)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    new CycleRow(
                        rs.getObject("id", UUID.class),
                        rs.getObject("period", LocalDate.class),
                        rs.getString("state")))
            .list();
  }

  @Override
  public List<ConsoleUser> consoleUsers(UUID sponsorId) {
    return db.sql(
            """
            SELECT id, full_name, email, role::text AS role, last_seen_at, disabled_at
              FROM users
             WHERE sponsor_id = :s
                OR (sponsor_id IS NULL AND role::text IN ('sponsor_preparer', 'sponsor_approver', 'sponsor_viewer', 'sponsor_admin', 'csp_admin'))
             ORDER BY full_name
            """)
        .param("s", sponsorId)
        .query(
            (rs, n) -> {
              var role = ng.csp.api.identity.Role.fromWire(rs.getString("role"));
              return new ConsoleUser(
                  rs.getObject("id", UUID.class),
                  rs.getString("full_name"),
                  rs.getString("email"),
                  role.wire(),
                  role.label(),
                  role.permissions().stream().map(Enum::name).sorted().toList(),
                  Rows.instant(rs, "last_seen_at"),
                  rs.getObject("disabled_at") != null);
            })
        .list();
  }

  @Override
  public List<AuditEntry> auditTrail(UUID sponsorId) {
    return db.sql(
            """
            SELECT a.created_at, a.action, a.subject_type, a.subject_id,
                   a.actor_role::text AS actor_role, u.full_name AS actor_name,
                   a.detail->>'origin' AS origin
              FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
             WHERE a.sponsor_id = :s ORDER BY a.created_at DESC LIMIT 100
            """)
        .param("s", sponsorId)
        .query(
            (rs, n) ->
                new AuditEntry(
                    Rows.instant(rs, "created_at"),
                    rs.getString("action"),
                    rs.getString("subject_type"),
                    rs.getString("subject_id"),
                    rs.getString("actor_name"),
                    rs.getString("actor_role"),
                    rs.getString("origin")))
        .list();
  }

  private UUID sponsorOfException(UUID exceptionId) {
    return db.sql(
            """
            SELECT c.sponsor_id FROM reconciliation_exceptions e
              JOIN collection_cycles c ON c.id = e.cycle_id
             WHERE e.id = :id
            """)
        .param("id", exceptionId)
        .query(UUID.class)
        .optional()
        .orElseThrow(() -> ApiException.notFound("No such exception."));
  }

  private void audit(
      SessionUser session, UUID sponsorId, String action, String subjectType, String subjectId, Object detail) {
    db.sql(
            """
            INSERT INTO audit_log
              (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
            VALUES (:u, CAST(:r AS user_role), :s, :a, :st, :si, CAST(:d AS jsonb))
            """)
        .param("u", session.userId())
        .param("r", session.role().wire())
        .param("s", sponsorId)
        .param("a", action)
        .param("st", subjectType)
        .param("si", subjectId)
        .param("d", json.writeValueAsString(detail))
        .update();
  }
}
