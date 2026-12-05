package ng.csp.api.benefit.api;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import ng.csp.api.identity.SessionUser;

/**
 * The benefit amounts the scheme pays (§8.8: scheme-rule configuration).
 *
 * <p>The served configuration, not a constant: the amounts live in the
 * {@code benefit_amounts} table, seeded with the approved draft defaults,
 * and the scheme admin edits them in the admin console. The backend serves
 * the current amounts, so an edited amount reaches members and officers on
 * next load, with no redeploy and no code change. The rules engine reads
 * from here too — {@link #amountMinorFor} is what the decision path calls —
 * so the figure an officer approves and the figure a member is shown are
 * the same row, never two copies of it.
 *
 * <p>Money is minor (kobo) inside this service, as everywhere else in the
 * backend. The wire shape is whole naira, keyed by the monthly contribution
 * in naira — see {@link #current()} — because that is the contract the
 * member and console flows build to.
 *
 * <p>Implemented by {@code BenefitAmountsServiceImpl}; callers inject this
 * interface. The nested records are the shapes callers read, so they live
 * here, on the contract, rather than on the implementation.
 */
public interface BenefitAmountsService {

  /**
   * The current amounts, in the exact shape {@code GET /v1/benefit-amounts}
   * serves:
   *
   * <pre>{@code
   * {"death": {"1500": 3000000, "2500": 5000000, "4000": 10000000, "6000": 15000000},
   *  "accidental_death": {"1500": 3000000, ...},
   *  "disability": {"1500": 3000000, ...},
   *  "accident": {"1500": 150000, "2500": 250000, "4000": 500000, "6000": 1000000},
   *  "sickness": {"1500": 250000, ...},
   *  "temporary_disability": {"weekly": 50000, "max_weeks": 12},
   *  "funeral_advance": 250000,
   *  "education_support": 250000}
   * }</pre>
   *
   * <p>Per-tier kinds are keyed by the monthly contribution in naira; the
   * funeral advance and education support are one flat figure each, not
   * one per tier; temporary disability is a flat structured entry — the
   * weekly rate in naira and the maximum weeks payable.
   */
  public Map<String, Object> current();

  /**
   * What this kind pays for this member's tier, in minor.
   *
   * <p>0 when the configuration holds no row for the kind and tier — a
   * missing row is a scheme that has not priced this benefit, and the caller
   * refuses rather than paying a guess. The funeral advance and education
   * support ignore the tier: they are the flat figure whatever the member
   * pays a month. Temporary disability returns the weekly rate, not a
   * case total — the payable is weeks times that rate, capped by
   * {@link #temporaryDisability()}.
   */
  public long amountMinorFor(String kind, String tierCode);

  /**
   * The temporary-disability rate: what one week of incapacity pays, and
   * the most weeks a case can pay for.
   *
   * <p>Read from the same configuration as everything else — the weekly
   * rate is the flat {@code temporary_disability} row, the week cap its
   * stored metadata — so an admin edit reaches the decision path on next
   * load, with no redeploy. A missing row is 0 and 12: no rate priced,
   * and the proposal's twelve-week cap.
   */
  public record TemporaryDisability(long weeklyMinor, int maxWeeks) {}

  public TemporaryDisability temporaryDisability();

  /** One changed value, for the change history the admin console shows. */
  public record HistoryEntry(
      String kind,
      /** The monthly contribution in naira, or null for the flat funeral advance. */
      Integer contributionNaira,
      Long previousAmountNaira,
      long newAmountNaira,
      String changedBy,
      Instant changedAt,
      String note) {}

  /** The change history, newest first. */
  public List<HistoryEntry> history();

  /**
   * Replace the amounts an admin sent.
   *
   * <p>The body is the same shape {@link #current()} serves, plus an
   * optional {@code note}: per-tier kinds map monthly contributions in
   * naira to whole-naira amounts, {@code funeral_advance} and
   * {@code education_support} are flat figures, and
   * {@code temporary_disability} is {@code {"weekly": naira,
   * "max_weeks": weeks}}. Only the kinds present change, and a kind that
   * is present replaces all of its tiers at once — a half-updated kind is
   * a tier priced against a different month than its neighbours. Every
   * value that actually changes writes a history row and an audit-log row;
   * a value sent back unchanged writes neither, so re-saving the same
   * figures does not manufacture history. A week-cap change alone is
   * recorded in the audit-log row rather than the amount history, which
   * tracks amounts.
   *
   * @param body the amounts to set, in the served shape, with an optional
   *     {@code note} saying why they are changing
   */
  public void update(SessionUser admin, Map<String, ?> body);
}
