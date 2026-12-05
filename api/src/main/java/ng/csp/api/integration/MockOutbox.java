package ng.csp.api.integration;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The mock SMS outbox: what the demo "sent", shown on screen.
 *
 * <p>The design's demo substitute for an SMS gateway is a mock outbox — messages shown on screen
 * and logged (§11). The demo worker reads their one-time code here, because there is no real
 * gateway and no real phone involved.
 *
 * <p>Demo-only, and in-memory only: nothing here is persisted, and the outbox dies with the
 * process. A one-time code in a database row would be a credential at rest; a code in a list
 * that lives for the length of a demo is the demo working as designed.
 *
 * <p>Since the designed outbox (§4.6), a message carries everything the outbox screen needs to
 * render it as a proper email or SMS — not just the raw text: who it went to and by which
 * channel, the subject line, and which of the seven templates rendered it. Member messages are
 * rendered representations of the SMS they would receive (members have no email on record);
 * officer messages are rendered emails to their {@code @csp.ng} addresses. The address lives
 * in {@code msisdn} either way — a phone number for SMS, an email address for officer mail —
 * because that is the field the sign-in screens already filter on.
 */
public class MockOutbox {

  /**
   * One message the mock gateway accepted.
   *
   * @param msisdn the address it went to — a phone number for SMS, an email address for officer mail
   * @param kind "otp" or "notify"
   * @param template the template id for a notification; "otp" for a one-time code
   * @param text the message text, exactly as the member or officer would have received it
   * @param sentAt when it was accepted
   * @param recipientName the person it went to, for the greeting; null when not known (the OTP
   *     is sent before any session exists, so the sender knows the number, not the name)
   * @param subject the subject line, for rendering as an email; null for the old raw messages
   * @param channel "sms" or "email" — how the outbox screen renders it
   */
  public record SentMessage(
      String msisdn,
      String kind,
      String template,
      String text,
      Instant sentAt,
      String recipientName,
      String subject,
      String channel) {}

  private final List<SentMessage> messages = new CopyOnWriteArrayList<>();

  /** The original shape: an SMS with no subject and no named recipient. */
  public void add(String msisdn, String kind, String template, String text) {
    add(msisdn, kind, template, text, null, null, "sms");
  }

  /** A designed message: rendered from one of the seven templates, with its subject and channel. */
  public void add(
      String msisdn,
      String kind,
      String template,
      String text,
      String recipientName,
      String subject,
      String channel) {
    messages.add(
        new SentMessage(
            msisdn, kind, template, text, Instant.now(), recipientName, subject, channel));
  }

  /** Every message, oldest first. */
  public List<SentMessage> messages() {
    return List.copyOf(messages);
  }

  /** The latest message to a number, if any. */
  public Optional<SentMessage> latestFor(String msisdn) {
    for (int i = messages.size() - 1; i >= 0; i--) {
      if (messages.get(i).msisdn().equals(msisdn)) {
        return Optional.of(messages.get(i));
      }
    }
    return Optional.empty();
  }
}
