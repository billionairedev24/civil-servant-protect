package ng.csp.api.integration;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * The demo SMS outbox, readable.
 *
 * <p>The mock gateway's outbox is write-only everywhere else: the joining flow sends the one-time
 * code into it and nothing reads it back. The demo presenter reads the code here, because there is
 * no real gateway and no real phone involved — the outbox is the phone, for the demo.
 *
 * <p>Demo-only, gated twice, and the gates are the point of this class:
 *
 * <ul>
 *   <li>The route answers only when the {@code seed} (or {@code demo}) profile is active. The
 *       demo runs under {@code seed}; the profile is never active in a real deployment.
 *   <li>The outbox bean itself exists only when the mock integrations are in use ({@code
 *       csp.integrations.mode=mock}). In any other mode there is no bean, and there is nothing to
 *       read.
 * </ul>
 *
 * <p>Either gate closed is a 404, the same answer as no such route — a caller cannot tell a
 * missing route from a closed gate. In a production deployment neither gate can open: the {@code
 * prod} profile refuses to start with mocked integrations at all (see {@code
 * ProductionSafetyCheck}), and the seed profile is a local demo concern. One-time codes are
 * credentials, and an endpoint that hands them out must not exist where real members' codes could
 * pass through it.
 *
 * <p>A message has no stored id — the outbox is an in-memory list, not a table — so the id is its
 * index in the full list ({@code msg-0}, {@code msg-1}, …), stable across filtered reads.
 */
@RestController
@RequestMapping("/v1/demo/outbox")
public class DemoOutboxController {

  private final ObjectProvider<MockOutbox> outbox;
  private final Environment env;

  public DemoOutboxController(ObjectProvider<MockOutbox> outbox, Environment env) {
    this.outbox = outbox;
    this.env = env;
  }

  /**
   * One message, as the outbox screen renders it: a proper email or SMS, not a raw text dump.
   *
   * <p>{@code msisdn} is the address it went to — a phone number for SMS, an email address for
   * officer mail. {@code subject} is the subject line; {@code recipientName} the person it went
   * to; {@code channel} is "sms" or "email"; {@code template} is one of the seven template ids
   * ("otp", "return_arrived", "exceptions_waiting", "batch_authorised", "enrolled",
   * "left_payroll"), or "password_reset" for an officer password-reset code. The old fields stay
   * as they were, so the sign-in screens that read the
   * code out of {@code body} keep working unchanged.
   */
  public record OutboxMessage(
      String id,
      String kind,
      String msisdn,
      String body,
      Instant sentAt,
      String recipientName,
      String subject,
      String channel,
      String template) {}

  /**
   * What the mock gateway "sent", oldest first.
   *
   * <p>Pass {@code msisdn} to read one number's messages — the joining code for the worker on
   * screen — or leave it off for everything. Public, because the presenter reads it before any
   * session exists; the profile gate above is the protection, not a token.
   */
  @GetMapping
  public Map<String, List<OutboxMessage>> messages(@RequestParam(required = false) String msisdn) {
    var box = demoOutbox();
    var all = box.messages();
    var messages = new ArrayList<OutboxMessage>();
    for (int i = 0; i < all.size(); i++) {
      var sent = all.get(i);
      if (msisdn != null && !msisdn.equals(sent.msisdn())) {
        continue;
      }
      messages.add(
          new OutboxMessage(
              "msg-" + i,
              sent.kind(),
              sent.msisdn(),
              sent.text(),
              sent.sentAt(),
              sent.recipientName(),
              sent.subject(),
              sent.channel(),
              sent.template()));
    }
    return Map.of("messages", messages);
  }

  /**
   * The outbox, or a 404.
   *
   * <p>Two gates, either closed: the seed/demo profile is not active, or the mock integrations —
   * and with them the outbox bean — are not in use.
   */
  private MockOutbox demoOutbox() {
    var profiles = Arrays.asList(env.getActiveProfiles());
    if (!profiles.contains("seed") && !profiles.contains("demo")) {
      throw ng.csp.api.web.ApiException.notFound("No such demo outbox.");
    }
    var box = outbox.getIfAvailable();
    if (box == null) {
      throw ng.csp.api.web.ApiException.notFound("No such demo outbox.");
    }
    return box;
  }
}
