package ng.csp.api.domain;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;

/**
 * The collection rail, server-side.
 *
 * <p>There is one rail: payroll. Contributions are deducted at source on the monthly IPPIS
 * payroll run and remitted in bulk (final design §6). There is no per-person debit, no card, no
 * transfer, no self-pay rail — and no fallback to one. A client can be wrong about which
 * exception kinds exist, but if the server accepts {@code no_funds} on a payroll cycle the ledger
 * ends up describing something that never happened, so the only kinds this class knows are the
 * ones a payroll file can produce.
 *
 * <p>The sponsor taxonomy ({@link SponsorType}) still names the old types. Narrowing it to
 * federal — state and local return later as adapters, not as live rails — is a migration of its
 * own, not this class's. What is decided here is the method: every sponsor type collects by
 * payroll, because that is the only collection the scheme has.
 */
public final class Rails {

  private Rails() {}

  public enum Method {
    PAYROLL;

    public String wire() {
      return name().toLowerCase();
    }
  }

  public enum SponsorType {
    FEDERAL,
    STATE,
    EMPLOYER,
    SELF;

    public static SponsorType fromWire(String value) {
      return valueOf(value.toUpperCase());
    }
  }

  public static Method methodFor(SponsorType type) {
    return Method.PAYROLL;
  }

  /** A payroll file mismatches. These are the only exception kinds a cycle can carry. */
  public static final Set<String> PAYROLL_KINDS =
      Set.of("unmatched", "no_deduction", "wrong_amount", "left_service");

  public static List<String> kindsFor(Method method) {
    return List.copyOf(PAYROLL_KINDS);
  }

  public static boolean kindAllowed(Method method, String kind) {
    return PAYROLL_KINDS.contains(kind);
  }

  /**
   * How long after the period a collection is expected to be answered.
   *
   * <p>A payroll schedule goes out and sits on someone's desk for most of a month. That is the
   * number every "is this late?" question downstream reads from.
   */
  public static int answerWindowDays(Method method) {
    return 26;
  }

  public record Timeline(Method method, Instant answerDueAt) {}

  /**
   * {@code period} is the first day of the month being collected for.
   *
   * <p>Computed in UTC from a calendar day. Lagos is UTC+1 with no DST so this is stable either way
   * — the reason it is written like this is that a period must never shift because a server moved
   * region.
   */
  public static Timeline timelineFor(LocalDate period, Method method) {
    var answerDue = period.plusDays(answerWindowDays(method)).atStartOfDay(ZoneOffset.UTC).toInstant();
    return new Timeline(method, answerDue);
  }

  /**
   * What a member should be told about a period.
   *
   * <p>Three states, not five. A period is confirmed, or the file has not arrived yet, or it is
   * late. There is no state in which membership silently ends because a collection did not
   * arrive — membership ends by exit, decided by a person, not by a clock running out. A member
   * whose deduction never arrived is an exception on the batch, not a lapsed member.
   */
  public enum CollectionState {
    CONFIRMED,
    AWAITING_FILE,
    LATE;

    public String wire() {
      return name().toLowerCase();
    }
  }

  public static CollectionState collectionState(
      LocalDate period, Method method, boolean confirmed, Instant now) {
    if (confirmed) {
      return CollectionState.CONFIRMED;
    }
    var t = timelineFor(period, method);
    if (!now.isBefore(t.answerDueAt())) {
      return CollectionState.LATE;
    }
    return CollectionState.AWAITING_FILE;
  }
}
