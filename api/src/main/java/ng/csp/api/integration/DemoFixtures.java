package ng.csp.api.integration;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * The demo fixture files, read from {@code demo/fixtures/}.
 *
 * <p>One fictional MDA, fifty fictional members, and the batch files for one payroll month — the
 * mock adapters' data. Every value the demo shows comes from these files, and the files say so:
 * all names, NIN references, service numbers and phone numbers are invented and clearly marked
 * as demo data (see {@code demo/fixtures/README.md}).
 *
 * <p>Amounts in the files are naira; this loader converts to kobo (minor units) on the way in,
 * because money never touches a float and never travels in major units past this boundary.
 *
 * <p>Loaded eagerly and validated at construction: a demo that starts against a malformed fixture
 * fails at startup with the file and line named, rather than halfway through the demo script.
 * The rows are immutable once loaded — the files are the record, not a draft.
 */
public final class DemoFixtures {

  /**
   * One row of {@code roster.csv} (§12.3).
   *
   * @param phone null when the roster holds no phone number for this member
   */
  public record RosterRow(
      String serviceNo,
      String fullName,
      LocalDate dob,
      String grade,
      String mda,
      long grossPayMonthlyMinor,
      String phone,
      String ninRef) {}

  /** One row of {@code deduction_instruction.csv} (§12.3). */
  public record DeductionRow(
      String batchId,
      String payrollMonth,
      String mda,
      String serviceNo,
      String cspId,
      long amountMinor,
      String lineHash) {}

  /** One row of {@code remittance.csv} (§12.3). */
  public record RemittanceRow(
      String batchId,
      String serviceNo,
      long deductedAmountMinor,
      IppisDeduction.RemittanceStatus status,
      String reason) {}

  /** One row of {@code payout.csv} (§12.3). */
  public record PayoutRow(
      String caseId,
      String beneficiaryName,
      String bank,
      String accountRef,
      long amountMinor,
      String status) {}

  private final List<RosterRow> roster;
  private final List<DeductionRow> deductionInstruction;
  private final List<RemittanceRow> remittance;
  private final List<PayoutRow> payout;

  public DemoFixtures(Path fixturesDir) {
    var combined = new ArrayList<RosterRow>(readRoster(fixturesDir.resolve("roster.csv")));
    var extra = fixturesDir.resolve("mda_rosters.csv");
    if (Files.isRegularFile(extra)) {
      combined.addAll(readRoster(extra));
    }
    this.roster = List.copyOf(combined);
    this.deductionInstruction =
        List.copyOf(readDeduction(fixturesDir.resolve("deduction_instruction.csv")));
    this.remittance = List.copyOf(readRemittance(fixturesDir.resolve("remittance.csv")));
    this.payout = List.copyOf(readPayout(fixturesDir.resolve("payout.csv")));
  }

  public List<RosterRow> roster() {
    return roster;
  }

  public List<DeductionRow> deductionInstruction() {
    return deductionInstruction;
  }

  public List<RemittanceRow> remittance() {
    return remittance;
  }

  public List<PayoutRow> payout() {
    return payout;
  }

  private static List<RosterRow> readRoster(Path file) {
    return read(file, new String[] {"service_no", "full_name", "dob", "grade", "mda",
        "gross_pay_monthly", "phone", "nin_ref"}, fields -> new RosterRow(
            fields[0],
            fields[1],
            LocalDate.parse(fields[2]),
            fields[3],
            fields[4],
            nairaToKobo(fields[5]),
            fields[6].isBlank() ? null : fields[6],
            fields[7]));
  }

  private static List<DeductionRow> readDeduction(Path file) {
    return read(file, new String[] {"batch_id", "payroll_month", "mda", "service_no", "csp_id",
        "amount", "line_hash"}, fields -> new DeductionRow(
            fields[0], fields[1], fields[2], fields[3], fields[4], nairaToKobo(fields[5]),
            fields[6]));
  }

  private static List<RemittanceRow> readRemittance(Path file) {
    return read(file, new String[] {"batch_id", "service_no", "deducted_amount", "status",
        "reason"}, fields -> new RemittanceRow(
            fields[0],
            fields[1],
            nairaToKobo(fields[2]),
            IppisDeduction.RemittanceStatus.valueOf(fields[3].trim().toUpperCase()),
            fields[4].isBlank() ? null : fields[4]));
  }

  private static List<PayoutRow> readPayout(Path file) {
    return read(file, new String[] {"case_id", "beneficiary_name", "bank", "account_ref",
        "amount", "status"}, fields -> new PayoutRow(
            fields[0], fields[1], fields[2], fields[3], nairaToKobo(fields[4]), fields[5]));
  }

  /** A naira amount from a fixture file, as kobo. Whole naira in the files; no rounding. */
  static long nairaToKobo(String naira) {
    try {
      return new BigDecimal(naira.trim()).movePointRight(2).longValueExact();
    } catch (RuntimeException e) {
      throw new IllegalStateException("Not a naira amount: '" + naira + "'", e);
    }
  }

  private interface RowMapper<T> {
    T map(String[] fields);
  }

  private static <T> List<T> read(Path file, String[] expectedHeader, RowMapper<T> mapper) {
    List<String> lines;
    try {
      lines = Files.readAllLines(file, StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new IllegalStateException("Cannot read demo fixture file: " + file, e);
    }
    if (lines.isEmpty()) {
      throw new IllegalStateException("Demo fixture file is empty: " + file);
    }
    var header = parseLine(lines.getFirst(), file, 1);
    if (header.length != expectedHeader.length) {
      throw new IllegalStateException(
          "Demo fixture %s has %d columns, expected %d (%s)"
              .formatted(file, header.length, expectedHeader.length,
                  String.join(",", expectedHeader)));
    }
    for (int i = 0; i < expectedHeader.length; i++) {
      if (!header[i].trim().equals(expectedHeader[i])) {
        throw new IllegalStateException(
            "Demo fixture %s column %d is '%s', expected '%s'"
                .formatted(file, i + 1, header[i], expectedHeader[i]));
      }
    }
    var rows = new ArrayList<T>();
    for (int n = 1; n < lines.size(); n++) {
      if (lines.get(n).isBlank()) {
        continue;
      }
      var fields = parseLine(lines.get(n), file, n + 1);
      if (fields.length != expectedHeader.length) {
        throw new IllegalStateException(
            "Demo fixture %s line %d has %d fields, expected %d"
                .formatted(file, n + 1, fields.length, expectedHeader.length));
      }
      try {
        rows.add(mapper.map(fields));
      } catch (RuntimeException e) {
        throw new IllegalStateException(
            "Demo fixture %s line %d is malformed: %s".formatted(file, n + 1, e.getMessage()), e);
      }
    }
    return rows;
  }

  /**
   * One CSV line, with double-quoted fields.
   *
   * <p>No CSV library is on the classpath, and these files are small and ours — but names carry
   * commas often enough ("UMOH, BLESSING UCHE") that a split on commas would corrupt them, so
   * the quotes are honoured rather than assumed away.
   */
  static String[] parseLine(String line, Path file, int lineNo) {
    var fields = new ArrayList<String>();
    var current = new StringBuilder();
    boolean quoted = false;
    for (int i = 0; i < line.length(); i++) {
      char c = line.charAt(i);
      if (quoted) {
        if (c == '"') {
          if (i + 1 < line.length() && line.charAt(i + 1) == '"') {
            current.append('"');
            i++;
          } else {
            quoted = false;
          }
        } else {
          current.append(c);
        }
      } else if (c == '"') {
        quoted = true;
      } else if (c == ',') {
        fields.add(current.toString().trim());
        current.setLength(0);
      } else {
        current.append(c);
      }
    }
    if (quoted) {
      throw new IllegalStateException(
          "Demo fixture %s line %d has an unterminated quoted field".formatted(file, lineNo));
    }
    fields.add(current.toString().trim());
    return fields.toArray(String[]::new);
  }
}
