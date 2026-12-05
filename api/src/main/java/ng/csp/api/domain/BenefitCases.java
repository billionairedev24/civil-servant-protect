package ng.csp.api.domain;

import java.util.List;
import java.util.Map;

/**
 * The documents a benefit case requires, per kind.
 *
 * <p>Server-side on purpose: the client must not hard-code the list, because
 * it changes with the scheme rules and a stale app would ask a grieving
 * family for the wrong papers. The design doc (§7) defines only the death
 * benefit and its four papers; the papers for the other four kinds are the
 * approved Dec 4, 2026 brief, which is the spec for them.
 *
 * <p>Two document keys are shared by every kind: {@code claimant_id} (the
 * identity of the person asking) and {@code member_id_card} (the member's
 * CSP-ID). The rest are the papers that prove this kind of event.
 *
 * <p>The police report is the one conditional paper: an accident case needs
 * one only when it was a road accident, and so does an accidental-death
 * case — which otherwise asks for the same four papers as a death case.
 * The wizard sends {@code road_accident: true} in the case answers when
 * it was; without that flag the report is not asked for, because most
 * accidents are not road accidents and a family should not have to prove
 * a negative to be paid.
 */
public final class BenefitCases {

  private BenefitCases() {}

  /** The death benefit's four papers (§7). */
  public static final List<String> REQUIRED_DOCS =
      List.of("death_certificate", "claimant_id", "member_id_card", "burial_permit");

  public static List<String> requiredDocs() {
    return REQUIRED_DOCS;
  }

  /**
   * The papers for one kind.
   *
   * @param kind the benefit kind, as it arrives on the wire
   * @param answers the case answers, as sent at open — read only for the
   *     road-accident flag on accident cases; null is read as "not a road
   *     accident"
   */
  public static List<String> requiredDocsFor(String kind, Object answers) {
    var parsed = BenefitKind.fromWire(kind);
    return switch (parsed) {
      case DEATH -> REQUIRED_DOCS;
      case ACCIDENTAL_DEATH -> {
        // The same four papers as a death case (§9.2): the police report
        // replaces the burial permit when it was a road accident.
        var road = roadAccident(answers);
        yield road
            ? List.of("death_certificate", "police_report", "claimant_id", "member_id_card")
            : REQUIRED_DOCS;
      }
      case DISABILITY -> List.of("disability_report", "claimant_id", "member_id_card");
      case TEMPORARY_DISABILITY -> List.of(
          "medical_report", "incapacity_certificate", "claimant_id", "member_id_card");
      case ACCIDENT -> {
        var road = roadAccident(answers);
        yield road
            ? List.of("hospital_report", "police_report", "medical_bills", "claimant_id", "member_id_card")
            : List.of("hospital_report", "medical_bills", "claimant_id", "member_id_card");
      }
      case SICKNESS -> List.of("medical_report", "admission_records", "claimant_id", "member_id_card");
      case FUNERAL_ADVANCE -> List.of("death_notification", "claimant_id", "member_id_card");
      case EDUCATION_SUPPORT -> List.of("death_notification", "claimant_id", "member_id_card");
    };
  }

  /** Whether the answers say this was a road accident; null answers mean it was not. */
  private static boolean roadAccident(Object answers) {
    if (answers instanceof Map<?, ?> map) {
      var flag = map.get("road_accident");
      return Boolean.TRUE.equals(flag) || "true".equals(String.valueOf(flag));
    }
    return false;
  }
}
