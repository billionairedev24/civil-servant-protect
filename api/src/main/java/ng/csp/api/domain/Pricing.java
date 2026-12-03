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
 * <p>There is one benefit per tier: the family benefit paid to the nominated beneficiary when a
 * member dies (§5, §7). The schedule carries no accident, disability, weekly-income, hospital,
 * or funeral-advance rows — the design defines no such benefits, and the funeral advance was
 * never a split payment: the family benefit is one amount, paid once.
 */
public final class Pricing {

  private Pricing() {}

  /** A benefit row. Keyed, not positional, so a locale can reorder them. */
  public record Benefit(String key, Long valueMinor, String text) {
    static Benefit of(String key, long naira) {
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
                  List.of(Benefit.of("family_benefit", 2_000_000))),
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
                  List.of(Benefit.of("family_benefit", 20_000_000)))));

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

  /** The family benefit this tier pays when a member dies (§7 step 3). */
  public static long benefitAmountFor(String tierCode) {
    return SCHEDULE.tiers().stream()
        .filter(t -> t.code().equals(tierCode))
        .findFirst()
        .flatMap(t -> t.benefits().stream().filter(b -> b.key().equals("family_benefit")).findFirst())
        .map(Benefit::valueMinor)
        .orElse(0L);
  }
}
