package ng.csp.api.domain;

/**
 * What a benefit case is for.
 *
 * <p>The design doc (§7) defines only the death benefit. Sam approved five
 * cover types on Dec 4, 2026 — death, accident, sickness, disability,
 * funeral advance — and the amounts and papers in the build brief are the
 * spec for the other four. The wire values are the contract every surface
 * builds to: {@code "death" | "accident" | "sickness" | "disability" |
 * "funeral_advance"}.
 *
 * <p>Death and funeral advance are about a member who has died; accident,
 * sickness and disability are about a living member. Screens that say
 * "late" about somebody must ask this enum first.
 */
public enum BenefitKind {
  DEATH("death"),
  ACCIDENT("accident"),
  SICKNESS("sickness"),
  DISABILITY("disability"),
  FUNERAL_ADVANCE("funeral_advance");

  private final String wire;

  BenefitKind(String wire) {
    this.wire = wire;
  }

  public String wire() {
    return wire;
  }

  /** Whether this kind is about a member who has died. */
  public boolean aboutDeceased() {
    return this == DEATH || this == FUNERAL_ADVANCE;
  }

  /**
   * Whether the amount is one flat figure rather than one per tier. Only the
   * funeral advance: ₦250,000, whatever the member's tier.
   */
  public boolean flatAmount() {
    return this == FUNERAL_ADVANCE;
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
