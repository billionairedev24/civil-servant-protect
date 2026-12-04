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
      List.of("death", "disability", "accident", "sickness");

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
    var flat = rows.stream().filter(r -> r.kind().equals("funeral_advance")).findFirst();
    out.put("funeral_advance", flat.map(r -> r.amountMinor() / 100).orElse(0L));
    return out;
  }

  @Override
  public long amountMinorFor(String kind, String tierCode) {
    var parsed = BenefitKind.fromWire(kind);
    if (parsed.flatAmount()) {
      return db.sql("SELECT amount_minor FROM benefit_amounts WHERE kind = 'funeral_advance' AND contribution_naira = 0")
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
    // to a record: a per-tier kind is a map, the funeral advance is a bare
    // number, and a record with one field of each shape would need a
    // Jackson annotation to spell `funeral_advance` — which this codebase
    // does not use anywhere.
    var amountsNaira = new LinkedHashMap<String, Map<String, Long>>();
    Long funeralAdvanceNaira = null;
    String note = null;
    for (var entry : body.entrySet()) {
      switch (entry.getKey()) {
        case "note" -> note = entry.getValue() == null ? null : String.valueOf(entry.getValue());
        case "funeral_advance" -> funeralAdvanceNaira = readAmount(entry.getValue());
        case "death", "disability", "accident", "sickness" -> {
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
    if (amountsNaira.isEmpty() && funeralAdvanceNaira == null) {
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

    if (funeralAdvanceNaira != null) {
      checkAmount(funeralAdvanceNaira);
      var previous = currentMinor("funeral_advance", 0);
      if (previous == null || previous.longValue() != Money.naira(funeralAdvanceNaira)) {
        applyChange(admin, "funeral_advance", 0, previous, Money.naira(funeralAdvanceNaira), note);
        changes.add(
            "funeral_advance flat: %s → ₦%,d"
                .formatted(
                    previous == null ? "unset" : "₦%,d".formatted(previous / 100),
                    funeralAdvanceNaira));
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

  private record AmountRow(String kind, int contributionNaira, long amountMinor) {}

  private List<AmountRow> allRows() {
    return db.sql("SELECT kind, contribution_naira, amount_minor FROM benefit_amounts ORDER BY kind, contribution_naira")
        .query(
            (rs, n) ->
                new AmountRow(
                    rs.getString("kind"), rs.getInt("contribution_naira"), rs.getLong("amount_minor")))
        .list();
  }
}
