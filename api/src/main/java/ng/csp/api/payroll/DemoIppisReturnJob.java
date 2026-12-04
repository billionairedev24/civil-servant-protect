package ng.csp.api.payroll;

import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import ng.csp.api.config.RlsScope;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.integration.DemoIppisSimulator;
import ng.csp.api.integration.OfficerNotifications;
import ng.csp.api.payroll.api.PayrollBatchService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * The automated demo IPPIS job (proposal §4.2): the new primary path for a return file.
 *
 * <p>Every minute it looks for submitted deduction batches still waiting for a return file, and
 * a few minutes after a batch was submitted it pulls the simulated return — generated from the
 * fixture's per-member rules by {@link DemoIppisSimulator} — through the same ingest a manual
 * upload uses. Submit, wait a couple of minutes, the return arrives by itself with the same
 * Halima/Mariam outcomes every run, then reconcile. The manual upload stays as the fallback,
 * for when the demoer wants a specific return.
 *
 * <p><b>Demo-only, gated three ways</b> — the gate is the point of this class, and all three
 * layers have to open before a return is ever generated:
 *
 * <ol>
 *   <li>This bean exists only when {@code csp.integrations.mode=mock} (the annotation below).
 *       Under {@code stub} or {@code http} there is no job at all.
 *   <li>Each tick also requires the {@code seed} (or {@code demo}) profile to be active — the
 *       same profile gate as the demo outbox. The demo runs under {@code seed}; a real
 *       deployment never does.
 *   <li>The {@code prod} profile refuses to start with mocked integrations at all (see
 *       {@code ProductionSafetyCheck}), so mock mode — and with it this job — can never run
 *       under {@code prod}.
 * </ol>
 *
 * <p>Timing (decision D7): the job ticks about once a minute and only acts on a batch submitted
 * more than 2 minutes ago, so a return lands 2–3 minutes after submit. On the free hosting
 * tier the service sleeps after ~15 minutes idle, so a return due during a sleep arrives on
 * the next wake instead.
 *
 * <p>Idempotency: a batch is only picked up while its status is {@code submitted}. Ingesting
 * flips it to {@code remitted}, so the next tick skips it — and the ingest itself ignores
 * re-runs, so even a batch picked up twice cannot double-post. Reversal batches are never
 * picked up: only {@code deduction} batches are queried.
 *
 * <p>The job acts as a system actor, not as any officer: no user id, the CSP_ADMIN role (which
 * is back-office, so it may act for every sponsor), no sign-in and no password. The audit
 * record for the ingest carries {@code origin: demo-ippis-simulator}, so the trail says the
 * return was simulator-generated. The job also sends the template-2 "return arrived" outbox
 * message to the maker and the authoriser — the same notification a manual upload triggers.
 *
 * <p>The job runs outside every row-level policy, like the seeder and the other background
 * work ({@link RlsScope#runUnscoped}): a scheduler thread has no request scope, and the
 * default empty scope sees nothing.
 */
@Component
@ConditionalOnProperty(name = "csp.integrations.mode", havingValue = "mock")
public class DemoIppisReturnJob {

  private static final Logger log = LoggerFactory.getLogger(DemoIppisReturnJob.class);

  /** How often the job looks for batches waiting for a return file. */
  private static final long POLL_EVERY_MS = 60_000;

  /** A return is generated only for a batch submitted at least this long ago (decision D7). */
  private static final String RETURN_DELAY = "2 minutes";

  /** The actor the job ingests as: no person, no sign-in — see the class comment. */
  static final SessionUser SYSTEM_ACTOR =
      new SessionUser(null, Role.CSP_ADMIN, null, null, null);

  private final PayrollBatchService batches;
  private final JdbcClient db;
  private final Environment env;
  private final OfficerNotifications notifications;

  public DemoIppisReturnJob(
      PayrollBatchService batches,
      JdbcClient db,
      Environment env,
      OfficerNotifications notifications) {
    this.batches = batches;
    this.db = db;
    this.env = env;
    this.notifications = notifications;
  }

  /**
   * One tick: generate the simulated return for every submitted deduction batch old enough to
   * be due one.
   *
   * <p>One batch failing must not stop the others, so each batch is tried on its own and a
   * failure is logged, not thrown — the next tick retries it.
   */
  @Scheduled(fixedDelay = POLL_EVERY_MS)
  public void poll() {
    if (!demoProfileActive()) {
      log.debug(
          "Demo IPPIS job: seed/demo profile is not active — not generating any return.");
      return;
    }
    List<UUID> due;
    try {
      due =
          RlsScope.runUnscoped(
              () ->
                  db.sql(
                          """
                          SELECT id FROM payroll_batches
                           WHERE batch_type = 'deduction'
                             AND status = 'submitted'
                             AND submitted_at <= now() - CAST(:delay AS interval)
                           ORDER BY submitted_at
                          """)
                      .param("delay", RETURN_DELAY)
                      .query(UUID.class)
                      .list());
    } catch (RuntimeException e) {
      log.error("Demo IPPIS job: could not list batches waiting for a return: {}", e.getMessage());
      return;
    }
    for (var batchId : due) {
      try {
        var result =
            RlsScope.runUnscoped(
                () -> {
                  // The "was submitted" guard, same as the controller's: a return
                  // generated for a batch that stopped being submitted in the
                  // meantime must not notify twice (template 2).
                  var wasSubmitted = batches.getBatch(batchId).status();
                  var ingest = batches.ingestMockRemittance(SYSTEM_ACTOR, batchId);
                  if ("submitted".equals(wasSubmitted)) {
                    notifications.notifyReturnArrived(batches.getBatch(batchId), ingest);
                  }
                  return ingest;
                });
        log.info(
            "Demo IPPIS job: simulated return for batch {} — {} matched, {} partial, "
                + "{} rejected, {} exception(s) (origin: {}).",
            batchId,
            result.posted(),
            result.partial(),
            result.rejected(),
            result.exceptions(),
            DemoIppisSimulator.ORIGIN);
      } catch (RuntimeException e) {
        log.error(
            "Demo IPPIS job: could not generate the simulated return for batch {}: {}",
            batchId, e.getMessage());
      }
    }
  }

  /**
   * The second gate: the {@code seed} or {@code demo} profile. The demo runs under
   * {@code seed} (see the Dockerfile and render.yaml); a real deployment never activates
   * either profile, so the job stays silent there even if mock mode were somehow on.
   */
  boolean demoProfileActive() {
    var profiles = Arrays.asList(env.getActiveProfiles());
    return profiles.contains("seed") || profiles.contains("demo");
  }
}
