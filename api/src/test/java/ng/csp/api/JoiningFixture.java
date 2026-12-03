package ng.csp.api;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.enrolment.EnrolmentService;
import ng.csp.api.enrolment.JoiningService;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Enrol a member the way the product does now.
 *
 * <p>The old nine-argument {@code enrol} — an officer typing a name and a NIN
 * and a member appearing — is gone. Joining is an invitation (a roster row),
 * a consent record, and then enrolment on the back of that consent. Tests
 * that need an enrolled member go through the same three steps, so the
 * helper is the one place that knows what a roster load writes.
 *
 * <p>The invited row carries the NIN the only two ways it may be stored — an
 * HMAC to match on and ciphertext to re-transmit — never in the clear. The
 * consent is recorded as {@code one_time_code}, the way the self-service
 * flow records it, with the scope always the full three. Nothing here calls
 * NIMC: the NIN check belongs to the joining flow (identify), not to
 * enrolment, so a helper that verified it would be testing the wrong step.
 */
final class JoiningFixture {

  private JoiningFixture() {}

  /** The roster row for one worker: invited, nothing else decided yet. */
  static UUID invite(
      JdbcClient db,
      Nin nin,
      String ninRaw,
      String name,
      LocalDate dateOfBirth,
      String msisdn,
      UUID sponsorId,
      String serviceNo,
      String grade) {
    return RlsScope.runUnscoped(
        () -> {
          var mda =
              db.sql("SELECT name FROM sponsors WHERE id = :id")
                  .param("id", sponsorId)
                  .query(String.class)
                  .single();
          return db.sql(
                      """
                      INSERT INTO members
                        (sponsor_id, service_no, full_name, display_name, date_of_birth,
                         grade, msisdn, mda, status, nin_hmac, nin_ciphertext)
                      VALUES (:sp, :svc, :full, :full, :dob, :grade, :msisdn, :mda,
                              'invited', :hmac, :cipher)
                      RETURNING id
                      """)
                  .param("sp", sponsorId)
                  .param("svc", serviceNo)
                  .param("full", name)
                  .param("dob", dateOfBirth)
                  .param("grade", grade)
                  .param("msisdn", msisdn)
                  .param("mda", mda)
                  .param("hmac", nin.hmac(ninRaw))
                  .param("cipher", nin.encrypt(ninRaw))
                  .query(UUID.class)
                  .single();
        });
  }

  /** Invite, consent, enrol — the whole joining path, without the screens. */
  static EnrolmentService.Enrolled enrol(
      JdbcClient db,
      Nin nin,
      JoiningService joining,
      EnrolmentService enrolment,
      String ninRaw,
      String name,
      LocalDate dateOfBirth,
      String msisdn,
      UUID sponsorId,
      String serviceNo,
      String grade,
      String tier,
      List<EnrolmentService.NewBeneficiary> beneficiaries) {
    return RlsScope.runUnscoped(
        () -> {
          var memberId =
              invite(db, nin, ninRaw, name, dateOfBirth, msisdn, sponsorId, serviceNo, grade);
          var consentId =
              joining.recordConsent(memberId, tier, "one_time_code", "test:joining", null);
          return enrolment.enrol(memberId, tier, consentId, beneficiaries);
        });
  }
}
