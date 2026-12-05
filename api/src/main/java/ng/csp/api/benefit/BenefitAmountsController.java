package ng.csp.api.benefit;

import java.util.List;
import java.util.Map;
import ng.csp.api.benefit.api.BenefitAmountsService;
import ng.csp.api.identity.SessionUser;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * The benefit amounts the scheme pays, as the scheme currently prices them.
 *
 * <p>GET is the served configuration: members, the benefit officer and the
 * scheme admin all read the same rows, so the figure a member is shown in
 * the benefit request flow and the figure an officer approves are the same
 * figure. PUT is the scheme admin's edit (§8.8: scheme-rule configuration
 * with change history) — Ibrahim, not operations, who pay the amounts but
 * do not set them, and not the benefit officer, who decides against them.
 */
@RestController
@RequestMapping("/v1")
public class BenefitAmountsController {

  private final BenefitAmountsService amounts;

  public BenefitAmountsController(BenefitAmountsService amounts) {
    this.amounts = amounts;
  }

  /**
   * The current amounts.
   *
   * <pre>{@code
   * {"death": {"1500": 3000000, "2500": 5000000, "4000": 10000000, "6000": 15000000},
   *  "accidental_death": {"1500": 3000000, ...},
   *  "disability": {"1500": 3000000, ...},
   *  "accident": {"1500": 150000, ...},
   *  "sickness": {"1500": 250000, ...},
   *  "temporary_disability": {"weekly": 50000, "max_weeks": 12},
   *  "funeral_advance": 250000,
   *  "education_support": 250000}
   * }</pre>
   *
   * <p>Whole naira, keyed by the monthly contribution in naira; the funeral
   * advance and education support are one flat figure each, and temporary
   * disability is a weekly rate plus a maximum number of weeks. These are
   * the seeded defaults until the scheme admin changes one.
   */
  @GetMapping("/benefit-amounts")
  @PreAuthorize(
      "hasAuthority('PERM_BENEFIT_CASE_CREATE') or hasAuthority('PERM_BENEFIT_CASE_READ_ANY') "
          + "or hasAuthority('PERM_BENEFIT_AMOUNTS_MANAGE')")
  public Map<String, Object> current() {
    return amounts.current();
  }

  /**
   * Change the amounts, in the same shape as GET, plus an optional
   * {@code note} saying why.
   *
   * <p>Only the kinds present change. Every value that actually changes is
   * written to the change history and the audit trail; sending the same
   * figures back changes nothing.
   */
  @PutMapping("/benefit-amounts")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_AMOUNTS_MANAGE')")
  @ResponseStatus(HttpStatus.OK)
  public Map<String, Object> update(SessionUser session, @RequestBody Map<String, Object> body) {
    amounts.update(session, body);
    return amounts.current();
  }

  /** The change history, newest first — what the admin console shows under the editor. */
  @GetMapping("/benefit-amounts/history")
  @PreAuthorize("hasAuthority('PERM_BENEFIT_AMOUNTS_MANAGE')")
  public Map<String, List<BenefitAmountsService.HistoryEntry>> history() {
    return Map.of("entries", amounts.history());
  }
}
