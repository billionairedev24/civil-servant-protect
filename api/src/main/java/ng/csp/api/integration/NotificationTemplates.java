package ng.csp.api.integration;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.Locale;
import java.util.Map;

/**
 * The eight notification templates for the demo outbox (proposal §4.6).
 *
 * <p>The six designed templates, plus the officer password-reset code and the
 * benefit-case update: the reset code is a rendered message in the OTP's shape,
 * sent to an officer's email rather than a member's phone, and the benefit-case
 * update names the kind of benefit on decide and pay.
 * <p>Pure rendering, no I/O: given the values, each template returns the subject line and the
 * body in plain words — greeting, what happened, what happens next, footer — exactly as the
 * member or officer would have received it. Nothing here sends anything: the mock gateway
 * writes the rendered message into the in-memory outbox, and there is no real email or SMS
 * anywhere in the demo.
 *
 * <p>Member messages are rendered representations of the SMS the member would receive (members
 * have no email on record — the roster holds phones only); officer messages are rendered emails
 * to their {@code @csp.ng} addresses. The outbox screen tells the two apart by channel.
 *
 * <p>One hard constraint lives here, on the OTP template (decision D14): the sign-in screens
 * find the code by taking the first 6-digit number in the message body, so the code must be
 * the first — and only — 6-digit number in the OTP body. No date, reference or phone number
 * with six digits in a row may appear before it, and none appears after it either.
 */
public final class NotificationTemplates {

  private NotificationTemplates() {}

  /** A rendered message: the subject line and the body, in plain words. */
  public record Rendered(String subject, String body) {}

  private static final String FOOTER =
      "\n\n—\nCivil Servant Protect (demo). No email or SMS was sent — this message lives in the demo outbox only.";

  private static String firstName(String fullName) {
    if (fullName == null || fullName.isBlank()) {
      return "";
    }
    return fullName.trim().split("\\s+")[0];
  }

  private static String greeting(String fullName) {
    var first = firstName(fullName);
    return first.isEmpty() ? "Hello," : "Hello " + first + ",";
  }

  /** "December 2026" for a payroll month. */
  static String monthLabel(LocalDate payrollMonth) {
    return payrollMonth.getMonth().getDisplayName(TextStyle.FULL, Locale.ENGLISH)
        + " "
        + payrollMonth.getYear();
  }

  /** "1 January 2027" for an ISO date; the raw value when it does not parse. */
  static String dateLabel(String iso) {
    if (iso == null || iso.isBlank()) {
      return "";
    }
    try {
      return LocalDate.parse(iso.trim())
          .format(DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.ENGLISH));
    } catch (RuntimeException e) {
      return iso;
    }
  }

  /** "₦147,000" for an amount in kobo; "₦1,500.50" when there are kobo left over. */
  public static String nairaOf(long minor) {
    var whole = minor / 100;
    var remainder = Math.abs(minor % 100);
    var grouped = String.format(Locale.ENGLISH, "%,d", whole);
    return remainder == 0
        ? "₦" + grouped
        : "₦" + grouped + "." + String.format(Locale.ENGLISH, "%02d", remainder);
  }

  // ── 1. OTP code email (member) ─────────────────────────────────────────────

  /**
   * The sign-in code.
   *
   * <p>D14: the code is the first — and only — 6-digit number in the body, so the existing
   * extractor ("first 6-digit number in the message") keeps working unchanged. The greeting
   * carries no name: the code is sent before any session exists, and the sender knows the
   * phone number, not the person behind it.
   */
  public static Rendered otp(String code) {
    return new Rendered(
        "Your Civil Servant Protect sign-in code",
        """
        Hello,

        Your Civil Servant Protect sign-in code is %s.

        Enter it in the app to sign in. The code expires in 10 minutes — if it expires, ask for a new one.

        What happens next: once you are signed in you will see your cover, your contributions and your beneficiaries.

        If you did not ask to sign in, ignore this message. Nobody from Civil Servant Protect will ever ask you for your code."""
            .formatted(code)
            + FOOTER);
  }

  /**
   * The password-reset code (officer).
   *
   * <p>The OTP template's twin, for the console rather than the member app: same D14 rule —
   * the code is the first and only 6-digit number in the body, so the outbox screen's
   * extractor keeps working unchanged — and the same five-minute life the reset store
   * enforces, stated here as five minutes. The greeting carries the officer's first name:
   * unlike the sign-in code, this one is sent to a named account the sender knows.
   */
  public static Rendered passwordReset(String code, String recipientName) {
    return new Rendered(
        "Your Civil Servant Protect password reset code",
        """
        %s

        Your Civil Servant Protect password reset code is %s.

        Enter it on the sign-in page, with your new password, to set a new password. The code expires in 5 minutes — if it expires, ask for a new one.

        What happens next: once your password is set, sign in with it as usual.

        If you did not ask to reset your password, ignore this message. Nobody from Civil Servant Protect will ever ask you for your code."""
            .formatted(greeting(recipientName), code)
            + FOOTER);
  }

  // ── 2. Return file arrived / batch remitted (officers) ─────────────────────

  /**
   * The return file arrived and the batch is remitted.
   *
   * <p>{@code matched} counts lines that arrived in full; {@code receivedMinor} is the money
   * that actually arrived, {@code instructedMinor} what the batch told IPPIS to deduct.
   */
  public static Rendered returnArrived(
      String recipientName,
      LocalDate payrollMonth,
      String mda,
      int matched,
      int partial,
      int rejected,
      int exceptions,
      long receivedMinor,
      long instructedMinor) {
    var exceptionLine =
        exceptions == 0
            ? "No exceptions — every line is accounted for."
            : exceptions == 1
                ? "1 exception needs a decision."
                : exceptions + " exceptions need a decision.";
    return new Rendered(
        "Return file received — " + monthLabel(payrollMonth) + " · " + mda,
        """
        %s

        The return file for the %s batch for %s has arrived from IPPIS.

        %d matched in full, %d partial, %d rejected — %s received of %s instructed. %s

        What happens next: reconcile the batch, then work through the exceptions in the Reconciliation queue."""
            .formatted(
                greeting(recipientName),
                monthLabel(payrollMonth),
                mda,
                matched,
                partial,
                rejected,
                nairaOf(receivedMinor),
                nairaOf(instructedMinor),
                exceptionLine)
            + FOOTER);
  }

  // ── 3. Exceptions waiting for a decision (approver) ────────────────────────

  /** The plain-words reading of a proposed exception action. */
  static String proposedActionLabel(String action) {
    return switch (action) {
      case "match" -> "link the deduction to the member";
      case "waive" -> "return the money to payroll";
      case "chase" -> "hold it and ask IPPIS";
      case "remove" -> "remove the member from the schedule";
      default -> action;
    };
  }

  /** The plain-words reading of an exception kind. */
  static String exceptionKindLabel(String kind) {
    return switch (kind) {
      case "wrong_amount" -> "wrong amount";
      case "no_deduction" -> "no deduction";
      case "unmatched" -> "unmatched line";
      default -> kind == null ? "exception" : kind.replace('_', ' ');
    };
  }

  /**
   * Exceptions are waiting for the approver's decision.
   *
   * <p>Sent when a preparer proposes a fix: that is the moment the exception starts needing the
   * approver, rather than the preparer. {@code awaitingCount} is the whole queue for the
   * ministry — this exception plus the others still waiting — so one proposal does not read
   * as if it were the only thing open.
   */
  public static Rendered exceptionsAwaitingDecision(
      String recipientName,
      String memberName,
      String kind,
      String proposedAction,
      String proposerName,
      LocalDate payrollMonth,
      String mda,
      int awaitingCount) {
    var others =
        awaitingCount <= 1
            ? "It is the only exception waiting for your decision."
            : "There are " + awaitingCount + " exceptions waiting for your decision in total.";
    return new Rendered(
        awaitingCount == 1
            ? "1 exception waiting for your decision — " + monthLabel(payrollMonth) + " · " + mda
            : awaitingCount + " exceptions waiting for your decision — " + monthLabel(payrollMonth) + " · " + mda,
        """
        %s

        %s proposed a fix for an exception on the %s batch for %s: %s — %s. The proposal is to %s.

        %s

        What happens next: open the exception in the Reconciliation queue and resolve it, with a reason. Until it is resolved the month cannot be closed."""
            .formatted(
                greeting(recipientName),
                proposerName,
                monthLabel(payrollMonth),
                mda,
                memberName,
                exceptionKindLabel(kind),
                proposedActionLabel(proposedAction),
                others)
            + FOOTER);
  }

  // ── 4. Batch authorised (maker) ────────────────────────────────────────────

  /** A batch was authorised: the maker is told it is ready to send. */
  public static Rendered batchAuthorised(
      String recipientName,
      String checkerName,
      LocalDate payrollMonth,
      String mda,
      int lineCount,
      long totalMinor) {
    return new Rendered(
        "Batch authorised — " + monthLabel(payrollMonth) + " · " + mda,
        """
        %s

        %s authorised the %s batch for %s — %d members, %s.

        What happens next: send the deduction instruction to IPPIS. Once it is sent, the batch waits for the return file."""
            .formatted(
                greeting(recipientName),
                checkerName,
                monthLabel(payrollMonth),
                mda,
                lineCount,
                nairaOf(totalMinor))
            + FOOTER);
  }

  // ── 5. Enrolled (member) ───────────────────────────────────────────────────

  /**
   * The enrolment message, redesigned.
   *
   * <p>Rendered from the values the enrolment flow already passes ({@code name}, {@code cspId},
   * {@code inForce}); the template id stays {@code "enrolled"}.
   */
  public static Rendered enrolled(Map<String, String> values) {
    var name = values.getOrDefault("name", "");
    var cspId = values.getOrDefault("cspId", "");
    var inForce = dateLabel(values.get("inForce"));
    return new Rendered(
        "You are now a member of Civil Servant Protect",
        """
        %s

        You are now a member of Civil Servant Protect. Your CSP-ID is %s and your cover starts on %s.

        What happens next: your first deduction comes from your next payslip, and your family can see your cover in the app. If anything about your cover looks wrong, speak to your HR officer."""
            .formatted(greeting(name), cspId, inForce)
            + FOOTER);
  }

  // ── 6. Left payroll (member) ───────────────────────────────────────────────

  /**
   * The leaver message, redesigned.
   *
   * <p>Rendered from the values the leaver flow already passes ({@code name}, {@code cspId},
   * {@code graceUntil}); the template id stays {@code "left_payroll"}.
   */
  public static Rendered leftPayroll(Map<String, String> values) {
    var name = values.getOrDefault("name", "");
    var cspId = values.getOrDefault("cspId", "");
    var graceUntil = dateLabel(values.get("graceUntil"));
    return new Rendered(
        "Your Civil Servant Protect membership — what happens next",
        """
        %s

        You have been taken off the Civil Servant Protect schedule. Your membership continues until %s — your CSP-ID %s and your start date stay the same until then.

        What happens next: deductions stop from your next payslip. Contributions already made are not refunded and not lost — the membership was in force for those months. If you join another MDA that runs the scheme, speak to your new HR officer."""
            .formatted(greeting(name), graceUntil, cspId)
            + FOOTER);
  }

  // ── 7. Benefit case update (member / family) ─────────────────────────────

  /**
   * What happened to a benefit case.
   *
   * <p>Rendered from the values the benefit-case flow passes ({@code name},
   * {@code cspId}, {@code kind}, {@code ref}, {@code outcome}, and
   * {@code amount} when money moved). The template id stays
   * {@code "benefit_case_update"}.
   *
   * <p>The kind is the point: a family waiting on an accident benefit must
   * not be told about a death benefit, and a family waiting on a funeral
   * advance must not be told about a sickness benefit. The wording names
   * the benefit that was actually requested.
   */
  public static Rendered benefitCaseUpdate(Map<String, String> values) {
    var name = values.getOrDefault("name", "");
    var kind = values.getOrDefault("kind", "benefit");
    var ref = values.getOrDefault("ref", "");
    var outcome = values.getOrDefault("outcome", "");
    var amount = values.get("amount");
    var next =
        switch (outcome) {
          case "approved" ->
              "What happens next: the money will be sent to the nominated beneficiary's verified bank account.";
          case "paid" ->
              "What happens next: nothing more is needed from you. If the money has not arrived, speak to your HR officer with this reference.";
          case "declined" ->
              "What happens next: if you think this is wrong, speak to your HR officer. They can ask the Benefit Fund to look at the case again.";
          default ->
              "What happens next: the Benefit Fund needs more information before it can decide. They will be in touch about what is still needed.";
        };
    var amountLine =
        amount == null || amount.isBlank()
            ? ""
            : "\n\nThe amount is %s.".formatted(amount);
    return new Rendered(
        "Your %s case — %s".formatted(kind, outcome),
        """
        %s

        Your %s case %s has been %s.%s

        %s"""
            .formatted(greeting(name), kind, ref, outcome, amountLine, next)
            + FOOTER);
  }
}
