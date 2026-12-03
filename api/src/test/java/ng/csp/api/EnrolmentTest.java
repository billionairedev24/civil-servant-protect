package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.auth.Role;
import ng.csp.api.auth.SessionUser;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.enrolment.EnrolmentService;
import ng.csp.api.enrolment.JoiningService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;

/**
 * Putting somebody on the scheme — on the back of their consent.
 *
 * <p>There is no back-office enrolment any more: an officer cannot type a name
 * and a NIN and produce a member. Joining is an invitation (a roster row),
 * the five-step flow in {@link JoiningService}, and enrolment on the back of
 * the consent record that flow produces. These tests are the record of that:
 * enrolment without a consent record is refused, a consent authorises one
 * mandate, and the member is enrolled from invited — never created here.
 *
 * <p>The NIN check lives in the joining flow, not here: the stub NIMC rejects
 * a NIN ending in zero, which is how the "no such person" branch stays
 * reachable without inventing a second stub. An enrolment flow whose failure
 * path has never run is a failure path nobody has seen.
 */
@SpringBootTest
@ActiveProfiles("test")
class EnrolmentTest {

  @Autowired EnrolmentService enrolment;
  @Autowired JoiningService joining;
  @Autowired Nin nin;
  @Autowired JdbcClient db;

  private UUID sponsorId;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of("integration_calls", "beneficiary_events", "beneficiaries", "users", "members",
            "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    sponsorId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES ('federal', 'Fed. Min. of Education', 'IPPIS', 'FEDERAL', 'payroll',
                        'CSP-114', 'IPPIS deduction code CSP-114', 28)
                RETURNING id
                """)
            .query(UUID.class)
            .single();
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  @Test
  @DisplayName("enrolling creates a mandate on the back of a consent, and cover from next month")
  void enrollingMakesAMember() {
    var enrolled = enrol("22233344455", "Ngozi Chidinma Bello", "+2348031234567");

    assertThat(enrolled.cspId()).matches("CSP-114-\\d{5}");
    assertThat(enrolled.tier()).isEqualTo("standard");
    // Not today. The first deduction comes off the next payroll run, and cover
    // that began before anybody paid for it is a claim window the record cannot
    // account for.
    assertThat(enrolled.inForceSince()).isEqualTo(LocalDate.now().withDayOfMonth(1).plusMonths(1));

    var status =
        db.sql("SELECT status::text FROM members WHERE id = :id")
            .param("id", enrolled.memberId())
            .query(String.class)
            .single();
    assertThat(status).isEqualTo("enrolled");

    // The mandate is the record of the deduction, and it names the consent
    // that authorised it — no consent, no mandate, no deduction.
    var mandate =
        db.sql(
                """
                SELECT tier_id, status::text, authorisation_ref IS NOT NULL
                  FROM mandates WHERE member_id = :id
                """)
            .param("id", enrolled.memberId())
            .query(
                (rs, n) ->
                    new Object[] {rs.getString(1), rs.getString(2), rs.getBoolean(3)})
            .single();
    assertThat((String) mandate[0]).isEqualTo("standard");
    assertThat((String) mandate[1]).isEqualTo("active");
    assertThat((Boolean) mandate[2]).isTrue();
  }

  @Test
  @DisplayName("the NIN is stored as a hash and a ciphertext, never in the clear")
  void ninIsNeverStoredInTheClear() {
    var enrolled = enrol("22233344455", "Ngozi Chidinma Bello", "+2348031234567");

    var row =
        db.sql(
                """
                SELECT encode(nin_hmac, 'hex') AS h, length(nin_ciphertext) AS c,
                       (nin_hmac::text LIKE '%22233344455%') AS leaked
                  FROM members WHERE id = :id
                """)
            .param("id", enrolled.memberId())
            .query((rs, n) -> new Object[] {rs.getString("h"), rs.getInt("c"), rs.getBoolean("leaked")})
            .single();

    assertThat((String) row[0]).hasSize(64);
    assertThat((Integer) row[1]).isGreaterThan(0);
    assertThat((Boolean) row[2]).isFalse();
  }

  @Test
  @DisplayName("enrolment without a consent record is refused")
  void enrolmentNeedsConsent() {
    var memberId =
        JoiningFixture.invite(
            db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
            "+2348031234567", sponsorId, "5512340", "GL 10");

    assertThatThrownBy(
            () -> enrolment.enrol(memberId, "standard", UUID.randomUUID(), List.of()))
        .hasMessageContaining("No consent record for this enrolment");

    // Nothing was made: no mandate, and the member is still just invited.
    assertThat(db.sql("SELECT count(*)::int FROM mandates").query(Integer.class).single())
        .isZero();
    assertThat(
            db.sql("SELECT status::text FROM members WHERE id = :id")
                .param("id", memberId)
                .query(String.class)
                .single())
        .isEqualTo("invited");
  }

  @Test
  @DisplayName("a consent record names one member, and enrols nobody else")
  void consentMustNameThisMember() {
    var first =
        JoiningFixture.invite(
            db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
            "+2348031234567", sponsorId, "5512340", "GL 10");
    var second =
        JoiningFixture.invite(
            db, nin, "22233344466", "Somebody Else Entirely", LocalDate.of(1990, 4, 12),
            "+2348039999999", sponsorId, "5512341", "GL 10");
    var othersConsent =
        joining.recordConsent(second, "standard", "one_time_code", "test:joining", null);

    assertThatThrownBy(
            () -> enrolment.enrol(first, "standard", othersConsent, List.of()))
        .hasMessageContaining("does not authorise a payroll deduction for this member");
  }

  @Test
  @DisplayName("a consent authorises one mandate, and a second enrolment on it is refused")
  void consentAuthorisesOneMandate() {
    var memberId =
        JoiningFixture.invite(
            db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
            "+2348031234567", sponsorId, "5512340", "GL 10");
    var consentId =
        joining.recordConsent(memberId, "standard", "one_time_code", "test:joining", null);
    enrolment.enrol(memberId, "standard", consentId, List.of());

    // Back to invited, so the only thing standing between this call and a
    // second mandate is the consent check itself. The enrolment date goes
    // with it: the table insists enrolled and having a date go together.
    db.sql("UPDATE members SET status = 'invited', enrolled_at = NULL WHERE id = :id")
        .param("id", memberId)
        .update();

    assertThatThrownBy(
            () -> enrolment.enrol(memberId, "standard", consentId, List.of()))
        .hasMessageContaining("already authorised a mandate")
        .hasMessageNotContaining("row-level scope");

    // And the scope survived the failure: this thread can still read.
    assertThat(db.sql("SELECT count(*)::int FROM members").query(Integer.class).single())
        .isEqualTo(1);
    assertThat(db.sql("SELECT count(*)::int FROM mandates").query(Integer.class).single())
        .isEqualTo(1);
  }

  @Test
  @DisplayName("an enrolled member cannot be enrolled again")
  void alreadyEnrolledIsRefused() {
    var enrolled = enrol("22233344455", "Ngozi Chidinma Bello", "+2348031234567");
    var consentId =
        joining.recordConsent(
            enrolled.memberId(), "standard", "one_time_code", "test:joining", null);

    assertThatThrownBy(
            () -> enrolment.enrol(enrolled.memberId(), "standard", consentId, List.of()))
        .hasMessageContaining("Only an invited member can be enrolled")
        .hasMessageContaining("enrolled");
  }

  @Test
  @DisplayName("the same person cannot be enrolled twice, even under a different service number")
  void oneNinIsOneMember() {
    enrol("22233344455", "Ngozi Chidinma Bello", "+2348031234567");

    // The NIN check runs before NIMC is even asked: the unique index would
    // catch it at the end, but by then a verification has been paid for.
    assertThatThrownBy(
            () ->
                enrolment.verifyIdentity(
                    "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12)))
        .hasMessageContaining("already on the scheme");

    // And the joining flow says the same thing: identify finds them enrolled.
    assertThat(joining.identify("5512340").status()).isEqualTo("enrolled");
  }

  @Test
  @DisplayName("NIMC not knowing the NIN sends the case to review, and enrols nobody")
  void anUnknownNinGoesToReview() {
    // The stub rejects a NIN ending in zero.
    var memberId =
        JoiningFixture.invite(
            db, nin, "22233344450", "Ghost Person", LocalDate.of(1990, 4, 12),
            "+2348031234567", sponsorId, "5512340", "GL 10");

    var resolved = joining.identify("22233344450");

    assertThat(resolved.needsReview()).isTrue();
    assertThat(resolved.reviewReason()).isEqualTo("nin_not_found");
    assertThat(
            db.sql("SELECT status::text FROM members WHERE id = :id")
                .param("id", memberId)
                .query(String.class)
                .single())
        .isEqualTo("invited");
    assertThat(db.sql("SELECT count(*)::int FROM mandates").query(Integer.class).single())
        .isZero();
  }

  @Test
  @DisplayName("beneficiaries named at enrolment must total 100%, and nobody is half-enrolled if not")
  void sharesMustTotalOneHundred() {
    var memberId =
        JoiningFixture.invite(
            db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
            "+2348031234567", sponsorId, "5512340", "GL 10");
    var consentId =
        joining.recordConsent(memberId, "standard", "one_time_code", "test:joining", null);

    assertThatThrownBy(
            () ->
                enrolment.enrol(
                    memberId,
                    "standard",
                    consentId,
                    List.of(
                        new EnrolmentService.NewBeneficiary("Chinedu Bello", "Spouse", null, 60),
                        new EnrolmentService.NewBeneficiary("Ada Bello", "Daughter", null, 30))))
        .hasMessageContaining("100%");

    // The member is not left half-made. A record with cover and no payees is one
    // somebody reconciles by hand at a claim, which is the worst possible time.
    assertThat(
            db.sql("SELECT status::text FROM members WHERE id = :id")
                .param("id", memberId)
                .query(String.class)
                .single())
        .isEqualTo("invited");
    assertThat(db.sql("SELECT count(*)::int FROM mandates").query(Integer.class).single())
        .isZero();
  }

  @Test
  @DisplayName("a payroll name written surname-first is still greeted by first name")
  void aSurnameFirstNameIsReadAsOne() {
    /*
     * "UMOH, BLESSING UCHE" is how half of these files write a name, and the
     * first and last words of it are "UMOH" and "UCHE". Somebody whose first
     * contact with the scheme is a text message addressed to "UMOH, UCHE" has
     * been told, accurately, that nobody read it.
     */
    assertThat(EnrolmentService.shortNameOf("UMOH, BLESSING UCHE")).isEqualTo("BLESSING UMOH");
    assertThat(EnrolmentService.shortNameOf("Adaeze Nkiru Okafor")).isEqualTo("Adaeze Okafor");
    assertThat(EnrolmentService.shortNameOf("Ngozi Bello")).isEqualTo("Ngozi Bello");
    // A trailing comma is a typo, not a surname. Fall back rather than greet
    // somebody by an empty string.
    assertThat(EnrolmentService.shortNameOf("Ngozi Bello,")).isEqualTo("Ngozi Bello,");
  }

  @Test
  @DisplayName("a service number held by two sponsors resolves to nobody, and goes to review")
  void oneServiceNumberIsOnePerson() {
    var otherSponsorId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES ('state', 'Lagos State Head of Service', 'Lagos State payroll', 'STATE',
                        'payroll', 'CSP-LA-07', 'Schedule CSP-LA-07', 26)
                RETURNING id
                """)
            .query(UUID.class)
            .single();
    JoiningFixture.invite(
        db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
        "+2348031234567", sponsorId, "5512340", "GL 10");
    JoiningFixture.invite(
        db, nin, "22233344466", "Somebody Else Entirely", LocalDate.of(1990, 4, 12),
        "+2348039999999", otherSponsorId, "5512340", "GL 10");

    /*
     * The unique index cannot catch this: the same number on two sponsors is
     * a payroll problem, not a duplicate row. The check exists so it is caught
     * with a reason and a queue, rather than a guess at which person this is.
     */
    var resolved = joining.identify("5512340");
    assertThat(resolved.needsReview()).isTrue();
    assertThat(resolved.reviewReason()).isEqualTo("no_match_service_no");
  }

  @Test
  @DisplayName("a declined member can join at the next enrolment window")
  void aDeclinedMemberCanRejoin() {
    var memberId =
        JoiningFixture.invite(
            db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
            "+2348031234567", sponsorId, "5512340", "GL 10");
    db.sql("UPDATE members SET status = 'declined' WHERE id = :id").param("id", memberId).update();
    var consentId =
        joining.recordConsent(memberId, "standard", "one_time_code", "test:joining", null);

    var enrolled = enrolment.enrol(memberId, "standard", consentId, List.of());

    assertThat(enrolled.cspId()).matches("CSP-114-\\d{5}");
    assertThat(
            db.sql("SELECT status::text FROM members WHERE id = :id")
                .param("id", memberId)
                .query(String.class)
                .single())
        .isEqualTo("enrolled");
  }

  @Test
  @DisplayName("identify, code, verify, consent, enrol — the five steps, end to end")
  void joiningEndToEnd() {
    JoiningFixture.invite(
        db, nin, "22233344455", "Ngozi Chidinma Bello", LocalDate.of(1990, 4, 12),
        "+2348031234567", sponsorId, "5512340", "GL 10");

    var resolved = joining.identify("5512340");
    assertThat(resolved.needsReview()).isFalse();
    assertThat(resolved.memberId()).isNotNull();
    assertThat(resolved.maskedPhone()).isEqualTo("+234 803 •• •• 567");

    var challenge = joining.sendCode(resolved.joiningId());
    // The test profile pins the code and echoes it: the only copy of a real
    // code is the one in the OTP store, for five minutes.
    assertThat(challenge.devCode()).isEqualTo("000000");

    var verified = joining.verifyCode(resolved.joiningId(), challenge.challengeId(), "000000");
    assertThat(verified.accessToken()).isNotBlank();
    assertThat(verified.memberId()).isEqualTo(resolved.memberId());

    var session =
        new SessionUser(verified.memberId(), Role.MEMBER, verified.memberId(), null, null);
    var preview = joining.consentPreview(resolved.joiningId(), session);
    assertThat(preview.recommendedTierId()).isEqualTo("standard");
    assertThat(preview.tiers()).hasSize(4);

    var consented = joining.consent(resolved.joiningId(), session, "standard");
    assertThat(consented.consentRecordId()).isNotNull();
    assertThat(consented.tierId()).isEqualTo("standard");

    var enrolled =
        joining.enrol(
            resolved.joiningId(), session, "standard", consented.consentRecordId(), List.of());
    assertThat(enrolled.cspId()).matches("CSP-114-\\d{5}");
    assertThat(enrolled.mandateId()).isNotNull();
    assertThat(
            db.sql("SELECT status::text FROM members WHERE id = :id")
                .param("id", enrolled.memberId())
                .query(String.class)
                .single())
        .isEqualTo("enrolled");
  }

  @Test
  @DisplayName("an enrolled member can verify again for a fresh session — consent still refuses them")
  void anEnrolledMemberCanVerifyAgain() {
    var enrolled = enrol("22233344455", "Ngozi Chidinma Bello", "+2348031234567");

    // Identify finds them enrolled, not invited — and that is not a refusal.
    // The verify step is the general member verification (B.1): a session
    // lasts minutes, so a member whose session has expired has to be able to
    // open a fresh one, or the app is unreachable after ten minutes.
    var resolved = joining.identify("5512340");
    assertThat(resolved.status()).isEqualTo("enrolled");
    assertThat(resolved.needsReview()).isFalse();

    var challenge = joining.sendCode(resolved.joiningId());
    assertThat(challenge.devCode()).isEqualTo("000000");

    var verified = joining.verifyCode(resolved.joiningId(), challenge.challengeId(), "000000");
    assertThat(verified.accessToken()).isNotBlank();
    assertThat(verified.memberId()).isEqualTo(enrolled.memberId());
    assertThat(verified.cspId()).isEqualTo(enrolled.cspId());

    // The joining steps are not general: consent still refuses somebody who
    // is already a member, so a returning member goes straight in and never
    // sees the consent screen.
    var session =
        new SessionUser(verified.memberId(), Role.MEMBER, verified.memberId(), null, null);
    assertThatThrownBy(() -> joining.consent(resolved.joiningId(), session, "standard"))
        .hasMessageContaining("already a member");
  }

  @Test
  @DisplayName("CSP-IDs count up within the sponsor's rail")
  void cspIdsAreSequentialWithinARail() {
    var first = enrol("22277700011", "Blessing Uche Umoh", "+2348036660001", "5512340");
    var second = enrol("22277700013", "Yusuf Garba Lawal", "+2348036660003", "5512341");

    // Sequential rather than random, because a payroll clerk reads these down a
    // telephone and a block of consecutive ids is what makes a mistyped one
    // obvious.
    assertThat(second.cspId()).isGreaterThan(first.cspId());
    assertThat(first.cspId()).startsWith("CSP-114-");
  }

  private EnrolmentService.Enrolled enrol(String ninRaw, String name, String msisdn) {
    return enrol(ninRaw, name, msisdn, "5512340");
  }

  private EnrolmentService.Enrolled enrol(
      String ninRaw, String name, String msisdn, String serviceNo) {
    return JoiningFixture.enrol(
        db, nin, joining, enrolment, ninRaw, name, LocalDate.of(1990, 4, 12), msisdn, sponsorId,
        serviceNo, "GL 10", "standard", List.of());
  }
}
