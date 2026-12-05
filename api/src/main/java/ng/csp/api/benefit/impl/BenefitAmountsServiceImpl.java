package ng.csp.api.benefit.impl;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import ng.csp.api.benefit.api.BenefitAmountsService;
import ng.csp.api.domain.BenefitKind;
import ng.csp.api.domain.Money;
import ng.csp.api.domain.Pricing;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.util.Rows;
import ng.csp.api.web.ApiException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Implementation of {@link BenefitAmountsService}. */
@Service
public class BenefitAmountsServiceImpl implements BenefitAmountsService {

  /** The per-tier kinds, in the order the amounts endpoint serves them. */
  private static final List<String> TIERED_KINDS =
      List.of("death", "accidental_death", "disability", "accident", "sickness");

  /** The flat kinds: one figure, not one per tier. */
  private static final List<String> FLAT_KINDS =
      List.of("funeral_advance", "education_support");

  /** The week cap when the stored configuration has none (proposal §9.4: 12 weeks). */
  private static final int DEFAULT_MAX_WEEKS = 12;

  /** A week cap is a scheme rule, not a lifetime: refuse anything absurd, not just anything over 12. */
  private static final int MAX_WEEKS_LIMIT = 52;

  /** No benefit in this scheme is priced above this. A typo with an extra zero is refused, not saved. */
  private static final long MAX_AMOUNT_NAIRA = 100_000_000L;

  private final JdbcClient db;
  private final ObjectMapper json;

  public BenefitAmountsServiceImpl(JdbcClient db, ObjectMapper json) {
    this.db = db;
    this.json = json;
  }

  @Override
  public Map<String, Object> current() {
    var rows = allRows();
    var out = new LinkedHashMap<String, Object>();
    for (var kind : TIERED_KINDS) {
      var tiers = new LinkedHashMap<String, Long>();
      for (var row : rows) {
        if (row.kind().equals(kind) && row.contributionNaira() != 0) {
          tiers.put(String.valueOf(row.contributionNaira()), row.amountMinor() / 100);
        }
      }
      out.put(kind, tiers);
    }
    // Temporary disability is a flat structured entry, not a single
    // figure: the weekly rate plus the most weeks a case can pay for.
    var temp = temporaryDisability();
    out.put(
        "temporary_disability",
        Map.of("weekly", temp.weeklyMinor() / 100, "max_weeks", temp.maxWeeks()));
    for (var kind : FLAT_KINDS) {
      var flat = rows.stream().filter(r -> r.kind().equals(kind)).findFirst();
      out.put(kind, flat.map(r -> r.amountMinor() / 100).orElse(0L));
    }
    return out;
  }

  @Override
  public long amountMinorFor(String kind, String tierCode) {
    var parsed = BenefitKind.fromWire(kind);
    if (parsed.flatAmount()) {
      // A flat kind ignores the tier: the row is the one with
      // contribution 0. For temporary disability this is the weekly
      // rate — the case total is weeks times this, capped by
      // temporaryDisability().
      return db.sql(
                  """
                  SELECT amount_minor FROM benefit_amounts
                   WHERE kind = :k AND contribution_naira = 0
                  """)
          .param("k", parsed.wire())
          .query(Long.class)
          .optional()
          .orElse(0L);
    }
    // The tier is priced by what the member pays a month, not by the tier
    // code — the amounts endpoint keys tiers the same way, so the figure an
    // officer approves and the figure a member is shown are the same row.
    var contributionNaira = Pricing.contributionFor(tierCode) / 100;
    return db.sql(
                """
                SELECT amount_minor FROM benefit_amounts
                 WHERE kind = :k AND contribution_naira = :c
                """)
        .param("k", parsed.wire())
        .param("c", contributionNaira)
        .query(Long.class)
        .optional()
        .orElse(0L);
  }

  @Override
  public TemporaryDisability temporaryDisability() {
    var row =
        db.sql(
                """
                SELECT amount_minor, meta FROM benefit_amounts
                 WHERE kind = 'temporary_disability' AND contribution_naira = 0
                """)
            .query(
                (rs, n) ->
                    new TemporaryDisability(
                        rs.getLong("amount_minor"), maxWeeksOf(rs.getString("meta"))))
            .optional()
            .orElse(null);
    return row == null ? new TemporaryDisability(0L, DEFAULT_MAX_WEEKS) : row;
  }

  /** The week cap stored on the row's metadata, or the proposal's 12 when it has none. */
  private int maxWeeksOf(String metaJson) {
    if (metaJson == null || metaJson.isBlank()) {
      return DEFAULT_MAX_WEEKS;
    }
    try {
      var node = json.readTree(metaJson);
      var weeks = node.path("max_weeks").asInt(DEFAULT_MAX_WEEKS);
      return weeks <= 0 ? DEFAULT_MAX_WEEKS : weeks;
    } catch (RuntimeException e) {
      return DEFAULT_MAX_WEEKS;
    }
  }

  @Override
  public List<HistoryEntry> history() {
    return db.sql(
            """
            SELECT h.kind, h.contribution_naira, h.previous_amount_minor, h.new_amount_minor,
                   u.full_name AS changed_by_name, h.changed_at, h.note
              FROM benefit_amount_history h LEFT JOIN users u ON u.id = h.changed_by
             ORDER BY h.changed_at DESC, h.id DESC
             LIMIT 100
            """)
        .query(
            (rs, n) ->
                new HistoryEntry(
                    rs.getString("kind"),
                    rs.getInt("contribution_naira") == 0 ? null : rs.getInt("contribution_naira"),
                    rs.getObject("previous_amount_minor") == null
                        ? null
                        : rs.getLong("previous_amount_minor") / 100,
                    rs.getLong("new_amount_minor") / 100,
                    rs.getString("changed_by_name"),
                    Rows.instant(rs, "changed_at"),
                    rs.getString("note")))
        .list();
  }

  @Override
  @Transactional
  @SuppressWarnings("unchecked")
  public void update(SessionUser admin, Map<String, ?> body) {
    if (body == null || body.isEmpty()) {
      throw ApiException.badRequest("Nothing to change — send at least one amount.");
    }
    // The body is the served shape, so it is parsed here rather than bound
    // to a record: a per-tier kind is a map, a flat kind is a bare number,
    // temporary disability is a {"weekly", "max_weeks"} map — and a record
    // with one field of each shape would need a Jackson annotation to spell
    // `funeral_advance`, which this codebase does not use anywhere.
    var amountsNaira = new LinkedHashMap<String, Map<String, Long>>();
    var flatNaira = new LinkedHashMap<String, Long>();
    Long tempWeeklyNaira = null;
    Integer tempMaxWeeks = null;
    String note = null;
    for (var entry : body.entrySet()) {
      switch (entry.getKey()) {
        case "note" -> note = entry.getValue() == null ? null : String.valueOf(entry.getValue());
        case "funeral_advance", "education_support" -> flatNaira.put(
            entry.getKey(), readAmount(entry.getValue()));
        case "temporary_disability" -> {
          if (!(entry.getValue() instanceof Map<?, ?> pair)) {
            throw ApiException.badRequest(
                "temporary_disability is {\"weekly\": naira, \"max_weeks\": weeks}.");
          }
          if (!pair.containsKey("weekly") || !pair.containsKey("max_weeks")) {
            throw ApiException.badRequest(
                "temporary_disability needs both a weekly rate and a maximum number of weeks.");
          }
          tempWeeklyNaira = readAmount(pair.get("weekly"));
          tempMaxWeeks = readWeeks(pair.get("max_weeks"));
        }
        case "death", "accidental_death", "disability", "accident", "sickness" -> {
          if (!(entry.getValue() instanceof Map<?, ?> tiers)) {
            throw ApiException.badRequest(
                "%s is a map of monthly contributions to amounts.".formatted(entry.getKey()));
          }
          var parsed = new LinkedHashMap<String, Long>();
          for (var tier : tiers.entrySet()) {
            parsed.put(String.valueOf(tier.getKey()), readAmount(tier.getValue()));
          }
          amountsNaira.put(entry.getKey(), parsed);
        }
        default -> throw ApiException.badRequest("Unknown benefit kind: " + entry.getKey());
      }
    }
    if (amountsNaira.isEmpty() && flatNaira.isEmpty() && tempWeeklyNaira == null) {
      throw ApiException.badRequest("Nothing to change — send at least one amount.");
    }

    var activeContributions = activeContributions();
    var changes = new ArrayList<String>();

    for (var entry : amountsNaira.entrySet()) {
      var kind = entry.getKey();
      var tiers = entry.getValue();
      var sentContributions = new ArrayList<Integer>();
      for (var tierKey : tiers.keySet()) {
        try {
          sentContributions.add(Integer.parseInt(tierKey));
        } catch (NumberFormatException e) {
          throw ApiException.badRequest(
              "A tier is named by its monthly contribution in naira, not %s.".formatted(tierKey));
        }
      }
      sentContributions.sort(Integer::compareTo);
      var expected = new ArrayList<>(activeContributions);
      expected.sort(Integer::compareTo);
      if (!sentContributions.equals(expected)) {
        throw ApiException.badRequest(
            "Send every tier for %s — %s — so no tier is left priced against a different change."
                .formatted(kind, activeContributions));
      }
      for (var tier : tiers.entrySet()) {
        var contribution = Integer.parseInt(tier.getKey());
        var naira = tier.getValue();
        checkAmount(naira);
        var previous = currentMinor(kind, contribution);
        if (previous != null && previous.longValue() == Money.naira(naira)) {
          continue;
        }
        applyChange(admin, kind, contribution, previous, Money.naira(naira), note);
        changes.add(
            "%s ₦%s: %s → ₦%,d"
                .formatted(kind, tier.getKey(),
                    previous == null ? "unset" : "₦%,d".formatted(previous / 100), naira));
      }
    }

    for (var flat : flatNaira.entrySet()) {
      applyFlatChange(admin, flat.getKey(), flat.getValue(), note, changes);
    }

    if (tempWeeklyNaira != null) {
      checkAmount(tempWeeklyNaira);
      var previous = currentMinor("temporary_disability", 0);
      if (previous == null || previous.longValue() != Money.naira(tempWeeklyNaira)) {
        applyChange(admin, "temporary_disability", 0, previous, Money.naira(tempWeeklyNaira), note);
        changes.add(
            "temporary_disability weekly: %s → ₦%,d"
                .formatted(
                    previous == null ? "unset" : "₦%,d".formatted(previous / 100),
                    tempWeeklyNaira));
      }
      // The week cap lives in the row's metadata, not in the amount: a
      // cap change is recorded in the audit row below, not the amount
      // history, which tracks amounts.
      var currentMax = temporaryDisability().maxWeeks();
      if (tempMaxWeeks != null && tempMaxWeeks.intValue() != currentMax) {
        storeMaxWeeks(tempMaxWeeks);
        changes.add("temporary_disability max_weeks: %d → %d".formatted(currentMax, tempMaxWeeks));
      }
    }

    if (changes.isEmpty()) {
      return;
    }

    // The audit trail's row for a scheme-level change: no sponsor, because
    // the change belongs to the scheme, not to one MDA — the same shape as
    // the demo-reset row. The per-value history above is what the admin
    // console shows; this row is what an auditor searches for.
    db.sql(
            """
            INSERT INTO audit_log
              (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
            VALUES (:u, CAST(:r AS user_role), NULL, 'benefit_amounts.updated',
                    'benefit_amounts', 'amounts', CAST(:d AS jsonb))
            """)
        .param("u", admin.userId())
        .param("r", admin.role().wire())
        .param("d", json.writeValueAsString(Map.of("changes", changes, "note", note == null ? "" : note)))
        .update();
  }

  /** A whole number of naira, from a JSON number. A fraction or a string is refused, not rounded. */
  private static Long readAmount(Object value) {
    if (value instanceof Number number) {
      var asLong = number.longValue();
      if (number.doubleValue() != asLong) {
        throw ApiException.badRequest("A benefit amount is a whole number of naira.");
      }
      return asLong;
    }
    throw ApiException.badRequest("A benefit amount is a whole number of naira.");
  }

  /** A whole number of weeks, from a JSON number. A fraction or a string is refused, not rounded. */
  private static Integer readWeeks(Object value) {
    if (value instanceof Number number) {
      var asInt = number.intValue();
      if (number.doubleValue() != asInt) {
        throw ApiException.badRequest("The maximum weeks is a whole number of weeks.");
      }
      if (asInt < 1 || asInt > MAX_WEEKS_LIMIT) {
        throw ApiException.badRequest(
            "The maximum weeks is between 1 and %d.".formatted(MAX_WEEKS_LIMIT));
      }
      return asInt;
    }
    throw ApiException.badRequest("The maximum weeks is a whole number of weeks.");
  }

  /** The monthly contributions the live tiers price, in naira. */
  private List<Integer> activeContributions() {
    return db.sql(
            """
            SELECT DISTINCT monthly_contribution_minor / 100
              FROM tiers WHERE status = 'active' ORDER BY 1
            """)
        .query(Integer.class)
        .list();
  }

  private Long currentMinor(String kind, int contributionNaira) {
    return db.sql(
                """
                SELECT amount_minor FROM benefit_amounts
                 WHERE kind = :k AND contribution_naira = :c
                """)
        .param("k", kind)
        .param("c", contributionNaira)
        .query(Long.class)
        .optional()
        .orElse(null);
  }

  /** One flat figure, changed the same way a tiered value is: history row + audit row. */
  private void applyFlatChange(
      SessionUser admin, String kind, long naira, String note, List<String> changes) {
    checkAmount(naira);
    var previous = currentMinor(kind, 0);
    if (previous != null && previous.longValue() == Money.naira(naira)) {
      return;
    }
    applyChange(admin, kind, 0, previous, Money.naira(naira), note);
    changes.add(
        "%s flat: %s → ₦%,d"
            .formatted(kind, previous == null ? "unset" : "₦%,d".formatted(previous / 100), naira));
  }

  /** Persist the temporary-disability week cap on the flat row's metadata. */
  private void storeMaxWeeks(int maxWeeks) {
    db.sql(
            """
            UPDATE benefit_amounts SET meta = CAST(:m AS jsonb), updated_at = now()
             WHERE kind = 'temporary_disability' AND contribution_naira = 0
            """)
        .param("m", json.writeValueAsString(Map.of("max_weeks", maxWeeks)))
        .update();
  }

  private void applyChange(
      SessionUser admin, String kind, int contributionNaira,
      Long previousMinor, long newMinor, String note) {
    db.sql(
            """
            INSERT INTO benefit_amounts (kind, contribution_naira, amount_minor, updated_at)
            VALUES (:k, :c, :a, now())
            ON CONFLICT (kind, contribution_naira)
              DO UPDATE SET amount_minor = EXCLUDED.amount_minor, updated_at = now()
            """)
        .param("k", kind)
        .param("c", contributionNaira)
        .param("a", newMinor)
        .update();

    db.sql(
            """
            INSERT INTO benefit_amount_history
              (kind, contribution_naira, previous_amount_minor, new_amount_minor, changed_by, note)
            VALUES (:k, :c, :p, :n, :u, :note)
            """)
        .param("k", kind)
        .param("c", contributionNaira)
        .param("p", previousMinor)
        .param("n", newMinor)
        .param("u", admin.userId())
        .param("note", note)
        .update();
  }

  private static void checkAmount(Long naira) {
    if (naira == null || naira <= 0 || naira > MAX_AMOUNT_NAIRA) {
      throw ApiException.badRequest(
          "A benefit amount is a whole number of naira, more than ₦0 and no more than ₦%,d."
              .formatted(MAX_AMOUNT_NAIRA));
    }
  }

  private record AmountRow(String kind, int contributionNaira, long amountMinor, String meta) {}

  private List<AmountRow> allRows() {
    return db.sql(
            "SELECT kind, contribution_naira, amount_minor, meta FROM benefit_amounts ORDER BY kind, contribution_naira")
        .query(
            (rs, n) ->
                new AmountRow(
                    rs.getString("kind"),
                    rs.getInt("contribution_naira"),
                    rs.getLong("amount_minor"),
                    rs.getString("meta")))
        .list();
  }
}
