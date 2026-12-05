package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
 * A benefit case's evidence.
 *
 * <p>The thing being guarded here is narrow and it is the whole point: <b>a benefit case does not
 * move to verification until the bytes are actually in the store.</b> Before this, the API wrote
 * down a filename and a storage key the caller made up, kept no file anywhere, and moved the case
 * along — so a benefit officer opened a death-benefit case whose certificate did not exist, and the
 * first person to find out was a bereaved family being asked for the document again.
 */
@SpringBootTest
@ActiveProfiles("test")
class EvidenceTest {

  @Autowired BenefitCaseService cases;
  @Autowired EnrolmentService enrolment;
  @Autowired JoiningService joining;
  @Autowired Nin nin;
  @Autowired Evidence evidence;
  @Autowired JdbcClient db;

  private SessionUser reporter;
  private SessionUser otherMember;
  private SessionUser officer;
  private String ref;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of("integration_calls", "benefit_case_documents", "benefit_case_stages", "benefit_cases",
            "beneficiary_events", "beneficiaries", "contributions", "collection_cycles",
            "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    var sponsorId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES ('federal', 'Fed. Min. of Health', 'IPPIS', 'FEDERAL', 'payroll',
                        'CSP-114', 'IPPIS deduction code CSP-114', 28)
                RETURNING id
                """)
            .query(UUID.class)
            .single();

    reporter = member(sponsorId, "22233344455", "Adaeze Nwosu", "+2348031234501", "5512341");
    otherMember = member(sponsorId, "22233344466", "Bello Sanusi", "+2348031234502", "5512342");
    officer =
        new SessionUser(
            db.sql(
                    """
                    INSERT INTO users (oidc_subject, full_name, role)
                    VALUES ('kc-officer', 'Grace Okon', 'officer') RETURNING id
                    """)
                .query(UUID.class)
                .single(),
            Role.ASSESSOR, null, null, null);

    /*
     * Opened under the reporter's own row-level scope, not the system one.
     *
     * That distinction is the whole reason this line is written this way. Every
     * other benefit-case test sets up under the system scope, and a member reporting
     * a death through the API failed outright — the sponsor's projection was
     * refused by a policy keyed on a sponsor the member session does not have
     * (see V11). A test that runs as root proves nothing about what a member
     * can do.
     */
    RlsScope.set(RlsScope.forMember(reporter.memberId()));
    ref = cases.open(reporter, "spouse", null, Map.of()).caseRef();
    RlsScope.set(RlsScope.system());
  }

  /** Runs work as the member really is: member-scoped, like a request from the app. */
  private <T> T asReporter(java.util.function.Supplier<T> work) {
    RlsScope.set(RlsScope.forMember(reporter.memberId()));
    try {
      return work.get();
    } finally {
      RlsScope.set(RlsScope.system());
    }
  }

  private SessionUser member(UUID sponsorId, String ninRaw, String name, String msisdn, String serviceNo) {
    var enrolled =
        JoiningFixture.enrol(
            db, nin, joining, enrolment, ninRaw, name, LocalDate.of(1970, 1, 1), msisdn,
            sponsorId, serviceNo, "GL 12", "standard", List.of());
    // A member holds no account: the session is the member, verified, not a
    // users row. The user id is the member id, as the verification token has it.
    return new SessionUser(enrolled.memberId(), Role.MEMBER, enrolled.memberId(), null, null);
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  private String firstRequiredDoc() {
    return db.sql(
            """
            SELECT doc_key FROM benefit_case_documents
             WHERE benefit_case_id = (SELECT id FROM benefit_cases WHERE case_ref = :ref)
             ORDER BY doc_key LIMIT 1
            """)
        .param("ref", ref)
        .query(String.class)
        .single();
  }

  private String stateOf(String docKey) {
    return db.sql(
            """
            SELECT state FROM benefit_case_documents
             WHERE doc_key = :k AND benefit_case_id = (SELECT id FROM benefit_cases WHERE case_ref = :ref)
            """)
        .param("k", docKey)
        .param("ref", ref)
        .query(String.class)
        .single();
  }

  private void uploadTo(Evidence.Upload upload, String content) {
    // Standing in for the browser's PUT. In local mode that request lands in
    // LocalEvidenceController, which calls exactly this.
    ((LocalEvidence) evidence)
        .write(upload.key(), new ByteArrayInputStream(content.getBytes(StandardCharsets.UTF_8)));
  }

  @Test
  @DisplayName("saying a document was uploaded does not make it uploaded")
  void confirmingWithoutTheBytesIsRefused() {
    var docKey = firstRequiredDoc();
    cases.beginUpload(reporter, ref, docKey, "certificate.pdf", "application/pdf", 4096);

    // The client asked for a URL and never used it — a dropped connection, a
    // cancelled upload, a URL that expired mid-transfer. Every one of those
    // ends here, and none of them may move the case on.
    assertThatThrownBy(() -> cases.attachDocument(reporter, ref, docKey))
        .hasMessageContaining("did not arrive");

    assertThat(stateOf(docKey)).isEqualTo("required");
    assertThat(caseState()).isEqualTo("reported");
  }

  @Test
  @DisplayName("confirming before asking for a URL is refused, and says which mistake it was")
  void confirmingBeforeBeginningIsRefused() {
    // Distinct from "that is not a document this case asks for": the client is
    // out of step rather than wrong about the case, and a message that
    // conflated the two would send somebody looking at the wrong thing.
    assertThatThrownBy(() -> cases.attachDocument(reporter, ref, firstRequiredDoc()))
        .hasMessageContaining("upload URL");
  }

  @Test
  @DisplayName("a document the case does not ask for cannot be uploaded against it")
  void onlyTheRequiredDocumentsAreAccepted() {
    assertThatThrownBy(
            () ->
                cases.beginUpload(
                    reporter, ref, "passport_photo", "me.jpg", "image/jpeg", 2048))
        .hasMessageContaining("not a document this case");
  }

  @Test
  @DisplayName("the storage key is the server's, and it is not the same twice")
  void keysAreServerChosenAndUnique() {
    var docKey = firstRequiredDoc();
    var first = cases.beginUpload(reporter, ref, docKey, "a.pdf", "application/pdf", 10);
    var second = cases.beginUpload(reporter, ref, docKey, "a.pdf", "application/pdf", 10);

    /*
     * A second attempt writes a new object rather than overwriting the first.
     * That is what object lock needs, and it is what stops different bytes from
     * appearing behind a key a benefit officer has already looked at.
     */
    assertThat(first.key()).isNotEqualTo(second.key());
    assertThat(second.key()).startsWith("benefit-cases/").endsWith(".pdf");
    assertThat(second.method()).isEqualTo("PUT");
    assertThat(second.expiresAt()).isAfter(java.time.Instant.now());
  }

  @Test
  @DisplayName("a key cannot walk out of the evidence directory")
  void keysCannotTraverse() {
    assertThatThrownBy(() -> evidence.read("../../etc/passwd"))
        .hasMessageContaining("not a document key");
  }

  @Test
  @DisplayName("uploading every required document moves the case to verification")
  void theCaseMovesOnWhenTheEvidenceIsThere() {
    var required =
        db.sql(
                """
                SELECT doc_key FROM benefit_case_documents
                 WHERE benefit_case_id = (SELECT id FROM benefit_cases WHERE case_ref = :ref) ORDER BY doc_key
                """)
            .param("ref", ref)
            .query(String.class)
            .list();
    assertThat(required).isNotEmpty();

    var outstanding = required.size();
    for (var docKey : required) {
      // Member-scoped throughout: attaching the last document moves the case
      // on, which writes the sponsor's projection again — the write that used
      // to be refused under exactly this scope.
      var upload =
          asReporter(
              () -> cases.beginUpload(reporter, ref, docKey, docKey + ".pdf", "application/pdf", 12));
      uploadTo(upload, "bytes for " + docKey);
      outstanding = asReporter(() -> cases.attachDocument(reporter, ref, docKey)).outstanding();
    }

    assertThat(outstanding).isZero();
    assertThat(caseState()).isEqualTo("verifying");
  }

  @Test
  @DisplayName("a benefit officer can read the certificate; another member cannot")
  void readingIsScopedToTheReporterAndTheOfficer() throws Exception {
    var docKey = firstRequiredDoc();
    var upload = cases.beginUpload(reporter, ref, docKey, "cert.pdf", "application/pdf", 9);
    uploadTo(upload, "certificate");
    cases.attachDocument(reporter, ref, docKey);

    // The benefit officer: deciding a case means looking at the document.
    try (var body = cases.document(officer, ref, docKey).body()) {
      assertThat(new String(body.readAllBytes(), StandardCharsets.UTF_8)).isEqualTo("certificate");
    }

    // The reporter: their own case, and the filename survives the round trip.
    var own = cases.document(reporter, ref, docKey);
    own.body().close();
    assertThat(own.filename()).isEqualTo("cert.pdf");

    /*
     * Anybody else: refused on the case's member, not on the reference. A
     * case reference is BEN-yyyy-nnnn and guessable, and "you have the
     * reference" is not a reason to be shown somebody's death certificate.
     */
    assertThatThrownBy(() -> cases.document(otherMember, ref, docKey))
        .hasMessageContaining("not yours");
  }

  @Test
  @DisplayName("a document nobody has uploaded is not readable, even by a benefit officer")
  void nothingToReadIsNotFound() {
    assertThatThrownBy(() -> cases.document(officer, ref, firstRequiredDoc()))
        .hasMessageContaining("has not been uploaded");
  }

  private String caseState() {
    return db.sql("SELECT status::text FROM benefit_cases WHERE case_ref = :ref")
        .param("ref", ref)
        .query(String.class)
        .single();
  }
}
