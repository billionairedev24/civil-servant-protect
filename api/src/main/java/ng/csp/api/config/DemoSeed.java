package ng.csp.api.config;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import ng.csp.api.domain.Money;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import ng.csp.api.domain.Nin;
import ng.csp.api.evidence.Evidence;
import ng.csp.api.integration.DemoFixtures;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Seeds the demo. Active only under the {@code seed} profile.
 *
 * <p>These are the same figures the UI fixtures use — Adaeze Okafor, CSP-114-88214, 14 months paid,
 * Chinedu 60 / Ngozi 40 / Emeka 0 — so that pointing the apps at the API changes where the data
 * comes from and nothing a demo would notice.
 *
 * <p>Idempotent: it truncates the demo tables and rewrites them, so it can be run against a database
 * that already has a previous run in it. TRUNCATE rather than DELETE because the append-only
 * triggers are row-level and fire on DELETE, which is exactly what they are there to stop.
 */
@Component
@Profile("seed")
public class DemoSeed implements CommandLineRunner {

  private static final Logger log = LoggerFactory.getLogger(DemoSeed.class);

  /*
   * Subjects for the console accounts.
   *
   * These are the `sub` values an environment-configured console account must
   * carry to land on the seeded officer (see AuthServerProperties). The
   * authorization server owns the identity, this table owns the sponsor scope,
   * and the subject is the only thing that joins them. Change one and you must
   * change the other.
   */
  private static final String SUBJECT_AMINA = "11111111-0000-4000-8000-000000000001";
  private static final String SUBJECT_MUSA = "11111111-0000-4000-8000-000000000002";
  private static final String SUBJECT_NGOZI = "11111111-0000-4000-8000-000000000003";
  private static final String SUBJECT_IBRAHIM = "11111111-0000-4000-8000-000000000004";
  private static final String SUBJECT_ASSESSOR = "11111111-0000-4000-8000-000000000005";
  private static final String SUBJECT_OPS = "11111111-0000-4000-8000-000000000006";

  /*
   * Chiamaka Ngozi Eze — the declined case in demo/fixtures/README.md. The
   * rest of the roster is invited; she is recorded as declined, not chased.
   */
  private static final String DECLINED_SERVICE_NO = "5512019";

  /*
   * Chinedu Emeka Obi — the joining-demo member in DEMO.md step 2. He stays
   * invited, with no mandate and no deduction, so the five-step Join flow
   * has a plain happy path. Do not enrol him: Adaeze Okafor (5512001) is
   * the enrolled demo member, and the Join flow refuses her at consent.
   */
  private static final String JOIN_DEMO_SERVICE_NO = "5512002";

  private static final long PREMIUM = Money.PREMIUM_STANDARD;

  /**
   * The one sponsor: a single federal MDA (§1, §12.1).
   *
   * <p>Federal Ministry of Works — the demo MDA in {@code demo/fixtures/roster.csv}, fifty
   * fictional members across grades GL01–GL17. The counts are the roster's own arithmetic:
   * 50 people, 46 of them on the deduction file — the declined member, the member with no
   * phone, the name-mismatch member in the review queue, and the joining-demo member hold
   * no mandate yet — 44 of those credited, the gap being the partial and rejected lines
   * in the remittance file. Every screen that counts gets the same answer because it is
   * counting the same rows.
   */
  private record SponsorSeed(
      String type, String name, String shortName, String tag,
      String method, String code, String label, int day,
      int roster, int scheduled, int credited) {}

  private static final SponsorSeed SPONSOR =
      new SponsorSeed("federal", "Federal Ministry of Works", "IPPIS", "FEDERAL",
          "payroll", "CSP-114", "IPPIS deduction code CSP-114 · OAGF approved", 28,
          50, 46, 44);

  /** The roster row the canonical demo member is: Adaeze Nkiru Okafor, service 5512001. */
  private static final String ADAEZE_SERVICE_NO = "5512001";

  /** The roster row whose NIN spells the name differently: Mohammed/Muhammad. */
  private static final String MISMATCH_SERVICE_NO = "5512007";

  /** Enrolled members with no beneficiary named — the chase list on the console. */
  private static final List<String> WITHOUT_BENEFICIARY_SERVICE_NOS =
      List.of("5512048", "5512049", "5512050");

  private final JdbcClient db;
  private final Nin nin;
  private final CspProperties props;
  private final Evidence evidence;

  public DemoSeed(JdbcClient db, Nin nin, CspProperties props, Evidence evidence) {
    this.db = db;
    this.nin = nin;
    this.props = props;
    this.evidence = evidence;
  }

  @Override
  @Transactional
  public void run(String... args) {
    // The seeder writes across every sponsor, so it is explicitly unscoped
    // rather than fighting the row-level policies it is populating.
    db.sql("SET LOCAL csp.unscoped = 'on'").update();

    for (var table :
        List.of("audit_log", "reconciliation_exceptions", "schedule_batches", "benefit_case_documents",
            "benefit_case_stages", "benefit_cases", "beneficiary_events", "beneficiaries", "dependants",
            "contributions", "collection_cycles", "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    var sponsorId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES (CAST(:t AS sponsor_type), :n, :sn, :tag,
                        CAST(:m AS collection_method), :code, :label, :day)
                RETURNING id
                """)
            .param("t", SPONSOR.type()).param("n", SPONSOR.name()).param("sn", SPONSOR.shortName())
            .param("tag", SPONSOR.tag()).param("m", SPONSOR.method()).param("code", SPONSOR.code())
            .param("label", SPONSOR.label()).param("day", SPONSOR.day())
            .query(UUID.class)
            .single();

    var periods = periods(14);
    var inForce = periods.getFirst();

    /*
     * The fifty fictional members (§12.1), straight from the roster file the
     * mock IPPIS adapter reads — so the joining flow resolves the same people
     * the seed created, by the same service numbers and the same NIN
     * references. The planted cases carry their own states: the declined
     * member is recorded declined, not chased; the member with no phone, the
     * name-mismatch member, and the joining-demo member stay invited, with
     * no CSP-ID and no tier yet — both are issued at enrolment. The other
     * forty-six are enrolled, and the first of them is the canonical demo
     * member, Adaeze Okafor.
     *
     * Members hold no accounts, so there is no users row for any of these —
     * a member verifies with a one-time code to the phone on record and holds
     * a session for minutes.
     */
    var memberIds = new java.util.HashMap<String, UUID>();
    for (var row : new DemoFixtures(resolveFixturesDir()).roster()) {
      var declined = DECLINED_SERVICE_NO.equals(row.serviceNo());
      var mismatch = MISMATCH_SERVICE_NO.equals(row.serviceNo());
      var joinDemo = JOIN_DEMO_SERVICE_NO.equals(row.serviceNo());
      var enrolled = !declined && !mismatch && !joinDemo && row.phone() != null;
      var status = declined ? "declined" : enrolled ? "enrolled" : "invited";
      // CSP-114-88214 for Adaeze, CSP-114-<last five of the service number>
      // for the rest — the members table constrains the shape.
      var cspId =
          enrolled
              ? ADAEZE_SERVICE_NO.equals(row.serviceNo())
                  ? "CSP-114-88214"
                  : "CSP-114-" + row.serviceNo().substring(row.serviceNo().length() - 5)
              : null;
      var id =
          db.sql(
                  """
                  INSERT INTO members
                    (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth,
                     grade, msisdn, tier, member_since, status, enrolled_at, mda, nin_hmac)
                  VALUES (:csp, :sp, :svc, :full, :name, :dob,
                          :grade, :msisdn, 'standard', :since,
                          CAST(:status AS member_status), :since, :mda, :hmac)
                  RETURNING id
                  """)
              .param("csp", cspId).param("sp", sponsorId).param("svc", row.serviceNo())
              .param("full", row.fullName()).param("name", displayName(row.fullName()))
              .param("dob", row.dob()).param("grade", row.grade()).param("msisdn", row.phone())
              .param("since", enrolled ? inForce : null)
              .param("status", status).param("mda", row.mda())
              .param("hmac", nin.hmac(row.ninRef()))
              .query(UUID.class)
              .single();
      memberIds.put(row.serviceNo(), id);
    }

    /*
     * The console roles, so a demo can sign in as each and see the difference
     * rather than being told about it.
     *
     * Keyed by `oidc_subject` and not by a phone number, because the console
     * door is the authorization server — an OTP sign-in is refused for these
     * roles on purpose (see AuthService: the query filters to member and
     * next_of_kin, so a preparer cannot skip the console sign-in by asking for
     * an SMS). The subjects match the `sub` values of the environment-configured
     * console accounts. Without that pinning the server mints a subject that
     * matches nothing, resolveOidcUser finds nobody, and the first sign-in
     * silently creates a *second* Amina Bello alongside this one.
     */
    /*
     * `lastSeenDaysAgo` is part of the story, not decoration. An account nobody
     * has ever used is the one an administrator should be looking at on the
     * settings screen — and with every account showing "never signed in", which
     * is what this seed produced, that signal says nothing at all. Three people
     * who use this console and one who has never opened it is the shape of a
     * real ministry.
     */
    record Staff(String subject, String name, String email, String role, Integer lastSeenDaysAgo) {}
    for (var s :
        List.of(
            new Staff(SUBJECT_AMINA, "Amina Bello", "a.bello@works.gov.ng", "sponsor_preparer", 0),
            new Staff(SUBJECT_MUSA, "Musa Danjuma", "m.danjuma@works.gov.ng", "sponsor_approver", 2),
            new Staff(SUBJECT_NGOZI, "Ngozi Eze", "n.eze@works.gov.ng", "sponsor_viewer", 23),
            new Staff(SUBJECT_IBRAHIM, "Ibrahim Sule", "i.sule@works.gov.ng", "sponsor_admin", null))) {
      db.sql(
              """
              INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id, last_seen_at)
              VALUES (:s, :n, :e, CAST(:r AS user_role), :sp,
                      CASE WHEN CAST(:days AS int) IS NULL THEN NULL
                           ELSE now() - make_interval(days => CAST(:days AS int)) END)
              """)
          .param("s", s.subject()).param("n", s.name()).param("e", s.email())
          .param("r", s.role()).param("sp", sponsorId)
          .param("days", s.lastSeenDaysAgo())
          .update();
    }
    // No sponsor_id: a benefit officer reads benefit cases across MDAs and CSP operations
    // administers the scheme itself. Scoping either to one MDA would be wrong.
    db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, email, role) VALUES
              (:assessor, 'A. Bello', 'assessor@csp.ng', 'assessor'),
              (:ops, 'CSP Operations', 'ops@csp.ng', 'csp_admin')
            """)
        .param("assessor", SUBJECT_ASSESSOR)
        .param("ops", SUBJECT_OPS)
        .update();

    var adaeze = memberIds.get(ADAEZE_SERVICE_NO);
    seedBeneficiaries(adaeze);
    seedOtherBeneficiaries(sponsorId);
    seedLedger(sponsorId, periods);
    seedBenefitCase(adaeze);

    log.info("seeded 1 sponsor, {} members", memberIds.size());
    log.info("  member app — verify with a one-time code to the phone on record:");
    log.info("    +234 803 100 0001   Adaeze Okafor (federal payroll)");
    log.info("  joining — the planted cases (demo/fixtures/README.md):");
    log.info("    Chinedu Emeka Obi, service 5512002 (invited — the joining-demo member, DEMO.md step 2)");
    log.info("    Mohammed Abdullahi Bello, service 5512007 (invited — name mismatch goes to review)");
    log.info("    Chiamaka Ngozi Eze, service 5512019 (declined — recorded, not chased)");
    log.info("    Hauwa Abdullahi Musa, service 5512031 (invited, no phone on record — HR-assisted)");
    log.info("  console — sign in with an environment-configured account (see SETUP.md):");
    log.info("    Amina Bello    preparer");
    log.info("    Musa Danjuma   approver");
    log.info("    Ngozi Eze      viewer");
    log.info("    Ibrahim Sule   admin");
    log.info("    A. Bello       benefit officer");
    log.info("    CSP Operations csp_admin");
  }

  /**
   * Where the fixture files live, for the seed's read of the roster.
   *
   * <p>The same candidates the mock adapter tries: {@code demo/fixtures} from
   * the repository root, {@code ../demo/fixtures} from the {@code api/}
   * directory, which is where the API runs. The fixtures directory on
   * {@code CspProperties} belongs to the mock adapter's configuration, which
   * is Phase 0's — this stays a plain directory search until that lands.
   */
  private static Path resolveFixturesDir() {
    for (var candidate : List.of(Path.of("demo/fixtures"), Path.of("../demo/fixtures"))) {
      if (Files.isDirectory(candidate)) {
        return candidate.toAbsolutePath().normalize();
      }
    }
    throw new IllegalStateException(
        "csp.integrations.mode is 'mock' but no demo fixtures directory was found. Tried: "
            + "demo/fixtures, ../demo/fixtures. Run from the repository checkout.");
  }

  /**
   * Chinedu 60 / Ngozi 40 / Emeka 0 — including the named-but-unshared third person.
   *
   * <p>Only the spouse carries a NIN. The two children are minors and a minor does not have one, so
   * they are on file with a birth certificate instead — which is why {@code ninOnFile} is a per-row
   * fact and not a property of the member. The screens say "NIN on file" or "Birth cert. on file"
   * off the back of it, and seeding nobody a NIN made an adult look like a child.
   *
   * <p>The number itself is stored the only way it may be: an HMAC to match on. Never in the
   * clear, and never returned by the API.
   */
  private void seedBeneficiaries(UUID memberId) {
    record Bene(String name, String relation, String msisdn, String nin, int share) {}
    var people =
        List.of(
            new Bene("Chinedu Okafor", "Spouse", "+2348030000118", "22233344455", 60),
            new Bene("Ngozi Okafor", "Daughter", "+2348060000903", null, 40),
            new Bene("Emeka Okafor", "Son", null, null, 0));
    for (int i = 0; i < people.size(); i++) {
      var p = people.get(i);
      db.sql(
              """
              INSERT INTO beneficiaries
                (member_id, full_name, relation, msisdn, nin_hmac, share_pct, position)
              VALUES (:m, :n, :r, :msisdn, :ninHmac, :s, :pos)
              """)
          .param("m", memberId).param("n", p.name()).param("r", p.relation())
          .param("msisdn", p.msisdn())
          .param("ninHmac", p.nin() == null ? null : nin.hmac(p.nin()))
          .param("s", p.share()).param("pos", i)
          .update();
    }
    // Dated back so the demo's "last confirmed 14 months ago" nudge is true.
    db.sql(
            """
            INSERT INTO beneficiary_events (member_id, action, created_at)
            VALUES (:m, 'confirmed', now() - interval '14 months')
            """)
        .param("m", memberId)
        .update();

    db.sql(
            """
            INSERT INTO dependants
              (member_id, full_name, relation, date_of_birth)
            VALUES (:m, 'Chinedu Okafor', 'Spouse', DATE '1985-03-12'),
                   (:m, 'Ngozi Okafor', 'Daughter', DATE '2012-07-04')
            """)
        .param("m", memberId)
        .update();
  }

  /**
   * The ledger for fifty members: every closed month confirmed for everyone
   * on the file, except one month two people short — the variance somebody
   * has to explain — and the current month reconciling, 44 credited of 46.
   *
   * <p>The counts are the sponsor's own: {@code scheduled} on the file,
   * {@code credited} paid. No synthetic cohort any more: the rows are the
   * members, so a screen counting the money counts the roster.
   */
  private void seedLedger(UUID sponsorId, List<LocalDate> periods) {
    var closed = periods.subList(0, periods.size() - 1);
    var current = periods.getLast();
    var source = "payroll";

    // Counted back from the current month, because `closed` runs oldest first
    // and an index from the front lands somewhere nobody chose.
    var shortMonth = closed.size() > 4 ? closed.get(closed.size() - 4) : null;

    for (var period : closed) {
      var missing = period.equals(shortMonth) ? 2 : 0;
      db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", period).query(String.class).single();
      var cycleId =
          db.sql(
                  """
                  INSERT INTO collection_cycles
                    (sponsor_id, period, state, rail_ref, scheduled_count, scheduled_minor,
                     sent_at, returned_at, closed_at)
                  VALUES (:s, :p, 'closed', :ref, :count, :minor, now(), now(), now())
                  ON CONFLICT (sponsor_id, period) DO UPDATE SET state = 'closed'
                  RETURNING id
                  """)
              .param("s", sponsorId).param("p", period)
              .param("ref", "%s/%02d".formatted(SPONSOR.code(), period.getMonthValue()))
              .param("count", SPONSOR.scheduled())
              .param("minor", PREMIUM * SPONSOR.scheduled())
              .query(UUID.class)
              .single();
      db.sql(
              """
              INSERT INTO contributions
                (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
              SELECT seated.id, :c, :p, :amt, CAST(:src AS contribution_source), 'confirmed',
                     :ref, c.closed_at
                FROM collection_cycles c
                CROSS JOIN LATERAL (
                  SELECT m.id
                    FROM members m
                   WHERE m.sponsor_id = :s AND m.status = 'enrolled'
                   ORDER BY m.csp_id
                   LIMIT :n
                ) seated
               WHERE c.id = :c
              """)
          .param("c", cycleId).param("p", period)
          .param("amt", PREMIUM).param("src", source).param("ref", SPONSOR.code())
          .param("s", sponsorId).param("n", SPONSOR.scheduled() - missing)
          .update();
    }

    // The open cycle, with exceptions on it — what the console shows.
    db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", current).query(String.class).single();
    var openCycle =
        db.sql(
                """
                INSERT INTO collection_cycles
                  (sponsor_id, period, state, rail_ref, scheduled_count, scheduled_minor,
                   sent_at, returned_at)
                VALUES (:s, :p, 'reconciling', :ref, :count, :minor,
                        now() - interval '26 days', now() - interval '2 days')
                ON CONFLICT (sponsor_id, period) DO UPDATE SET state = 'reconciling'
                RETURNING id
                """)
            .param("s", sponsorId).param("p", current)
            .param("ref", "%s/%02d".formatted(SPONSOR.code(), current.getMonthValue()))
            .param("count", SPONSOR.scheduled())
            .param("minor", PREMIUM * SPONSOR.scheduled())
            .query(UUID.class)
            .single();
    db.sql(
            """
            INSERT INTO contributions
              (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
            SELECT id, :c, :p, :amt, CAST(:src AS contribution_source),
                   CASE WHEN seat <= :credited THEN 'confirmed'::contribution_status
                        ELSE 'expected'::contribution_status END,
                   :ref,
                   CASE WHEN seat <= :credited THEN now() - interval '2 days' END
              FROM (
                SELECT m.id, row_number() OVER (ORDER BY m.csp_id) AS seat
                  FROM members m
                 WHERE m.sponsor_id = :s AND m.status = 'enrolled'
                 ORDER BY m.csp_id
                 LIMIT :scheduled
              ) seated
            """)
        .param("c", openCycle).param("p", current)
        .param("amt", PREMIUM).param("src", source).param("ref", SPONSOR.code())
        .param("s", sponsorId)
        .param("credited", SPONSOR.credited())
        .param("scheduled", SPONSOR.scheduled())
        .update();

    seedExceptions(sponsorId, openCycle, memberIdsByService(sponsorId).get(ADAEZE_SERVICE_NO));
  }

  /** Member ids by service number, for the exception rows below. */
  private java.util.Map<String, UUID> memberIdsByService(UUID sponsorId) {
    var ids = new java.util.HashMap<String, UUID>();
    db.sql("SELECT id, service_no FROM members WHERE sponsor_id = :s")
        .param("s", sponsorId)
        .query((rs, n) -> java.util.Map.entry(rs.getObject("id", UUID.class), rs.getString("service_no")))
        .list()
        .forEach(e -> ids.put(e.getValue(), e.getKey()));
    return ids;
  }

  /**
   * The three things a payroll file can get wrong: a name spelled differently, a deduction that
   * never happened, an amount short. There is no bank-refusal kind any more — the only
   * collection is payroll, so the only exceptions are the file's.
   */
  private void seedExceptions(UUID sponsorId, UUID cycleId, UUID memberId) {
    record Exc(String kind, String name, String svc, String resp, long expected, long received, boolean linked) {}
    var rows =
        List.of(
            new Exc("unmatched", "ADAEZE N OKAFOR", "5512099", null, PREMIUM, PREMIUM, false),
            new Exc("no_deduction", null, null, null, PREMIUM, 0, true),
            new Exc("wrong_amount", null, null, null, PREMIUM, Money.naira(1_500), true));

    for (var e : rows) {
      db.sql(
              """
              INSERT INTO reconciliation_exceptions
                (cycle_id, member_id, kind, name_as_written, service_no_as_written,
                 rail_response, expected_minor, received_minor)
              VALUES (:c, :m, CAST(:k AS exception_kind), :n, :svc, :resp, :exp, :rec)
              """)
          .param("c", cycleId).param("m", e.linked() ? memberId : null).param("k", e.kind())
          .param("n", e.name()).param("svc", e.svc()).param("resp", e.resp())
          .param("exp", e.expected()).param("rec", e.received())
          .update();
    }
  }

  /**
   * One death-benefit case, mid-verification, for the demo member.
   *
   * <p>Seeded as a single case for the full family benefit of the standard tier — the design has
   * no funeral advance and no split payment, so the seed no longer carries one.
   */
  private void seedBenefitCase(UUID memberId) {
    var year = LocalDate.now(ZoneOffset.UTC).getYear();
    var caseId =
        db.sql(
                """
                INSERT INTO benefit_cases
                  (case_ref, member_id, status, reporter_relation, amount_minor)
                VALUES (:ref, :m, 'verifying', 'Spouse', :amt)
                RETURNING id
                """)
            .param("ref", "BEN-%d-0091".formatted(year))
            .param("m", memberId)
            .param("amt", Money.naira(5_000_000))
            .query(UUID.class)
            .single();

    record StageSeed(String key, String note, String state, int daysAgo) {}
    for (var s :
        List.of(
            new StageSeed("reported", "You told us", "done", 4),
            new StageSeed("documents_received", "We received your papers", "done", 3),
            new StageSeed("verifying", "We are checking them", "current", 2))) {
      db.sql(
              """
              INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, note, occurred_at)
              VALUES (:c, :k, :s, :n, now() - CAST(:d AS interval))
              """)
          .param("c", caseId).param("k", s.key()).param("s", s.state())
          .param("n", s.note()).param("d", s.daysAgo() + " days")
          .update();
    }
    /*
     * Real files, not just rows that say a file exists. The seed used to
     * insert the documents with no storage key, filename or content type, so
     * "Read it" on the console fetched a document that was never stored and
     * the server answered 500. The files are demo copies — one page that
     * says what it is — written through the same Evidence store a real
     * upload lands in, under the same key shape beginUpload chooses, so the
     * read path the console uses is the one being exercised.
     */
    record DocSeed(String key, String title, String... lines) {}
    for (var d :
        List.of(
            new DocSeed(
                "death_certificate",
                "Death certificate (demo copy)",
                "Adaeze Nkiru Okafor",
                "CSP-114-88214",
                "A demo copy for the console, not a real certificate."),
            new DocSeed(
                "claimant_id",
                "Claimant identity (demo copy)",
                "Adaeze Nkiru Okafor",
                "CSP-114-88214",
                "A demo copy for the console, not a real identity document."))) {
      var storageKey =
          "benefit-cases/%s/%s/%s.pdf".formatted(caseId, d.key(), UUID.randomUUID());
      var pdf = demoPdf(d.title(), d.lines());
      storeDemoEvidence(storageKey, pdf);
      db.sql(
              """
              INSERT INTO benefit_case_documents
                (benefit_case_id, doc_key, state, filename, content_type, byte_size,
                 storage_key, uploaded_at)
              VALUES (:c, :k, 'received', :f, 'application/pdf', :size, :key,
                      now() - interval '3 days')
              """)
          .param("c", caseId).param("k", d.key())
          .param("f", d.key() + ".pdf").param("size", pdf.length).param("key", storageKey)
          .update();
    }
  }

  /**
   * One demo document into the evidence store, under the key a real upload
   * gets. The bytes go through a temp file because {@link Evidence#put}
   * takes a path — the same call the roll file uses for a file the server
   * itself produced.
   */
  private void storeDemoEvidence(String storageKey, byte[] pdf) {
    Path tmp = null;
    try {
      tmp = Files.createTempFile("csp-demo-", ".pdf");
      Files.write(tmp, pdf);
      evidence.put(storageKey, "application/pdf", tmp);
    } catch (IOException e) {
      throw new UncheckedIOException("Could not seed demo evidence " + storageKey, e);
    } finally {
      if (tmp != null) {
        try {
          Files.deleteIfExists(tmp);
        } catch (IOException ignored) {
          // A leftover temp file is harmless; the seeded file is already stored.
        }
      }
    }
  }

  /**
   * A one-page PDF that says what it is and whose it is, built byte by byte
   * so the seed needs no PDF library for two demo pages. ASCII throughout: a
   * literal string in a PDF is bytes, and anything outside ASCII is a
   * question about encodings nobody wants to answer in a seed.
   */
  private static byte[] demoPdf(String title, String... lines) {
    var content = new StringBuilder();
    content.append("BT /F1 18 Tf 72 720 Td (").append(escapePdf(title)).append(") Tj ET\n");
    var y = 688;
    for (var line : lines) {
      content
          .append("BT /F1 12 Tf 72 ").append(y).append(" Td (")
          .append(escapePdf(line)).append(") Tj ET\n");
      y -= 20;
    }
    var stream = content.toString().getBytes(StandardCharsets.US_ASCII);
    var objects =
        List.of(
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                + "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            "<< /Length " + stream.length + " >>");
    try {
      var out = new ByteArrayOutputStream();
      out.write("%PDF-1.4\n".getBytes(StandardCharsets.US_ASCII));
      var offsets = new ArrayList<Integer>();
      for (var i = 0; i < objects.size(); i++) {
        offsets.add(out.size());
        out.write(
            "%d 0 obj\n%s\n".formatted(i + 1, objects.get(i)).getBytes(StandardCharsets.US_ASCII));
        if (i == objects.size() - 1) {
          out.write("stream\n".getBytes(StandardCharsets.US_ASCII));
          out.write(stream);
          out.write("endstream\n".getBytes(StandardCharsets.US_ASCII));
        }
        out.write("endobj\n".getBytes(StandardCharsets.US_ASCII));
      }
      var xrefAt = out.size();
      out.write("xref\n0 %d\n".formatted(objects.size() + 1).getBytes(StandardCharsets.US_ASCII));
      out.write("0000000000 65535 f \n".getBytes(StandardCharsets.US_ASCII));
      for (var offset : offsets) {
        out.write("%010d 00000 n \n".formatted(offset).getBytes(StandardCharsets.US_ASCII));
      }
      out.write(
          "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"
              .formatted(objects.size() + 1, xrefAt)
              .getBytes(StandardCharsets.US_ASCII));
      return out.toByteArray();
    } catch (IOException e) {
      // A ByteArrayOutputStream does not throw; this is here because write declares it.
      throw new UncheckedIOException(e);
    }
  }

  /** A literal string in a PDF is bytes: backslash and brackets are escaped, the rest is ASCII. */
  private static String escapePdf(String text) {
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)");
  }

  /** First and last names only: "Adaeze Nkiru Okafor" reads "Adaeze Okafor". */
  private static String displayName(String fullName) {
    var parts = fullName.trim().split("\\s+");
    return parts.length < 2 ? fullName : parts[0] + " " + parts[parts.length - 1];
  }

  /**
   * A named next of kin for every enrolled member except Adaeze — hers are
   * seeded by name in {@link #seedBeneficiaries} — and except the three on
   * the chase list, who have named nobody. Shares total 100 per member.
   */
  private void seedOtherBeneficiaries(UUID sponsorId) {
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            SELECT m.id, 'Next of kin for ' || m.display_name, 'Spouse', 100, 1
              FROM members m
             WHERE m.sponsor_id = :s
               AND m.status = 'enrolled'
               AND m.service_no <> :adaeze
               AND m.service_no NOT IN (:w1, :w2, :w3)
            """)
        .param("s", sponsorId)
        .param("adaeze", ADAEZE_SERVICE_NO)
        .param("w1", WITHOUT_BENEFICIARY_SERVICE_NOS.get(0))
        .param("w2", WITHOUT_BENEFICIARY_SERVICE_NOS.get(1))
        .param("w3", WITHOUT_BENEFICIARY_SERVICE_NOS.get(2))
        .update();
  }

  /** {@code count} months ending with the current one, as period first-days. */
  private static List<LocalDate> periods(int count) {
    var thisMonth = LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1);
    return java.util.stream.IntStream.range(0, count)
        .mapToObj(i -> thisMonth.minusMonths(count - 1L - i))
        .toList();
  }
}
