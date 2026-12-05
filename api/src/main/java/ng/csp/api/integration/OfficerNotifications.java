package ng.csp.api.integration;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.payroll.api.PayrollBatchService.BatchView;
import ng.csp.api.payroll.api.PayrollBatchService.IngestResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * Officer notifications for the demo outbox (proposal §4.6, templates 2–4).
 *
 * <p>There is no real email in the demo and none is added here: no mail setup, no SMTP, no
 * email-sending code. Each notification is a rendered email written into the in-memory demo
 * outbox, addressed to the officer's {@code @csp.ng} address, for the outbox screen to show.
 *
 * <p>Demo-only in effect, not in wiring: the outbox bean exists only when the mock integrations
 * are in use, so where there is no outbox every method below is a no-op — the batch flow never
 * depends on a notification. And a notification never fails the step that triggered it: any
 * failure is logged and swallowed, because a batch that was authorised but whose email did not
 * render is still authorised.
 *
 * <p>Call sites — one line each, from the controller that owns the step, after the service call
 * succeeds:
 *
 * <ul>
 *   <li>{@code authorise} → {@link #notifyBatchAuthorised} (template 4, to the maker).
 *   <li>any remittance ingest → {@link #notifyReturnArrived} (template 2, to the maker and the
 *       authoriser). The ingest itself is the shared path for the manual upload and the
 *       automated demo job, so a job that ingests through the service must call this itself —
 *       the controller cannot see it.
 *   <li>{@code propose} on an exception → {@link #notifyExceptionsAwaitingDecision} (template 3,
 *       to the approver). A proposal is the moment an exception starts needing the approver's
 *       decision; raising it at ingest would tell the approver about work that still needs a
 *       preparer's proposal first.
 * </ul>
 *
 * <p>Templates 1, 5 and 6 (OTP, enrolled, left payroll) are member messages and go through
 * {@code Comms} in {@link MockIntegrations} instead — this service is officers only.
 */
@Service
public class OfficerNotifications {

  private static final Logger log = LoggerFactory.getLogger(OfficerNotifications.class);

  private final ObjectProvider<MockOutbox> outbox;
  private final JdbcClient db;

  public OfficerNotifications(ObjectProvider<MockOutbox> outbox, JdbcClient db) {
    this.outbox = outbox;
    this.db = db;
  }

  /** One officer: the name for the greeting and the address for the "To" line. */
  public record Officer(String fullName, String email) {}

  private Officer userById(UUID userId) {
    if (userId == null) {
      return null;
    }
    return db.sql(
            """
            SELECT full_name, email FROM users
             WHERE id = :id AND disabled_at IS NULL
            """)
        .param("id", userId)
        .query((rs, i) -> new Officer(rs.getString("full_name"), rs.getString("email")))
        .optional()
        .orElse(null);
  }

  /**
   * The approvers for a ministry: the sponsor-scoped approver, plus back-office approvers, who
   * hold no sponsor id and work across ministries. Musa is one of the latter in the demo.
   */
  private List<Officer> approversFor(UUID sponsorId) {
    return db.sql(
            """
            SELECT full_name, email FROM users
             WHERE role = 'sponsor_approver' AND disabled_at IS NULL
               AND email IS NOT NULL
               AND (sponsor_id = :s OR sponsor_id IS NULL)
             ORDER BY full_name
            """)
        .param("s", sponsorId)
        .query((rs, i) -> new Officer(rs.getString("full_name"), rs.getString("email")))
        .list();
  }

  private void send(Officer to, String template, NotificationTemplates.Rendered rendered) {
    var box = outbox.getIfAvailable();
    if (box == null || to == null || to.email() == null || to.email().isBlank()) {
      return;
    }
    box.add(
        to.email(),
        "notify",
        template,
        rendered.body(),
        to.fullName(),
        rendered.subject(),
        "email");
    log.info("Demo outbox: [{}] to {}", template, to.email());
  }

  // ── Password-reset code (officer) ──────────────────────────────────────────

  /**
   * A password-reset code for a console officer.
   *
   * <p>Not one of the six designed templates: the code is a one-time code in the OTP's shape,
   * so it is written with kind "otp" — the outbox screen finds the code as the first 6-digit
   * number, exactly as for a sign-in code — and template "password_reset", which is what
   * tells the screen this one resets a password rather than signing in. A no-op where
   * there is no outbox, like every other notification here: the reset service still answers
   * the same, and the officer asks for another code.
   */
  public void sendPasswordResetCode(String email, String fullName, String code) {
    var box = outbox.getIfAvailable();
    if (box == null || email == null || email.isBlank()) {
      return;
    }
    try {
      var rendered = NotificationTemplates.passwordReset(code, fullName);
      box.add(email, "otp", "password_reset", rendered.body(), fullName, rendered.subject(),
          "email");
      log.info("Demo outbox: [password_reset] to {}", email);
    } catch (RuntimeException e) {
      log.warn("could not write the password-reset code for {}: {}", email, e.getMessage());
    }
  }

  // ── Template 4: batch authorised ───────────────────────────────────────────

  /**
   * A batch was authorised — tell the maker it is ready to send.
   *
   * @param batch the authorised batch, with its maker in {@code createdBy}
   * @param checkerId the authoriser, for "authorised by …"
   */
  public void notifyBatchAuthorised(BatchView batch, UUID checkerId) {
    try {
      var maker = userById(batch.createdBy());
      var checker = userById(checkerId);
      if (maker == null) {
        return;
      }
      send(
          maker,
          "batch_authorised",
          NotificationTemplates.batchAuthorised(
              maker.fullName(),
              checker == null ? "An approver" : checker.fullName(),
              batch.payrollMonth(),
              batch.mda(),
              batch.lineCount(),
              batch.totalAmountMinor()));
    } catch (RuntimeException e) {
      log.warn("could not write the batch-authorised notification for {}: {}", batch.batchId(),
          e.getMessage());
    }
  }

  // ── Template 2: return file arrived / batch remitted ───────────────────────

  /**
   * The return file arrived and the batch is remitted — tell the maker and the authoriser.
   *
   * <p>Call after a successful ingest, once per arrival: the caller decides what "arrival"
   * means (the controller notifies only when the batch was still "submitted" before the
   * ingest, so a re-uploaded file does not notify twice). {@code IngestResult.posted} counts
   * lines that arrived in full; the money received is recomputed from the batch lines rather
   * than trusted to the counts, because a partial line posts what arrived, not what was
   * instructed.
   *
   * @param batch the batch the return arrived for
   * @param result what the ingest did
   */
  public void notifyReturnArrived(BatchView batch, IngestResult result) {
    try {
      var receivedMinor =
          db.sql(
                  """
                  SELECT COALESCE(SUM(actual_amount_minor), 0) FROM payroll_batch_lines
                   WHERE batch_id = :b AND status IN ('matched', 'partial')
                  """)
              .param("b", batch.batchId())
              .query(Long.class)
              .single();
      // The body is the same for both officers except the greeting, so render it once per
      // recipient rather than once for both.
      var maker = userById(batch.createdBy());
      if (maker != null) {
        send(maker, "return_arrived",
            NotificationTemplates.returnArrived(
                maker.fullName(), batch.payrollMonth(), batch.mda(), result.posted(),
                result.partial(), result.rejected(), result.exceptions(), receivedMinor,
                batch.totalAmountMinor()));
      }
      var authoriser = userById(batch.authorisedBy());
      if (authoriser != null
          && (maker == null || !authoriser.email().equalsIgnoreCase(maker.email()))) {
        send(authoriser, "return_arrived",
            NotificationTemplates.returnArrived(
                authoriser.fullName(), batch.payrollMonth(), batch.mda(), result.posted(),
                result.partial(), result.rejected(), result.exceptions(), receivedMinor,
                batch.totalAmountMinor()));
      }
      // A submitted batch whose authoriser cannot be resolved (a seeded batch, a rotated
      // account) still has an approver to tell: the ministry's approvers.
      if (authoriser == null) {
        var sponsorId =
            db.sql(
                    """
                    SELECT c.sponsor_id FROM payroll_batches b
                      JOIN collection_cycles c ON c.id = b.cycle_id
                     WHERE b.id = :b
                    """)
                .param("b", batch.batchId())
                .query(UUID.class)
                .optional()
                .orElse(null);
        if (sponsorId != null) {
          for (var approver : approversFor(sponsorId)) {
            if (maker != null && approver.email().equalsIgnoreCase(maker.email())) {
              continue;
            }
            send(approver, "return_arrived",
                NotificationTemplates.returnArrived(
                    approver.fullName(), batch.payrollMonth(), batch.mda(), result.posted(),
                    result.partial(), result.rejected(), result.exceptions(), receivedMinor,
                    batch.totalAmountMinor()));
          }
        }
      }
    } catch (RuntimeException e) {
      log.warn("could not write the return-arrived notification for {}: {}", batch.batchId(),
          e.getMessage());
    }
  }

  // ── Template 3: exceptions waiting for a decision ──────────────────────────

  /** One exception, with the ministry and month it belongs to, for the approver's email. */
  private record ExceptionContext(
      String kind, LocalDate period, UUID sponsorId, String sponsorName, String memberName) {}

  /**
   * A preparer proposed a fix for an exception — tell the approver it is waiting for their
   * decision.
   *
   * @param exceptionId the exception just proposed on
   * @param action the proposed action ("match", "waive", "chase", "remove")
   * @param proposerId the preparer who proposed it, for "proposed by …"
   */
  public void notifyExceptionsAwaitingDecision(UUID exceptionId, String action, UUID proposerId) {
    try {
      var ctx =
          db.sql(
                  """
                  SELECT e.kind::text AS kind, c.period, c.sponsor_id, s.name AS sponsor_name,
                         m.full_name AS member_name
                    FROM reconciliation_exceptions e
                    JOIN collection_cycles c ON c.id = e.cycle_id
                    JOIN sponsors s ON s.id = c.sponsor_id
                    LEFT JOIN members m ON m.id = e.member_id
                   WHERE e.id = :id
                  """)
              .param("id", exceptionId)
              .query(
                  (rs, i) ->
                      new ExceptionContext(
                          rs.getString("kind"),
                          rs.getObject("period", LocalDate.class),
                          rs.getObject("sponsor_id", UUID.class),
                          rs.getString("sponsor_name"),
                          rs.getString("member_name")))
              .optional()
              .orElse(null);
      if (ctx == null) {
        return;
      }
      var awaiting =
          db.sql(
                  """
                  SELECT COUNT(*)::int FROM reconciliation_exceptions e
                    JOIN collection_cycles c ON c.id = e.cycle_id
                   WHERE c.sponsor_id = :s
                     AND e.proposed_action IS NOT NULL
                     AND e.resolved_action IS NULL
                  """)
              .param("s", ctx.sponsorId())
              .query(Integer.class)
              .single();
      var proposer = userById(proposerId);
      var memberName = ctx.memberName() == null ? "A member" : ctx.memberName();
      for (var approver : approversFor(ctx.sponsorId())) {
        send(
            approver,
            "exceptions_waiting",
            NotificationTemplates.exceptionsAwaitingDecision(
                approver.fullName(),
                memberName,
                ctx.kind(),
                action,
                proposer == null ? "A preparer" : proposer.fullName(),
                ctx.period(),
                ctx.sponsorName(),
                awaiting));
      }
    } catch (RuntimeException e) {
      log.warn("could not write the exceptions-waiting notification for {}: {}", exceptionId,
          e.getMessage());
    }
  }
}
