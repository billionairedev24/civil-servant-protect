package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.benefit.api.BenefitCaseService;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.enrolment.api.EnrolmentService;
import ng.csp.api.enrolment.api.JoiningService;
import ng.csp.api.evidence.Evidence;
import ng.csp.api.evidence.LocalEvidence;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;

/**
 * The benefit officer's side, under the benefit officer's own row-level scope.
 *
 * <p>That last clause is the point of this file. Benefit-case rules — who may decide, who may pay,
 * that the payer is not the decider, that the amount comes from the tier rules — are covered by
 * SeparationOfDutiesTest, which sets up as the system scope because it is testing the rules rather
 * than the visibility. So the queue endpoint was tested and returned an empty list to every real
 * benefit officer: it joins members for the name, and the members policy had no benefit-officer
 * clause. A 200, an empty queue, nothing in any log.
 *
 * <p>Everything here therefore runs through {@link #asBenefitOfficer}, which is what a request from
 * the console actually carries.
 */
@SpringBootTest
@ActiveProfiles("test")
class BenefitCaseTest {

  @Autowired BenefitCaseService cases;
  @Autowired EnrolmentService enrolment;
  @Autowired JoiningService joining;
  @Autowired Nin nin;
  @Autowired Evidence evidence;
  @Autowired JdbcClient db;

  private SessionUser reporter;
  private SessionUser benefitOfficer;
  private SessionUser operations;
  private String ref;
  private UUID sponsorId;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of("integration_calls", "benefit_case_documents", "benefit_case_stages", "benefit_cases",
            "beneficiary_events", "beneficiaries", "contributions", "collection_cycles",
            "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    sponsorId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES ('federal', 'Fed. Min. of Works', 'IPPIS', 'FEDERAL', 'payroll',
                        'CSP-114', 'IPPIS deduction code CSP-114', 28)
                RETURNING id
                """)
            .query(UUID.class)
            .single();

    var enrolled =
        JoiningFixture.enrol(
            db, nin, joining, enrolment, "22233344477", "Ifeoma Nwachukwu",
            LocalDate.of(1972, 5, 9), "+2348031234511", sponsorId, "5512399", "GL 13",
            "standard", List.of());
    // A member holds no account: the session is the member, verified, not a
    // users row. The user id is the member id, as the verification token has it.
    reporter = new SessionUser(enrolled.memberId(), Role.MEMBER, enrolled.memberId(), null, null);

    benefitOfficer =
        new SessionUser(
            userWithRole("kc-officer", "Grace Okon", "assessor"), Role.ASSESSOR, null, null, null);
    operations =
        new SessionUser(
            userWithRole("kc-ops", "CSP Operations", "csp_admin"), Role.CSP_ADMIN, null, null, null);

    RlsScope.set(RlsScope.forMember(enrolled.memberId()));
    ref = cases.open(reporter, "spouse", null, Map.of()).caseRef();
    for (var docKey : requiredDocs()) {
      var upload =
          cases.beginUpload(reporter, ref, docKey, docKey + ".pdf", "application/pdf", 9);
      ((LocalEvidence) evidence)
          .write(upload.key(), new ByteArrayInputStream("evidence".getBytes(StandardCharsets.UTF_8)));
      cases.attachDocument(reporter, ref, docKey);
    }
    RlsScope.set(RlsScope.system());
  }

  private UUID userWithRole(String subject, String name, String role) {
    return db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, role)
            VALUES (:sub, :n, CAST(:r AS user_role)) RETURNING id
            """)
        .param("sub", subject)
        .param("n", name)
        .param("r", role)
        .query(UUID.class)
        .single();
  }

  private List<String> requiredDocs() {
    return docsFor(ref);
  }

  private List<String> docsFor(String caseRef) {
    return db.sql(
            """
            SELECT doc_key FROM benefit_case_documents
             WHERE benefit_case_id = (SELECT id FROM benefit_cases WHERE case_ref = :ref) ORDER BY doc_key
            """)
        .param("ref", caseRef)
        .query(String.class)
        .list();
  }

  /** As the member's own session arrives. */
  private <T> T asMember(Supplier<T> work) {
    RlsScope.set(RlsScope.forMember(reporter.memberId()));
    try {
      return work.get();
    } finally {
      RlsScope.set(RlsScope.system());
    }
  }

  /** Upload every paper the case asks for, as the member would. */
  private void completeDocs(String caseRef) {
    RlsScope.set(RlsScope.forMember(reporter.memberId()));
    try {
      for (var docKey : docsFor(caseRef)) {
        var upload = cases.beginUpload(reporter, caseRef, docKey, docKey + ".pdf", "application/pdf", 9);
        ((LocalEvidence) evidence)
            .write(upload.key(), new ByteArrayInputStream("evidence".getBytes(StandardCharsets.UTF_8)));
        cases.attachDocument(reporter, caseRef, docKey);
      }
    } finally {
      RlsScope.set(RlsScope.system());
    }
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  /** As a request from the console arrives: benefit-officer role, benefit-officer scope. */
  private <T> T asBenefitOfficer(Supplier<T> work) {
    RlsScope.set(RlsScope.forBenefitOfficer());
    try {
      return work.get();
    } finally {
      RlsScope.set(RlsScope.system());
    }
  }

  /** As a sponsor's own console request arrives: their sponsor's scope. */
  private <T> T asSponsor(Supplier<T> work) {
    RlsScope.set(RlsScope.forSponsor(sponsorId));
    try {
      return work.get();
    } finally {
      RlsScope.set(RlsScope.system());
    }
  }

  /** Operations crosses sponsors by design; the permission set is what limits them. */
  private <T> T asOperations(Supplier<T> work) {
    RlsScope.set(RlsScope.system());
    return work.get();
  }

  @Test
  @DisplayName("the queue a benefit officer actually sees is not empty")
  void theQueueIsVisibleToABenefitOfficer() {
    var queue = asBenefitOfficer(() -> cases.queue());

    /*
     * The assertion that matters is that this list has anything in it at all.
     * The queue reads benefit cases joined to members, and a benefit officer could read the
     * first and not the second — so every case in the scheme fell out of the
     * join and the console showed an empty queue while the cases sat there.
     *
     * One case, not two: a death benefit is a single case. There is no funeral
     * advance opened beside it any more.
     */
    assertThat(queue).hasSize(1);
    var death = queue.stream().filter(q -> q.ref().equals(ref)).findFirst().orElseThrow();
    assertThat(death.memberName()).isEqualTo("Ifeoma Nwachukwu");
    assertThat(death.cspId()).startsWith("CSP-114-");
    assertThat(death.status()).isEqualTo("verifying");
  }

  @Test
  @DisplayName("a benefit officer reads any case's detail and its evidence, under their own scope")
  void theDetailAndTheEvidenceAreReadable() {
    var detail = asBenefitOfficer(() -> cases.byRef(benefitOfficer, ref));
    assertThat(detail.status()).isEqualTo("verifying");
    assertThat(detail.documents()).isNotEmpty().allMatch(d -> d.state().equals("received"));

    var doc = asBenefitOfficer(() -> cases.document(benefitOfficer, ref, "death_certificate"));
    assertThat(doc.filename()).isEqualTo("death_certificate.pdf");
  }

  @Test
  @DisplayName("approve then pay, each under the scope the role really has")
  void approveThenPay() {
    var status = asBenefitOfficer(() -> cases.decide(benefitOfficer, ref, "approve", "Certificate checked", null));
    assertThat(status).isEqualTo("approved");

    var paid = asOperations(() -> cases.pay(operations, ref, "058", "0123456789"));
    assertThat(paid.status()).isEqualTo("paid");
    // The family benefit for the standard tier: ₦5,000,000. The officer does
    // not set it — the tier rules do.
    assertThat(paid.amountMinor()).isEqualTo(500_000_000L);
    // The bank's name for the account, not the one anybody typed — that is what
    // catches a transposed digit.
    assertThat(paid.accountName()).isNotBlank();

    // And it leaves the queue, which is what stops it being worked twice.
    assertThat(asBenefitOfficer(() -> cases.queue()).stream().map(BenefitCaseService.QueueItem::ref))
        .doesNotContain(ref);
  }

  @Test
  @DisplayName("an approval for any amount but the tier's is refused before it reaches the trail")
  void anApprovalTakesTheTierAmount() {
    assertThatThrownBy(() -> asBenefitOfficer(() -> cases.decide(benefitOfficer, ref, "approve", "Looks fine", 500_000_00L)))
        .hasMessageContaining("comes from the tier rules");

    assertThat(asBenefitOfficer(() -> cases.byRef(benefitOfficer, ref)).status()).isEqualTo("verifying");
  }

  @Test
  @DisplayName("a declined case cannot be paid")
  void aDeclinedCaseCannotBePaid() {
    var status = asBenefitOfficer(() -> cases.decide(benefitOfficer, ref, "decline", "Membership was not active", null));
    assertThat(status).isEqualTo("declined");

    assertThatThrownBy(() -> asOperations(() -> cases.pay(operations, ref, "058", "0123456789")))
        .hasMessageContaining("Only an approved benefit case can be paid");

    // Declined is decided, so it leaves the queue the same way a paid case
    // does — otherwise it sits in the assessor's queue and on the sponsor's
    // open list wearing a Declined badge.
    assertThat(asBenefitOfficer(() -> cases.queue()).stream().map(BenefitCaseService.QueueItem::ref))
        .doesNotContain(ref);
    assertThat(asSponsor(() -> cases.forSponsor(sponsorId)).cases().stream()
            .map(BenefitCaseService.SponsorCase::ref))
        .doesNotContain(ref);
  }

  @Test
  @DisplayName("a paid case cannot be paid again")
  void aPaidCaseCannotBePaidAgain() {
    asBenefitOfficer(() -> cases.decide(benefitOfficer, ref, "approve", "Certificate checked", null));
    asOperations(() -> cases.pay(operations, ref, "058", "0123456789"));

    assertThatThrownBy(() -> asOperations(() -> cases.pay(operations, ref, "058", "0123456789")))
        .hasMessageContaining("already been paid");
  }

  @Test
  @DisplayName("a benefit officer sees members with benefit cases, and nobody else")
  void theRosterIsNotTheBenefitOfficersToRead() {
    // Somebody with no case: enrolled, on the same rail, and none of a
    // benefit officer's business.
    var sponsorId =
        db.sql("SELECT id FROM sponsors LIMIT 1").query(UUID.class).single();
    JoiningFixture.enrol(
        db, nin, joining, enrolment, "22233344488", "Sunday Adeyemi",
        LocalDate.of(1980, 2, 2), "+2348031234512", sponsorId, "5512400", "GL 09",
        "standard", List.of());

    var visible =
        asBenefitOfficer(
            () ->
                db.sql("SELECT display_name FROM members ORDER BY display_name")
                    .query(String.class)
                    .list());

    assertThat(visible).containsExactly("Ifeoma Nwachukwu");
  }

  // ── Kinds ────────────────────────────────────────────────────────────────

  @Test
  @DisplayName("each kind asks for its own papers, and a road accident asks for the police report")
  void eachKindAsksForItsOwnPapers() {
    var accident =
        asMember(() -> cases.open(reporter, "self", null, Map.of("road_accident", true), "accident"));
    assertThat(accident.requiredDocs())
        .containsExactlyInAnyOrder(
            "hospital_report", "police_report", "medical_bills", "claimant_id", "member_id_card");

    var plainAccident = asMember(() -> cases.open(reporter, "self", null, Map.of(), "accident"));
    assertThat(plainAccident.requiredDocs())
        .containsExactlyInAnyOrder("hospital_report", "medical_bills", "claimant_id", "member_id_card");

    var sickness = asMember(() -> cases.open(reporter, "self", null, Map.of(), "sickness"));
    assertThat(sickness.requiredDocs())
        .containsExactlyInAnyOrder("medical_report", "admission_records", "claimant_id", "member_id_card");

    var disability = asMember(() -> cases.open(reporter, "self", null, Map.of(), "disability"));
    assertThat(disability.requiredDocs())
        .containsExactlyInAnyOrder("disability_report", "claimant_id", "member_id_card");

    var advance = asMember(() -> cases.open(reporter, "spouse", null, Map.of(), "funeral_advance"));
    assertThat(advance.requiredDocs())
        .containsExactlyInAnyOrder("death_notification", "claimant_id", "member_id_card");
  }

  @Test
  @DisplayName("an accident approval pays the accident amount for the tier, not the family benefit")
  void anAccidentApprovalPaysTheAccidentAmount() {
    var opened = asMember(() -> cases.open(reporter, "self", null, Map.of(), "accident"));
    completeDocs(opened.caseRef());

    var status =
        asBenefitOfficer(
            () -> cases.decide(benefitOfficer, opened.caseRef(), "approve", "Hospital report checked", null));
    assertThat(status).isEqualTo("approved");

    var detail = asBenefitOfficer(() -> cases.byRef(benefitOfficer, opened.caseRef()));
    assertThat(detail.kind()).isEqualTo("accident");
    // The accident lump sum for the standard tier: ₦500,000 — not the
    // ₦5,000,000 family benefit.
    assertThat(detail.tierAmountMinor()).isEqualTo(50_000_000L);
    assertThat(detail.amountMinor()).isEqualTo(50_000_000L);
    assertThat(detail.funeralAdvanceMinor()).isZero();
  }

  @Test
  @DisplayName("a death approval deducts a funeral advance already paid to the family")
  void aDeathApprovalDeductsAPaidFuneralAdvance() {
    var advance = asMember(() -> cases.open(reporter, "spouse", null, Map.of(), "funeral_advance"));
    completeDocs(advance.caseRef());
    asBenefitOfficer(
        () -> cases.decide(benefitOfficer, advance.caseRef(), "approve", "Notification verified", null));
    var paid = asOperations(() -> cases.pay(operations, advance.caseRef(), "058", "0123456789"));
    // The flat funeral advance, whatever the tier.
    assertThat(paid.amountMinor()).isEqualTo(25_000_000L);

    // The death case from the fixture is the same member's: ₦5,000,000
    // family benefit less the ₦250,000 already paid.
    var status =
        asBenefitOfficer(() -> cases.decide(benefitOfficer, ref, "approve", "Certificate checked", null));
    assertThat(status).isEqualTo("approved");
    var detail = asBenefitOfficer(() -> cases.byRef(benefitOfficer, ref));
    assertThat(detail.tierAmountMinor()).isEqualTo(500_000_000L);
    assertThat(detail.funeralAdvanceMinor()).isEqualTo(25_000_000L);
    assertThat(detail.amountMinor()).isEqualTo(475_000_000L);
  }

  @Test
  @DisplayName("an approval refuses a membership that is no longer active")
  void anApprovalRefusesAnExitedMember() {
    // Both V17 CHECKs: exited needs an exit date, and not-enrolled needs no
    // enrolment date.
    db.sql(
            """
            UPDATE members SET status = 'exited', enrolled_at = NULL, exited_at = CURRENT_DATE
             WHERE id = :m
            """)
        .param("m", reporter.memberId())
        .update();

    assertThatThrownBy(
            () ->
                asBenefitOfficer(
                    () -> cases.decide(benefitOfficer, ref, "approve", "Certificate checked", null)))
        .hasMessageContaining("not active");
  }

  @Test
  @DisplayName("an approval refuses a member whose contributions are not current")
  void anApprovalRefusesStaleContributions() {
    var stale = LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1).minusMonths(4);
    db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", stale).query(String.class).single();
    db.sql(
            """
            INSERT INTO contributions (member_id, period, amount_minor, source, status, received_at)
            VALUES (:m, :p, 250000, 'payroll', 'confirmed', now())
            """)
        .param("m", reporter.memberId())
        .param("p", stale)
        .update();

    assertThatThrownBy(
            () ->
                asBenefitOfficer(
                    () -> cases.decide(benefitOfficer, ref, "approve", "Certificate checked", null)))
        .hasMessageContaining("contributions are current");
  }
}
