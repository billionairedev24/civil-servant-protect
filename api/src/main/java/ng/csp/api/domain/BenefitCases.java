package ng.csp.api.domain;

import java.util.List;

/**
 * The documents a death-benefit case requires.
 *
 * <p>Server-side on purpose: the client must not hard-code the list, because it changes with the
 * scheme rules and a stale app would ask a grieving family for the wrong papers. There is one
 * benefit and therefore one list — no per-type lists, because §7 defines no other benefit.
 */
public final class BenefitCases {

  private BenefitCases() {}

  public static final List<String> REQUIRED_DOCS =
      List.of("death_certificate", "claimant_id", "member_id_card", "burial_permit");

  public static List<String> requiredDocs() {
    return REQUIRED_DOCS;
  }
}
