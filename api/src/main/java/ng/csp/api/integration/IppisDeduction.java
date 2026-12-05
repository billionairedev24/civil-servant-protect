package ng.csp.api.integration;

import java.util.List;

/**
 * The IPPIS deduction — the monthly batch, and what came back.
 *
 * <p>Contributions are deducted at source on the monthly IPPIS payroll run and remitted in bulk.
 * There is no per-person debit and no real-time collection. The exchange is files, not calls: the
 * scheme submits one deduction instruction per MDA, IPPIS deducts before net pay, and a remittance
 * file says what was deducted per member and what was not, with reasons.
 *
 * <p>That asynchrony is the shape of this interface. {@link #submit} hands the instruction over;
 * {@link #readRemittance} reads back what IPPIS did with it, whenever the file has arrived. A
 * batch with no remittance yet is not an error — it is a file that has not been sent, which is
 * most of the month — so {@code readRemittance} returns an empty remittance rather than refusing.
 *
 * <p>Money is in kobo (minor units), end to end, like everywhere else in this codebase. The CSV
 * files carry naira; the adapters convert.
 */
public interface IppisDeduction {

  /** One line of a deduction instruction: one member, one month's contribution. */
  record DeductionLine(String serviceNo, String cspId, long amountMinor) {}

  /** The monthly instruction for one MDA, built from the mandate register. */
  record DeductionInstruction(
      String batchId, String payrollMonth, String mda, List<DeductionLine> lines) {}

  /** What IPPIS did with one instructed line. */
  enum RemittanceStatus {
    /** Deducted in full. */
    MATCHED,
    /** Deducted less than instructed; the shortfall goes to the exceptions queue. */
    PARTIAL,
    /** Not deducted at all; nothing is posted for this line. */
    REJECTED
  }

  /** One line of a remittance file. */
  record RemittanceLine(
      String serviceNo, long deductedAmountMinor, RemittanceStatus status, String reason) {}

  /** A remittance file: what was deducted, per member, for one batch. */
  record Remittance(String batchId, List<RemittanceLine> lines) {}

  /**
   * Submit a deduction instruction for IPPIS to deduct at source.
   *
   * <p>The instruction is validated, not applied: the deduction happens on the payroll run, and
   * the outcome arrives later as a remittance file. A service number IPPIS does not know is
   * refused here, so a bad batch is caught before it is sent rather than after.
   */
  void submit(DeductionInstruction instruction, String subject);

  /**
   * Read the remittance for a batch: what was deducted, per member.
   *
   * <p>An empty remittance means no remittance file has arrived for this batch yet. The ledger is
   * posted from the remittance, never from the instruction, so a month shows as received only
   * when this says so.
   */
  Remittance readRemittance(String batchId, String subject);
}
