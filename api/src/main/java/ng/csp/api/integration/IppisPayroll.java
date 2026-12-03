package ng.csp.api.integration;

import java.time.LocalDate;
import java.util.Optional;

/**
 * The IPPIS payroll record — who a federal worker is, on the payroll.
 *
 * <p>IPPIS (OAGF) is the source for service number, name, grade, MDA, gross pay and the phone
 * number on record. There is no open IPPIS feed or self-serve API: access is a negotiated
 * OAGF/OHCSF agreement, so the real adapter is a file or agreed feed behind this interface, not
 * a call this codebase can guess at.
 *
 * <p>What comes back is deliberately narrow — the fields the joining flow needs to show a worker
 * their own record. A full payroll record is never pulled or stored: see the minimisation rule in
 * the design document (§9).
 *
 * <p>Money is in kobo (minor units), end to end, like everywhere else in this codebase.
 */
public interface IppisPayroll {

  /**
   * A payroll record, as IPPIS returns it. Read-only; never edited in this system.
   *
   * @param phone the phone number on the payroll record, or null when the payroll holds none
   * @param ninRef the tokenised NIN reference for this worker. A reference, never the raw
   *     11-digit NIN: the design stores no raw NIN anywhere (§4, §9).
   */
  record PayrollRecord(
      String serviceNo,
      String fullName,
      LocalDate dob,
      String grade,
      String mda,
      long grossPayMonthlyMinor,
      String phone,
      String ninRef) {}

  /**
   * The payroll record for a service number.
   *
   * <p>Empty when IPPIS holds no such service number — that is an answer (the case goes to the
   * manual-review queue), not an error.
   */
  Optional<PayrollRecord> findByServiceNo(String serviceNo, String subject);

  /**
   * The payroll record for a tokenised NIN reference.
   *
   * <p>Empty when no payroll record carries that reference.
   */
  Optional<PayrollRecord> findByNinRef(String ninRef, String subject);
}
