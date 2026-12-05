package ng.csp.api.domain;

/**
 * How a disability case is assessed, under the proposal's scale (§9.3).
 *
 * <p>The payable is the tier's disability sum times the percentage:
 * permanent total disability, loss of two limbs, and loss of sight in
 * both eyes pay 100%; loss of one limb and loss of sight in one eye pay
 * 50%. {@code other} pays 100% — it is a placeholder pending the approved
 * schedule for disabilities the scale does not name, not an assessor's
 * own percentage.
 *
 * <p>The wire values are the contract the member flow sends in the case
 * answers ({@code disability_subtype}) and the case responses echo back.
 */
public enum DisabilitySubtype {
  PERMANENT_TOTAL("permanent_total", 100),
  TWO_LIMBS("two_limbs", 100),
  ONE_LIMB("one_limb", 50),
  SIGHT_BOTH_EYES("sight_both_eyes", 100),
  SIGHT_ONE_EYE("sight_one_eye", 50),
  OTHER("other", 100);

  private final String wire;
  private final int percentage;

  DisabilitySubtype(String wire, int percentage) {
    this.wire = wire;
    this.percentage = percentage;
  }

  public String wire() {
    return wire;
  }

  /** The percentage of the tier's disability sum this sub-type pays. */
  public int percentage() {
    return percentage;
  }

  /**
   * The sub-type on the wire, or permanent total when nothing was sent.
   *
   * <p>A disability case opened before sub-types existed, and a client
   * that has not caught up, both send nothing — and both mean the
   * permanent-total assessment the build paid until now. An unknown value
   * is refused rather than guessed at: a typo is not a sub-type.
   */
  public static DisabilitySubtype fromWire(String wire) {
    if (wire == null || wire.isBlank()) {
      return PERMANENT_TOTAL;
    }
    for (var subtype : values()) {
      if (subtype.wire.equals(wire)) {
        return subtype;
      }
    }
    throw new IllegalArgumentException("Unknown disability sub-type: " + wire);
  }
}
