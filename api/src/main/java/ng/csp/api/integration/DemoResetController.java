package ng.csp.api.integration;

import ng.csp.api.config.CspProperties;
import ng.csp.api.config.DemoSeed;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.web.ApiException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Wipe the demo database and re-seed it from empty.
 *
 * <p>The seed no longer truncates on startup (see {@link DemoSeed}), so a fresh demo needs an
 * explicit reset — this is it. Demo-only, gated four ways, and the gates are the point of this
 * class:
 *
 * <ol>
 *   <li>The {@link DemoSeed} bean exists only under the {@code seed} (or {@code demo}) profile.
 *       The demo runs under {@code seed}; the profile is never active in a real deployment, so
 *       there is no bean and no reset to call.
 *   <li>The integrations must be in {@code mock} mode — the same second gate as the demo outbox
 *       and the demo IPPIS job. Under {@code stub} or {@code http} there is nothing to reset.
 *   <li>The {@code prod} profile refuses to start with mocked integrations at all (see {@code
 *       ProductionSafetyCheck}), so mock mode — and with it this endpoint — can never run under
 *       {@code prod}.
 *   <li>The caller must hold {@code PERM_ROLES_MANAGE} and be scheme operations ({@code
 *       csp_admin}). The permission alone would also admit the sponsor admin, who runs the roster
 *       and the roles but does not run the scheme — the same permission-plus-role double gate the
 *       stuck-calls screen uses. Maker–checker is untouched: a reset moves no money and decides
 *       no case, it restores the demo to its starting state.
 * </ol>
 *
 * <p>Either of the first two gates closed is a 404, the same answer as no such route — a caller
 * cannot tell a missing route from a closed gate. The route is not public (unlike the outbox):
 * it is destructive, so it needs a signed-in officer behind it, and the request must also carry
 * the exact confirmation phrase {@code RESET DEMO DATA} — typed, not clicked — so a stray tap
 * cannot wipe a demo mid-presentation.
 *
 * <p>What the reset wipes is everything the seed owns: sponsors, members, consent records,
 * mandates, cycles, batches and their lines, contributions, schedule batches, exceptions,
 * benefit cases and their documents and stages, beneficiaries, dependants, leavers, source
 * profiles, and the audit trail — including anything demo-created since the last seed. The
 * re-seed then restores the fresh demo (5 MDAs, 170 members, the December batch flow ready to
 * build → authorise → submit → auto return → reconcile), and the reset itself is the first row
 * of the new audit trail. The in-memory OTP store and outbox are not touched: they are
 * in-memory by design and empty themselves on restart, and the re-seed reproduces the same
 * people on the same phone numbers, so a message already in the outbox still describes the
 * same demo population.
 */
@RestController
@RequestMapping("/v1/demo/reset")
public class DemoResetController {

  /** The exact phrase the console makes the officer type before a reset. */
  static final String CONFIRMATION_PHRASE = "RESET DEMO DATA";

  private final ObjectProvider<DemoSeed> seed;
  private final CspProperties props;

  public DemoResetController(ObjectProvider<DemoSeed> seed, CspProperties props) {
    this.seed = seed;
    this.props = props;
  }

  /** The typed confirmation. Anything else is a 400, and nothing is wiped. */
  public record ResetRequest(String confirmation) {}

  /** What the fresh seed holds, so the console can say what it restored. */
  public record ResetResult(boolean reset, int sponsors, int members) {}

  @PostMapping
  @PreAuthorize("hasAuthority('PERM_ROLES_MANAGE')")
  public ResetResult reset(SessionUser session, @RequestBody ResetRequest body) {
    var seeder = demoSeed();
    if (session.role() != Role.CSP_ADMIN) {
      throw ApiException.forbidden("Only scheme operations can reset the demo data.");
    }
    if (body == null || !CONFIRMATION_PHRASE.equals(body.confirmation())) {
      throw ApiException.badRequest(
          "To reset the demo data, confirm with the exact phrase \"RESET DEMO DATA\".");
    }
    var seeded = seeder.resetDemoData(session);
    return new ResetResult(true, seeded.sponsors(), seeded.members());
  }

  /**
   * The seeder, or a 404.
   *
   * <p>Two gates, either closed: the seed/demo profile is not active (so there is no seeder
   * bean), or the integrations are not mocked. Checked first, so a caller who may not reset
   * gets the same 404 as a caller who may — the role refusal below is for someone the gates
   * already let through.
   */
  private DemoSeed demoSeed() {
    var seeder = seed.getIfAvailable();
    if (seeder == null || !"mock".equals(props.integrations().mode())) {
      throw ApiException.notFound("No such demo reset.");
    }
    return seeder;
  }
}
