package ng.csp.api.domain;

/**
 * What a benefit case is for.
 *
 * <p>The design doc (§7) defines only the death benefit. Sam approved five
 * cover types on Dec 4, 2026 — death, accident, sickness, disability,
 * funeral advance — and the amounts and papers in the build brief are the
 * spec for the other four. The Dec 4 alignment to the proposal added
 * three more: accidental death (§9.2: the life benefit plus an additional
 * accidental-death benefit), temporary disability (§9.4: a weekly rate
 * while incapacitated) and education support (§9.7: a flat payment after
 * an eligible death). The wire values are the contract every surface
 * builds to: {@code "death" | "accidental_death" | "accident" |
 * "sickness" | "disability" | "temporary_disability" |
 * "funeral_advance" | "education_support"}.
 *
 * <p>Death, accidental death, funeral advance and education support are
 * about a member who has died; accident, sickness, disability and
 * temporary disability are about a living member. Screens that say
 * "late" about somebody must ask this enum first.
 */
public enum BenefitKind {
  DEATH("death"),
  ACCIDENTAL_DEATH("accidental_death"),
  ACCIDENT("accident"),
  SICKNESS("sickness"),
  DISABILITY("disability"),
  TEMPORARY_DISABILITY("temporary_disability"),
  FUNERAL_ADVANCE("funeral_advance"),
  EDUCATION_SUPPORT("education_support");

  private final String wire;

  BenefitKind(String wire) {
    this.wire = wire;
  }

  public String wire() {
    return wire;
  }

  /** Whether this kind is about a member who has died. */
  public boolean aboutDeceased() {
    return this == DEATH
        || this == ACCIDENTAL_DEATH
        || this == FUNERAL_ADVANCE
        || this == EDUCATION_SUPPORT;
  }

  /**
   * Whether the amount is one flat figure rather than one per tier. The
   * funeral advance and education support are single figures, whatever
   * the member's tier; temporary disability is a flat structured entry
   * (a weekly rate plus a week cap), also not priced per tier.
   */
  public boolean flatAmount() {
    return this == FUNERAL_ADVANCE
        || this == EDUCATION_SUPPORT
        || this == TEMPORARY_DISABILITY;
  }

  /**
   * The kind on the wire, or death when nothing was sent.
   *
   * <p>A case created before kinds existed, and a client that has not caught
   * up, both send nothing — and both mean the death benefit, which is what
   * every case was until now. An unknown value is refused rather than
   * guessed at: a typo is not a kind.
   */
  public static BenefitKind fromWire(String wire) {
    if (wire == null || wire.isBlank()) {
      return DEATH;
    }
    for (var kind : values()) {
      if (kind.wire.equals(wire)) {
        return kind;
      }
    }
    throw new IllegalArgumentException("Unknown benefit kind: " + wire);
  }
}
