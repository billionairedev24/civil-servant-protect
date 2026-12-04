package ng.csp.api.sponsor.impl;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.sponsor.api.ReportService;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/** The {@link ReportService} implementation: finance-officer CSV exports, from the same rows the screens count. */
@Service
public class ReportServiceImpl implements ReportService {

  private final JdbcClient db;

  public ReportServiceImpl(JdbcClient db) {
    this.db = db;
  }

  @Override
  public Report of(UUID sponsorId, String wire, LocalDate period, LocalDate from, LocalDate to) {
    var kind = Kind.of(wire);
    var anchor = period == null ? LocalDate.now().withDayOfMonth(1) : period.withDayOfMonth(1);
    var start = (from == null ? anchor : from.withDayOfMonth(1));
    var end = (to == null ? (from == null ? anchor : start) : to.withDayOfMonth(1));
    if (end.isBefore(start)) {
      var tmp = start;
      start = end;
      end = tmp;
    }
    return switch (kind) {
      case SCHEDULE -> new Report(rangeName("deduction-schedule", start, end), schedule(sponsorId, start, end));
      case REMITTANCES -> new Report(rangeName("remittances", start, end), remittances(sponsorId, start, end));
      case MOVEMENT -> new Report(rangeName("membership-movement", start, end), movement(sponsorId, start, end));
      case BENEFIT_CASES -> new Report(rangeName("benefit-cases-summary", start, end), benefitCases(sponsorId, start, end));
      case LAPSE_RISK -> new Report(rangeName("lapse-risk", start, end), lapseRisk(sponsorId));
    };
  }

  private static String rangeName(String stem, LocalDate start, LocalDate end) {
    if (start.equals(end)) {
      return "%s-%s.csv".formatted(stem, start.toString().substring(0, 7));
    }
    return "%s-%s-to-%s.csv".formatted(stem, start.toString().substring(0, 7), end.toString().substring(0, 7));
  }

  /** What was asked of payroll, member by member, across the selected range. */
  private String schedule(UUID sponsorId, LocalDate start, LocalDate end) {
    var rows =
        db.sql(
                """
                SELECT c.period, m.csp_id, m.service_no, m.full_name, m.grade, m.tier,
                       c.amount_minor, c.status::text AS status
                  FROM contributions c
                  JOIN members m ON m.id = c.member_id
                 WHERE m.sponsor_id = :s
                   AND c.period >= :from AND c.period <= :to
                 ORDER BY c.period DESC, m.csp_id
                """)
            .param("from", start)
            .param("to", end)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    List.of(
                        rs.getObject("period", LocalDate.class).toString().substring(0, 7),
                        rs.getString("csp_id"),
                        or(rs.getString("service_no")),
                        rs.getString("full_name"),
                        or(rs.getString("grade")),
                        rs.getString("tier"),
                        naira(rs.getLong("amount_minor")),
                        rs.getString("status")))
            .list();

    return csv(List.of("period", "csp_id", "service_no", "name", "grade", "tier", "amount", "status"), rows);
  }

  /** The one auditors ask for: what was scheduled, what arrived, and the difference. */
  private String remittances(UUID sponsorId, LocalDate start, LocalDate end) {
    var rows =
        db.sql(
                """
                SELECT c.period, c.rail_ref, c.state::text AS state, c.scheduled_count,
                       c.scheduled_minor,
                       COALESCE((SELECT SUM(k.amount_minor) FROM contributions k
                                  WHERE k.cycle_id = c.id AND k.status = 'confirmed'), 0) AS received,
                       COALESCE((SELECT count(*) FROM contributions k
                                  WHERE k.cycle_id = c.id AND k.status = 'confirmed'), 0) AS credited,
                       COALESCE((SELECT count(*) FROM reconciliation_exceptions e
                                  WHERE e.cycle_id = c.id AND e.resolved_at IS NULL), 0) AS open_rows
                  FROM collection_cycles c
                 WHERE c.sponsor_id = :s
                   AND c.period >= :from AND c.period <= :to
                 ORDER BY c.period DESC
                """)
            .param("s", sponsorId)
            .param("from", start)
            .param("to", end)
            .query(
                (rs, n) -> {
                  var scheduled = rs.getLong("scheduled_minor");
                  var received = rs.getLong("received");
                  return List.of(
                      rs.getObject("period", LocalDate.class).toString(),
                      or(rs.getString("rail_ref")),
                      rs.getString("state"),
                      String.valueOf(rs.getInt("scheduled_count")),
                      naira(scheduled),
                      String.valueOf(rs.getInt("credited")),
                      naira(received),
                      naira(received - scheduled),
                      String.valueOf(rs.getInt("open_rows")));
                })
            .list();

    return csv(
        List.of("period", "rail_ref", "state", "scheduled_count", "scheduled", "credited",
            "received", "variance", "open_exceptions"),
        rows);
  }

  /**
   * Starters and leavers, with the dates that decide what is owed across the range.
   */
  private String movement(UUID sponsorId, LocalDate start, LocalDate end) {
    var rows =
        db.sql(
                """
                SELECT csp_id, service_no, full_name, tier,
                       'joined' AS movement, member_since AS on_date, NULL::text AS reason
                  FROM members
                 WHERE sponsor_id = :s
                   AND member_since >= :from AND member_since < :to
                UNION ALL
                SELECT csp_id, service_no, full_name, tier,
                       'left' AS movement, left_payroll_on AS on_date, leave_reason::text
                  FROM members
                 WHERE sponsor_id = :s
                   AND left_payroll_on >= :from AND left_payroll_on < :to
                 ORDER BY on_date, csp_id
                """)
            .param("s", sponsorId)
            .param("from", start)
            .param("to", end.plusMonths(1))
            .query(
                (rs, n) ->
                    List.of(
                        or(rs.getString("csp_id")),
                        or(rs.getString("service_no")),
                        rs.getString("full_name"),
                        rs.getString("tier"),
                        rs.getString("movement"),
                        String.valueOf(rs.getObject("on_date", LocalDate.class)),
                        or(rs.getString("reason"))))
            .list();

    return csv(
        List.of("csp_id", "service_no", "name", "tier", "movement", "date", "reason"), rows);
  }

  /** Counts and outcomes across the selected range. No amount, no cause, no document. */
  private String benefitCases(UUID sponsorId, LocalDate start, LocalDate end) {
    var rows =
        db.sql(
                """
                SELECT state, count(*)::int AS n,
                       count(*) FILTER (WHERE awaiting_sponsor)::int AS awaiting
                  FROM sponsor_benefit_case_view
                 WHERE sponsor_id = :s
                   AND created_at >= :from AND created_at < :to
                 GROUP BY state
                 ORDER BY state
                """)
            .param("s", sponsorId)
            .param("from", start.atStartOfDay(java.time.ZoneOffset.UTC).toInstant())
            .param("to", end.plusMonths(1).atStartOfDay(java.time.ZoneOffset.UTC).toInstant())
            .query(
                (rs, n) ->
                    List.of(
                        rs.getString("state"),
                        String.valueOf(rs.getInt("n")),
                        String.valueOf(rs.getInt("awaiting"))))
            .list();

    // "newly_reported" counts cases in the state that are newly reported
    // (awaiting_sponsor in the projection). Nothing is asked of the employer:
    // the Benefit Fund verifies the case from its own records (design §7).
    return csv(List.of("state", "cases", "newly_reported"), rows);
  }

  /** Who loses cover next, soonest first. */
  private String lapseRisk(UUID sponsorId) {
    var rows =
        db.sql(
                """
                SELECT m.csp_id, m.full_name, m.msisdn, m.leave_reason::text AS reason,
                       m.left_payroll_on, m.grace_until,
                       (m.grace_until - CURRENT_DATE) AS days_left
                  FROM members m
                 WHERE m.sponsor_id = :s
                   AND m.grace_until IS NOT NULL
                   AND m.grace_until >= CURRENT_DATE
                   AND NOT EXISTS (
                     SELECT 1 FROM contributions c
                      WHERE c.member_id = m.id
                        AND c.period = date_trunc('month', CURRENT_DATE)::date
                        AND c.status = 'confirmed')
                 ORDER BY m.grace_until
                """)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    List.of(
                        or(rs.getString("csp_id")),
                        rs.getString("full_name"),
                        or(rs.getString("msisdn")),
                        or(rs.getString("reason")),
                        String.valueOf(rs.getObject("left_payroll_on", LocalDate.class)),
                        String.valueOf(rs.getObject("grace_until", LocalDate.class)),
                        String.valueOf(rs.getInt("days_left"))))
            .list();

    return csv(
        List.of("csp_id", "name", "phone", "left_because", "left_on", "covered_until", "days_left"),
        rows);
  }

  private static String or(String value) {
    return value == null ? "" : value;
  }

  private static String naira(long minor) {
    return "%d.%02d".formatted(minor / 100, Math.abs(minor % 100));
  }

  private static String csv(List<String> header, List<List<String>> rows) {
    var out = new StringBuilder();
    out.append(line(header));
    for (var row : rows) {
      out.append(line(row));
    }
    return out.toString();
  }

  private static String line(List<String> cells) {
    var out = new StringBuilder();
    for (int i = 0; i < cells.size(); i++) {
      if (i > 0) out.append(',');
      var cell = cells.get(i) == null ? "" : cells.get(i);
      out.append('"').append(cell.replace("\"", "\"\"")).append('"');
    }
    return out.append('\n').toString();
  }
}
