package ng.csp.api.integration;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * The demo IPPIS simulator: the stand-in that plays IPPIS returning a remittance file.
 *
 * <p>Demo-only. It generates a return for any freshly built batch from the fixture's
 * per-member rules, keyed by <b>service number</b> — never by batch id, and never by line
 * position. The rules come from {@code demo/fixtures/remittance.csv}: the rows whose status is
 * not {@code matched} are the planted outcomes, and everything else is matched in full.
 *
 * <p>Today that means exactly two planted outcomes, read from the file rather than written here
 * so the file stays the one source of truth:
 *
 * <ul>
 *   <li>Halima Sani Ahmed (5512015) — partial, ₦1,500 of ₦2,500, "net-pay floor applied".
 *   <li>Mariam Suleiman Bello (5512033) — rejected, ₦0, "service number not on December payroll".
 * </ul>
 *
 * <p>Members with no fixture outcome are matched in full (decision D8). No over-deduction or
 * unmatched outcome is planted (decision D9): the ingest code handles both, but no fixture row
 * produces them, so the only way to show them is still a hand-edited return file uploaded by
 * hand. The deducted amounts in the rules are absolute naira from the fixture — a net-pay floor
 * is a floor, not a proportion — so a member whose instructed amount differs still gets the
 * fixture's deducted amount, and the ingest's money-is-the-truth logic decides the line from
 * there.
 *
 * <p>A missing or unreadable fixture file is not an error here: the rules come back empty and
 * every line is matched in full, with a warning in the log. The Receive button must keep
 * working where the demo files are not on disk (a real IPPIS deployment, for example), and a
 * demo that silently lost its planted story is better than a Receive that refuses outright —
 * but only just, which is why the warning is loud.
 *
 * <p>The generated lines go through the same ingest as a manual upload
 * ({@code PayrollBatchServiceImpl.ingestRemittance}), so the same validation, ledger posting
 * and exceptions apply. Nothing here posts money.
 */
public final class DemoIppisSimulator {

  private static final Logger log = LoggerFactory.getLogger(DemoIppisSimulator.class);

  /**
   * The origin marker written on the audit record when a return was simulator-generated
   * (decision D11). The audit detail carries it; no database change was needed.
   */
  public static final String ORIGIN = "demo-ippis-simulator";

  private DemoIppisSimulator() {}

  /** One planted outcome from the fixture: what IPPIS did with one member's deduction. */
  private record Rule(long deductedAmountMinor, IppisDeduction.RemittanceStatus status, String reason) {}

  /**
   * The simulated return for a batch's instructed lines.
   *
   * <p>One line per instructed member, in the same order: a planted fixture outcome where the
   * fixture has one for that service number, matched in full everywhere else.
   */
  public static List<IppisDeduction.RemittanceLine> generateReturn(
      List<IppisDeduction.DeductionLine> instructed) {
    var rules = loadRules();
    var result = new ArrayList<IppisDeduction.RemittanceLine>(instructed.size());
    for (var line : instructed) {
      var rule = rules.get(line.serviceNo());
      if (rule == null) {
        result.add(new IppisDeduction.RemittanceLine(
            line.serviceNo(), line.amountMinor(), IppisDeduction.RemittanceStatus.MATCHED, null));
      } else {
        result.add(new IppisDeduction.RemittanceLine(
            line.serviceNo(), rule.deductedAmountMinor(), rule.status(), rule.reason()));
      }
    }
    return result;
  }

  /**
   * The planted (non-matched) outcomes from {@code demo/fixtures/remittance.csv}, keyed by
   * service number.
   *
   * <p>Only non-matched rows are rules. A matched row in the fixture says nothing a fallback
   * does not already say — matched in full at the instructed amount — so keeping it would only
   * pin the return to the fixture's amounts instead of the batch's.
   */
  static Map<String, Rule> loadRules() {
    var file = resolveRemittanceFile();
    if (file == null) {
      log.warn(
          "Demo IPPIS simulator: no demo/fixtures/remittance.csv found — every line will be "
              + "matched in full, including the planted Halima/Mariam outcomes. Run from the "
              + "repository checkout, or set csp.integrations.fixtures-dir.");
      return Map.of();
    }
    List<String> lines;
    try {
      lines = Files.readAllLines(file, StandardCharsets.UTF_8);
    } catch (IOException e) {
      log.warn(
          "Demo IPPIS simulator: could not read {} — every line will be matched in full: {}",
          file, e.getMessage());
      return Map.of();
    }
    if (lines.isEmpty()) {
      log.warn("Demo IPPIS simulator: {} is empty — every line will be matched in full.", file);
      return Map.of();
    }
    var header = DemoFixtures.parseLine(lines.getFirst(), file, 1);
    var expected = new String[] {"batch_id", "service_no", "deducted_amount", "status", "reason"};
    var headerOk = header.length == expected.length;
    for (int i = 0; headerOk && i < expected.length; i++) {
      headerOk = header[i].trim().equals(expected[i]);
    }
    if (!headerOk) {
      log.warn(
          "Demo IPPIS simulator: {} has unexpected columns — every line will be matched "
              + "in full.",
          file);
      return Map.of();
    }
    var rules = new HashMap<String, Rule>();
    for (int n = 1; n < lines.size(); n++) {
      if (lines.get(n).isBlank()) {
        continue;
      }
      String[] fields;
      try {
        fields = DemoFixtures.parseLine(lines.get(n), file, n + 1);
        if (fields.length != expected.length) {
          throw new IllegalStateException(
              "line %d has %d fields, expected %d".formatted(n + 1, fields.length, expected.length));
        }
        var status =
            IppisDeduction.RemittanceStatus.valueOf(fields[3].trim().toUpperCase());
        if (status == IppisDeduction.RemittanceStatus.MATCHED) {
          continue;
        }
        rules.put(
            fields[1],
            new Rule(
                DemoFixtures.nairaToKobo(fields[2]),
                status,
                fields[4].isBlank() ? null : fields[4]));
      } catch (RuntimeException e) {
        log.warn(
            "Demo IPPIS simulator: ignoring malformed line {} in {}: {}",
            n + 1, file, e.getMessage());
      }
    }
    log.info(
        "Demo IPPIS simulator: {} planted outcome(s) from {}: {}",
        rules.size(), file, rules.keySet());
    return rules;
  }

  /**
   * The fixture file, if the checkout layout can find it.
   *
   * <p>The same candidates the mock adapters use: the
   * {@code INTEGRATIONS_FIXTURES_DIR} environment variable (which sets
   * {@code csp.integrations.fixtures-dir}) wins when it is set, otherwise
   * {@code demo/fixtures} from the repository root or {@code ../demo/fixtures} from the
   * {@code api/} directory.
   */
  private static Path resolveRemittanceFile() {
    var configured = System.getenv("INTEGRATIONS_FIXTURES_DIR");
    List<Path> candidates =
        configured == null || configured.isBlank()
            ? List.of(Path.of("demo/fixtures"), Path.of("../demo/fixtures"))
            : List.of(Path.of(configured));
    for (var dir : candidates) {
      var file = dir.resolve("remittance.csv");
      if (Files.isRegularFile(file)) {
        return file.toAbsolutePath().normalize();
      }
    }
    return null;
  }
}
