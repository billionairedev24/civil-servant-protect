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
 */
public class MockOutbox {

  /**
   * One message the mock gateway accepted.
   *
   * @param kind "otp" or "notify"
   * @param template the template id for a notification; "otp" for a one-time code
   * @param text the message text, exactly as the member would have received it
   */
  public record SentMessage(
      String msisdn,
      String kind,
      String template,
      String text,
      Instant sentAt) {}

  private final List<SentMessage> messages = new CopyOnWriteArrayList<>();

  public void add(String msisdn, String kind, String template, String text) {
    messages.add(new SentMessage(msisdn, kind, template, text, Instant.now()));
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
