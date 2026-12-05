package ng.csp.api.domain;

import java.time.LocalDate;
import java.util.List;

/**
 * The contribution and benefit schedule.
 *
 * <p>Every figure here is illustrative and carries no actuarial or legal sign-off — see README,
 * "Known gaps". It lives in one class so that replacing it with the fund's modelled figures is
 * one file and a migration rather than a hunt through handlers.
 *
 * <p>The tiers and contributions live here. The benefit amounts do not any
 * more: they are the served configuration ({@code benefit_amounts}, read
 * through {@code BenefitAmountsService}), seeded with these same figures
 * and editable by the scheme admin. {@link #benefitAmountFor} is gone with
 * them — a caller that needs what a tier pays reads the configuration, so
 * the figure an officer approves and the figure a member is shown are the
 * same row, never two copies of it.
 */
public final class Pricing {

  private Pricing() {}

  /** A benefit row. Keyed, not positional, so a locale can reorder them. */
  public record Benefit(String key, Long valueMinor, String text) {
    public static Benefit of(String key, long naira) {
      return new Benefit(key, Money.naira(naira), null);
    }

    static Benefit notIncluded(String key) {
      return new Benefit(key, null, "not_included");
    }
  }

  public record Tier(String code, String name, long contributionMinor, List<Benefit> benefits) {}

  public record Schedule(String wordingVersion, LocalDate effectiveFrom, List<Tier> tiers) {}

  public static final Schedule SCHEDULE =
      new Schedule(
          "2026.1",
          LocalDate.of(2026, 1, 1),
          List.of(
              new Tier(
                  "basic",
                  "Basic",
                  Money.naira(1_500),
                  List.of(Benefit.of("family_benefit", 3_000_000))),
              new Tier(
                  "standard",
                  "Standard",
                  Money.naira(2_500),
                  List.of(Benefit.of("family_benefit", 5_000_000))),
              new Tier(
                  "enhanced",
                  "Enhanced",
                  Money.naira(4_000),
                  List.of(Benefit.of("family_benefit", 10_000_000))),
              new Tier(
                  "executive",
                  "Executive",
                  Money.naira(6_000),
                  List.of(Benefit.of("family_benefit", 15_000_000)))));

  /**
   * What this tier costs a member each month — the contribution, deducted from pay.
   *
   * <p>Here rather than on the client for the same reason as every other figure: a contribution a
   * screen works out is a contribution an out-of-date app gets wrong.
   */
  public static long contributionFor(String tierCode) {
    return SCHEDULE.tiers().stream()
        .filter(t -> t.code().equals(tierCode))
        .findFirst()
        .map(Tier::contributionMinor)
        .orElse(0L);
  }
}
