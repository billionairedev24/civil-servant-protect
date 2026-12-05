package ng.csp.api.enrolment.api;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Taking somebody off the schedule.
 *
 * <p>The counterpart of enrolment, and the half that is easier to get wrong, because the obvious
 * implementation is a delete and the correct one is nearly the opposite. <b>Coming off the payroll
 * stops the deduction. It does not end the membership.</b> A member who retires on the 30th is a member
 * on the 1st, and their family is owed the same money they were owed a week earlier.
 *
 * <p>What actually changes is that the deduction stops. The membership continues for sixty days
 * of grace from the last day on the payroll — run-off, not a conversion: there is no other way to
 * collect, so after the grace date the membership ends. A member who has a benefit case open when
 * their employment ends is still owed that benefit, and the grace date on the record is the evidence
 * rather than an argument.
 *
 * <p>A death is deliberately not a reason here. It is a benefit case — the event the scheme exists for —
 * and an officer closing a payroll record is the wrong person, in the wrong screen, with no benefit
 * officer anywhere near it.
 */
public interface LeaverService {

  public record Leaver(
      UUID memberId,
      String cspId,
      String name,
      String serviceNo,
      String reason,
      LocalDate leftOn,
      LocalDate graceUntil,
      /** What the officer should tell them, and what the SMS says. */
      String outcome) {}

  /**
   * Record that somebody has left the payroll.
   *
   * <p>Idempotent in the only sense that matters: a second attempt on the same member is refused
   * rather than quietly moving the grace date, because moving it is how membership ends earlier than
   * anybody was told it would.
   */
  Leaver leave(UUID sponsorId, UUID memberId, String reason, LocalDate lastDay);

  /**
   * Who has left, most recent first.
   *
   * <p>The screen's real content. An officer opening it wants the people whose grace runs out next,
   * because those are the ones whose run-off is about to end — not a list of everyone who has ever
   * left the ministry.
   */
  List<Leaver> leavers(UUID sponsorId, int limit);
}
