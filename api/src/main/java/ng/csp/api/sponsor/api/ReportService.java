package ng.csp.api.sponsor.api;

import java.time.LocalDate;
import java.util.UUID;
import ng.csp.api.web.ApiException;

/**
 * The exports a finance officer is asked for, as CSV.
 *
 * <p>CSV rather than a formatted document, because every one of these ends up in a spreadsheet: an
 * auditor reconciles it against their own figures, a payroll officer sorts it, somebody pivots it.
 * A PDF of a table is a table nobody can use.
 *
 * <p>Every report is a query against the same rows the screens count, so an export and the console
 * cannot disagree — which is the entire point of an export somebody will quote back at you six
 * months later.
 *
 * <p>Implemented by {@code ReportServiceImpl}; callers inject this interface.
 */
public interface ReportService {

  record Report(String filename, String csv) {}

  /** What can be asked for, and what each one is. Unknown kinds are refused by name. */
  enum Kind {
    SCHEDULE,
    REMITTANCES,
    MOVEMENT,
    BENEFIT_CASES,
    LAPSE_RISK;

    /*
     * Public rather than package-private: the implementation lives in a sibling
     * package (sponsor.impl) and calls this to resolve the wire name. Widened
     * visibility only; the refusal behaviour is unchanged.
     */
    public static Kind of(String wire) {
      for (var kind : values()) {
        if (kind.name().equalsIgnoreCase(wire.replace('-', '_'))) {
          return kind;
        }
      }
      throw ApiException.badRequest(
          "No such report. Available: schedule, remittances, movement, benefit-cases, lapse-risk.");
    }
  }

  default Report of(UUID sponsorId, String wire, LocalDate period) {
    return of(sponsorId, wire, period, null, null);
  }

  Report of(UUID sponsorId, String wire, LocalDate period, LocalDate from, LocalDate to);
}
