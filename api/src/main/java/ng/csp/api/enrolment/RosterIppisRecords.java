package ng.csp.api.enrolment;

import java.util.Optional;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.integration.IppisPayroll;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * The IPPIS payroll record, resolved from the invited roster — the interim adapter.
 *
 * <p>Active only where no real or mock IPPIS adapter is wired — {@code stub}
 * mode, which is the default and the mode the tests run in. In {@code mock}
 * mode the mock adapter reading {@code demo/fixtures/roster.csv} is the
 * {@link IppisPayroll} bean, and this one stays out of the way: two beans for
 * one interface would stop the application starting. Phase 0 replaces this
 * bean with the mock IPPIS adapter reading {@code demo/fixtures/roster.csv}
 * (§11, §12.3). The interface is the contract and does not change; only this
 * bean goes. Until then the roster is the members table itself: invitation
 * loads an MDA roster into members with status {@code invited}, and this bean
 * resolves against those rows.
 *
 * <p>Two things this bean cannot do, by design: it cannot supply gross pay
 * (the members table holds no pay figure — §10 keeps pay on the
 * SourceProfile, and the roster CSV is what supplies it), so it reports zero
 * there and the joining flow treats zero as "not held" rather than a pay
 * figure; and it resolves by service number only where the number is unique
 * — a number held by two sponsors resolves to nothing and goes to the review
 * queue.
 *
 * <p>The NIN reference is the hex of the HMAC the members table already
 * stores: the lookup takes the tokenised reference, never the number (§4.1).
 * A reference that is not hex at all — a vNIN token, for instance — cannot
 * match a stored HMAC and resolves to nothing rather than failing the query.
 */
@Component
@ConditionalOnProperty(name = "csp.integrations.mode", havingValue = "stub", matchIfMissing = true)
public class RosterIppisRecords implements IppisPayroll {

  private final JdbcClient db;
  private final Nin nin;

  public RosterIppisRecords(JdbcClient db, Nin nin) {
    this.db = db;
    this.nin = nin;
  }

  @Override
  public Optional<PayrollRecord> findByServiceNo(String serviceNo, String subject) {
    return RlsScope.runUnscoped(
        () -> {
          var rows =
              db.sql(
                      """
                      SELECT service_no, full_name, date_of_birth, grade, mda, msisdn,
                             encode(nin_hmac, 'hex') AS nin_ref
                        FROM members
                       WHERE service_no = :no
                      """)
                  .param("no", serviceNo)
                  .query((rs, n) -> toRecord(rs))
                  .list();
          // A service number is one person within one MDA. The same number on
          // two sponsors is a payroll problem, not a person to guess at — the
          // joining flow sends it to review.
          return rows.size() == 1 ? Optional.of(rows.getFirst()) : Optional.<PayrollRecord>empty();
        });
  }

  @Override
  public Optional<PayrollRecord> findByNinRef(String ninRef, String subject) {
    // The reference arrives in one of two forms and is normalised to the hex
    // HMAC before it touches the query: an 11-digit number is tokenised
    // here, a hex string already is one. Anything else — a vNIN token, for
    // instance — cannot match a stored HMAC and resolves to nothing rather
    // than failing the query.
    var hex = normaliseRef(ninRef);
    if (hex == null) {
      return Optional.empty();
    }
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT service_no, full_name, date_of_birth, grade, mda, msisdn,
                           encode(nin_hmac, 'hex') AS nin_ref
                      FROM members
                     WHERE nin_hmac = decode(:ref, 'hex')
                    """)
                .param("ref", hex)
                .query((rs, n) -> toRecord(rs))
                .optional());
  }

  private String normaliseRef(String ref) {
    if (ref == null || ref.isBlank()) {
      return null;
    }
    if (ref.matches("\\d{11}")) {
      var hmac = nin.hmac(ref);
      return hmac == null ? null : java.util.HexFormat.of().formatHex(hmac);
    }
    return ref.matches("[0-9a-fA-F]+") && ref.length() % 2 == 0 ? ref : null;
  }

  private static PayrollRecord toRecord(java.sql.ResultSet rs) throws java.sql.SQLException {
    return new PayrollRecord(
        rs.getString("service_no"),
        rs.getString("full_name"),
        rs.getObject("date_of_birth", java.time.LocalDate.class),
        rs.getString("grade"),
        rs.getString("mda"),
        // No pay figure on the roster row: zero means "not held", and the
        // joining flow shows contribution and benefit without a take-home
        // figure until the payroll record is connected.
        0L,
        rs.getString("msisdn"),
        rs.getString("nin_ref"));
  }
}
