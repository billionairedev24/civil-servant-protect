package ng.csp.api.config;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import ng.csp.api.domain.Money;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import ng.csp.api.domain.Nin;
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
   * The officer for the roster MDA (see seedWorksRoster). Same shape as the
   * others: the subject is the only thing joining this row to the
   * environment-configured console account, which the operator supplies.
   */
  private static final String SUBJECT_WORKS = "11111111-0000-4000-8000-000000000007";

  /*
   * Chiamaka Ngozi Eze — the declined case in demo/fixtures/README.md. The
   * rest of the roster is invited; she is recorded as declined, not chased.
   */
  private static final String DECLINED_SERVICE_NO = "5512019";

  private static final long PREMIUM = Money.PREMIUM_STANDARD;

  /**
   * A sponsor, and the size of the ministry behind it.
   *
   * <p>The four counts are why this record grew. The screens tell a story — 8,440 members, 8,412 on
   * the September file, ₦20,952,500 received against ₦21,030,000 scheduled — and the seed used to
   * assert those figures on the cycle while creating four members. Nothing showed it until a screen
   * counted the money from the ledger instead of printing the story, and then the console read
   * "₦0 received of ₦21,030,000" on a fresh demo.
   *
   * <p>So the rows exist now. {@code roster} people, {@code scheduled} of them on the file — the
   * difference being starters enrolled after the cut-off — {@code credited} of those paid, and the
   * gap between the last two is the variance somebody has to explain. Every screen that counts gets
   * the same answer because it is counting the same rows.
   */
  private record SponsorSeed(
      String key, String type, String name, String shortName, String tag,
      String method, String code, String label, int day,
      int roster, int scheduled, int credited, int withoutBeneficiary) {}

  private static final List<SponsorSeed> SPONSORS =
      List.of(
          new SponsorSeed("federal", "federal", "Fed. Min. of Education", "IPPIS", "FEDERAL",
              "payroll", "CSP-114", "IPPIS deduction code CSP-114 · OAGF approved", 28,
              8_440, 8_412, 8_381, 203),
          new SponsorSeed("state", "state", "Lagos State Head of Service", "Lagos State payroll", "STATE",
              "payroll", "CSP-LA-07", "Schedule CSP-LA-07 · Lagos State Treasury", 26,
              6_180, 6_154, 6_129, 147),
          new SponsorSeed("employer", "employer", "Nightingale Hospital, Ikeja", "Employer payroll", "EMPLOYER",
              "payroll", "CSP-EM-2214", "Schedule CSP-EM-2214 · monthly CSV", 25,
              412, 410, 408, 9),
          new SponsorSeed("self", "self", "Self-paying members", "Direct debit", "SELF",
              "direct_debit", "MND-88214", "NIBSS e-mandate MND-88214 · card on file", 28,
              1_240, 1_240, 1_189, 31));

  private record MemberSeed(String key, String csp, String svc, String name, String full, String msisdn) {}

  private static final List<MemberSeed> MEMBERS =
      List.of(
          new MemberSeed("federal", "CSP-114-88214", "4471208", "Adaeze Okafor", "Adaeze Nkiru Okafor", "+2348030000214"),
          new MemberSeed("state", "CSP-207-41192", "LA-88231", "Folake Adeyemi", "Folake Bisi Adeyemi", "+2348030000215"),
          new MemberSeed("employer", "CSP-322-77410", "NH-0912", "Musa Ibrahim", "Musa Sani Ibrahim", "+2348030000216"),
          new MemberSeed("self", "CSP-900-10233", null, "Chidi Eze", "Chidi Okonkwo Eze", "+2348030000217"));

  private final JdbcClient db;
  private final Nin nin;
  private final CspProperties props;

  public DemoSeed(JdbcClient db, Nin nin, CspProperties props) {
    this.db = db;
    this.nin = nin;
    this.props = props;
  }

  @Override
  @Transactional
  public void run(String... args) {
    // The seeder writes across every sponsor, so it is explicitly unscoped
    // rather than fighting the row-level policies it is populating.
    db.sql("SET LOCAL csp.unscoped = 'on'").update();

    for (var table :
        List.of("audit_log", "reconciliation_exceptions", "schedule_batches", "claim_documents",
            "claim_stages", "claims", "beneficiary_events", "beneficiaries", "dependants",
            "contributions", "collection_cycles", "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    var sponsorIds = new java.util.HashMap<String, UUID>();
    for (var s : SPONSORS) {
      var id =
          db.sql(
                  """
                  INSERT INTO sponsors
                    (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                  VALUES (CAST(:t AS sponsor_type), :n, :sn, :tag,
                          CAST(:m AS collection_method), :code, :label, :day)
                  RETURNING id
                  """)
              .param("t", s.type()).param("n", s.name()).param("sn", s.shortName())
              .param("tag", s.tag()).param("m", s.method()).param("code", s.code())
              .param("label", s.label()).param("day", s.day())
              .query(UUID.class)
              .single();
      sponsorIds.put(s.key(), id);
    }

    var periods = periods(14);
    var inForce = periods.getFirst();

    var memberIds = new java.util.HashMap<String, UUID>();
    for (var m : MEMBERS) {
      var id =
          db.sql(
                  """
                  INSERT INTO members
                    (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth,
                     grade, msisdn, bank_mask, tier, in_force_since, status, enrolled_at, mda)
                  VALUES (:csp, :sp, :svc, :full, :name, DATE '1987-11-04',
                          'GL 12', :msisdn, 'GTBank ••4471', 'standard', :since,
                          'enrolled', :since, :mda)
                  RETURNING id
                  """)
              .param("csp", m.csp()).param("sp", sponsorIds.get(m.key())).param("svc", m.svc())
              .param("full", m.full()).param("name", m.name()).param("msisdn", m.msisdn())
              .param("since", inForce)
              .param("mda", SPONSORS.stream().filter(s -> s.key().equals(m.key())).findFirst().orElseThrow().name())
              .query(UUID.class)
              .single();
      memberIds.put(m.key(), id);
    }

    /*
     * The invitation states the joining flow is for (§12.1 planted cases).
     *
     * Members hold no accounts, so there is no users row for any of these —
     * a member verifies with a one-time code to the phone on record and holds
     * a session for minutes. The invited worker has no CSP-ID and no tier
     * yet: both are issued at enrolment. The declined worker was invited and
     * said no — recorded, not chased, free to join at a later window. The
     * third has no phone on record, so the code has nowhere to go and they
     * join with HR in person instead.
     */
    seedInvited(
        sponsorIds.get("federal"), "Fed. Min. of Education",
        "5512401", "Blessing Uche Umoh", "Blessing Adaeze Umoh", "+2348030000218", "invited");
    seedInvited(
        sponsorIds.get("federal"), "Fed. Min. of Education",
        "5512402", "Yusuf Garba Lawal", "Yusuf Garba Lawal", "+2348030000219", "declined");
    seedInvited(
        sponsorIds.get("federal"), "Fed. Min. of Education",
        "5512403", "Funke Adeola", "Funke Adeola", null, "invited");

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
            new Staff(SUBJECT_AMINA, "Amina Bello", "a.bello@education.gov.ng", "sponsor_preparer", 0),
            new Staff(SUBJECT_MUSA, "Musa Danjuma", "m.danjuma@education.gov.ng", "sponsor_approver", 2),
            new Staff(SUBJECT_NGOZI, "Ngozi Eze", "n.eze@education.gov.ng", "sponsor_viewer", 23),
            new Staff(SUBJECT_IBRAHIM, "Ibrahim Sule", "i.sule@education.gov.ng", "sponsor_admin", null))) {
      db.sql(
              """
              INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id, last_seen_at)
              VALUES (:s, :n, :e, CAST(:r AS user_role), :sp,
                      CASE WHEN CAST(:days AS int) IS NULL THEN NULL
                           ELSE now() - make_interval(days => CAST(:days AS int)) END)
              """)
          .param("s", s.subject()).param("n", s.name()).param("e", s.email())
          .param("r", s.role()).param("sp", sponsorIds.get("federal"))
          .param("days", s.lastSeenDaysAgo())
          .update();
    }
    // No sponsor_id: an assessor reads claims across rails and CSP operations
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

    var adaeze = memberIds.get("federal");
    seedBeneficiaries(adaeze);
    seedLedger(sponsorIds, memberIds, periods);
    seedClaim(adaeze);

    // The roster MDA's invitations, in mock mode only (see seedWorksRoster).
    if ("mock".equals(props.integrations().mode())) {
      seedWorksRoster();
    }

    log.info("seeded {} sponsors, {} members", SPONSORS.size(), MEMBERS.size());
    log.info("  member app — verify with a one-time code to the phone on record:");
    log.info("    +234 803 000 0214   Adaeze Okafor (federal rail)");
    log.info("  joining — invited and ready to join:");
    log.info("    Blessing Uche Umoh, service 5512401 (invited)");
    log.info("    Yusuf Garba Lawal, service 5512402 (declined — recorded, not chased)");
    log.info("    Funke Adeola, service 5512403 (invited, no phone on record — HR-assisted)");
    log.info("  console — sign in with an environment-configured account (see SETUP.md):");
    log.info("    Amina Bello    preparer");
    log.info("    Musa Danjuma   approver");
    log.info("    Ngozi Eze      viewer");
    log.info("    Ibrahim Sule   admin");
    log.info("    A. Bello       assessor");
    log.info("    CSP Operations csp_admin");
  }

  /**
   * One invited worker, in whatever state the demo needs them.
   *
   * <p>No CSP-ID, no tier, no in-force date: those are issued at enrolment.
   * A declined worker keeps the invitation outcome on the record; a worker
   * with no phone keeps a null phone, which is what sends them to HR-assisted
   * joining instead of a code that has nowhere to go.
   */
  private void seedInvited(
      UUID sponsorId, String mda, String serviceNo, String name, String fullName,
      String msisdn, String status) {
    db.sql(
            """
            INSERT INTO members
              (sponsor_id, service_no, full_name, display_name, date_of_birth,
               grade, msisdn, mda, status)
            VALUES (:sp, :svc, :full, :name, DATE '1990-04-12',
                    'GL 10', :msisdn, :mda, CAST(:status AS member_status))
            """)
        .param("sp", sponsorId).param("svc", serviceNo).param("full", fullName)
        .param("name", name).param("msisdn", msisdn).param("mda", mda)
        .param("status", status)
        .update();
  }

  /**
   * Invite the demo roster, in mock mode only.
   *
   * <p>The mock IPPIS adapter resolves workers from {@code demo/fixtures/roster.csv}
   * — one fictional MDA, Federal Ministry of Works, fifty fictional members.
   * The joining flow then looks for the invitation behind the payroll record,
   * and without one every identify ends in the review queue as "not_invited".
   * So the roster is loaded as invitations, the way a real MDA roster file is
   * loaded: one invited member row per roster row, with the NIN reference
   * tokenised to the HMAC the members table matches on — never stored in the
   * clear, and the value itself is a fictional test reference.
   *
   * <p>The MDA is none of the seeded sponsors, so it gets its own sponsor row
   * and its own officer: assisted enrolment and the review queue are scoped
   * to the officer's sponsor, and no seeded officer could act on Works
   * members otherwise. The officer row carries only the subject, like the
   * others — the operator configures the matching console account. The three
   * planted cases from the fixtures README come along as seeded: the declined
   * member is recorded declined, the member with no phone keeps a null phone
   * (HR-assisted), and the name-mismatch member is invited — the mismatch is
   * detected at identify time, by the verifier's score, not at seed time.
   *
   * <p>Mock mode only, so the stub-mode demo keeps the four sponsors and the
   * figures the Wave A screens count on. It activates once mock mode itself
   * is wired — the mode value and the fixtures directory on
   * {@code CspProperties} are Phase 0's, and until they land the seed runs
   * exactly as before.
   */
  private void seedWorksRoster() {
    var worksId =
        db.sql(
                """
                INSERT INTO sponsors
                  (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                VALUES (CAST('federal' AS sponsor_type), 'Federal Ministry of Works', 'IPPIS',
                        'FEDERAL', CAST('payroll' AS collection_method), 'CSP-WKS-01',
                        'IPPIS deduction code CSP-WKS-01 · OAGF approved', 28)
                RETURNING id
                """)
            .query(UUID.class)
            .single();
    db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id)
            VALUES (:s, 'Hadiza Lawal', 'h.lawal@works.gov.ng', 'sponsor_preparer', :sp)
            """)
        .param("s", SUBJECT_WORKS)
        .param("sp", worksId)
        .update();

    var fixtures = new DemoFixtures(resolveFixturesDir());
    var invited = 0;
    for (var row : fixtures.roster()) {
      var declined = DECLINED_SERVICE_NO.equals(row.serviceNo());
      db.sql(
              """
              INSERT INTO members
                (sponsor_id, service_no, full_name, display_name, date_of_birth,
                 grade, msisdn, mda, status, nin_hmac)
              VALUES (:sp, :svc, :full, :full, :dob, :grade, :msisdn, :mda,
                      CAST(:status AS member_status), :hmac)
              """)
          .param("sp", worksId)
          .param("svc", row.serviceNo())
          .param("full", row.fullName())
          .param("dob", row.dob())
          .param("grade", row.grade())
          .param("msisdn", row.phone())
          .param("mda", row.mda())
          .param("status", declined ? "declined" : "invited")
          .param("hmac", nin.hmac(row.ninRef()))
          .update();
      if (!declined) {
        invited++;
      }
    }
    log.info("  roster — Federal Ministry of Works (mock mode): {} invited, 1 declined",
        invited);
    log.info("    Chiamaka Ngozi Eze, service 5512019 (declined — recorded, not chased)");
    log.info("    Hauwa Abdullahi Musa, service 5512031 (invited, no phone — HR-assisted)");
    log.info("    Mohammed Abdullahi Bello, service 5512007 (invited — name mismatch goes to review)");
    log.info("    console — Hadiza Lawal, preparer for Federal Ministry of Works");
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
   * <p>The number itself is stored the only two ways it may be: an HMAC to match on and AES-GCM
   * ciphertext to re-transmit. Never in the clear, and never returned by the API.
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
                (member_id, full_name, relation, msisdn, nin_hmac, nin_ciphertext, share_pct, position)
              VALUES (:m, :n, :r, :msisdn, :ninHmac, :ninCipher, :s, :pos)
              """)
          .param("m", memberId).param("n", p.name()).param("r", p.relation())
          .param("msisdn", p.msisdn())
          .param("ninHmac", p.nin() == null ? null : nin.hmac(p.nin()))
          .param("ninCipher", p.nin() == null ? null : nin.encrypt(p.nin()))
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
              (member_id, full_name, relation, date_of_birth, sum_assured_minor, premium_minor)
            VALUES (:m, 'Chinedu Okafor', 'Spouse', DATE '1985-03-12', :s1, :p1),
                   (:m, 'Ngozi Okafor', 'Daughter', DATE '2012-07-04', :s2, :p2)
            """)
        .param("m", memberId)
        .param("s1", Money.naira(2_000_000)).param("p1", Money.naira(1_200))
        .param("s2", Money.naira(500_000)).param("p2", Money.naira(600))
        .update();
  }

  private void seedLedger(
      java.util.Map<String, UUID> sponsorIds, java.util.Map<String, UUID> memberIds, List<LocalDate> periods) {

    var closed = periods.subList(0, periods.size() - 1);
    var current = periods.getLast();

    for (var m : MEMBERS) {
      var sponsor = SPONSORS.stream().filter(s -> s.key().equals(m.key())).findFirst().orElseThrow();
      var sponsorId = sponsorIds.get(m.key());
      var memberId = memberIds.get(m.key());
      var source = "payroll".equals(sponsor.method()) ? "payroll" : "direct_debit";

      for (var period : closed) {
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
                .param("ref", "%s/%02d".formatted(sponsor.code(), period.getMonthValue()))
                .param("count", sponsor.scheduled())
                .param("minor", PREMIUM * sponsor.scheduled())
                .query(UUID.class)
                .single();
        db.sql(
                """
                INSERT INTO contributions
                  (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
                VALUES (:m, :c, :p, :amt, CAST(:src AS contribution_source), 'confirmed', :ref, now())
                """)
            .param("m", memberId).param("c", cycleId).param("p", period)
            .param("amt", PREMIUM).param("src", source).param("ref", sponsor.code())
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
                  VALUES (:s, :p, 'reconciling', :ref, 8412, :minor,
                          now() - interval '26 days', now() - interval '2 days')
                  ON CONFLICT (sponsor_id, period) DO UPDATE SET state = 'reconciling'
                  RETURNING id
                  """)
              .param("s", sponsorId).param("p", current)
              .param("ref", "%s/%02d".formatted(sponsor.code(), current.getMonthValue()))
              .param("minor", PREMIUM * 8412)
              .query(UUID.class)
              .single();
      db.sql(
              """
              INSERT INTO contributions
                (member_id, cycle_id, period, amount_minor, source, status, rail_ref)
              VALUES (:m, :c, :p, :amt, CAST(:src AS contribution_source), 'expected', :ref)
              """)
          .param("m", memberId).param("c", openCycle).param("p", current)
          .param("amt", PREMIUM).param("src", source).param("ref", sponsor.code())
          .update();

      // The cohort first: the exceptions below are raised against its members,
      // and a query for "the people who did not pay" run before they exist
      // finds the one named member and stops there.
      seedCohort(sponsor, sponsorId, openCycle, current, closed, source);
      seedExceptions(sponsor, sponsorId, openCycle, memberId, "payroll".equals(sponsor.method()));
    }
  }

  /**
   * The rest of the ministry: everyone who is not one of the four named demo members.
   *
   * <p>Generated in SQL rather than row by row from Java, because sixteen thousand members is four
   * statements there and sixteen thousand round trips here — and a seed that takes a minute is a
   * seed people stop running.
   *
   * <p>These people have no {@code users} row: they are on the payroll and have never opened the
   * app, which is realistic and is also the state the roster's "no beneficiary" chase list is about.
   * They have no NIN either — {@code nin_hmac} is nullable and its unique index ignores nulls — so
   * the seed never writes a fake national identity number, not even a harmless-looking one.
   */
  private void seedCohort(
      SponsorSeed sponsor, UUID sponsorId, UUID cycleId, LocalDate current,
      List<LocalDate> closed, String source) {
    var extra = sponsor.roster() - 1; // The named demo member is already there.
    if (extra <= 0) {
      return;
    }

    /*
     * The csp_id pattern is CSP-nnn-nnnnn, so a rail's own code cannot always be
     * the middle group — CSP-LA-07 is not three digits. A per-sponsor number
     * keeps them unique and the shape legal.
     */
    var prefix = 100 + SPONSORS.indexOf(sponsor);

    db.sql(
            """
            INSERT INTO members
              (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth,
               grade, msisdn, tier, in_force_since, status, enrolled_at, mda)
            SELECT format('CSP-%s-%s', :prefix, lpad(i::text, 5, '0')),
                   :s,
                   format('%s%s', :prefix, lpad(i::text, 6, '0')),
                   format('Member %s %s', :prefix, i),
                   format('Member %s', i),
                   DATE '1985-01-01' + ((i * 37) % 5000),
                   'GL ' || (6 + (i % 9)),
                   format('+234700%s', lpad(((:prefix * 100000) + i)::text, 7, '0')),
                   'standard',
                   :since,
                   'enrolled',
                   :since,
                   :mda
              FROM generate_series(1, :n) AS i
            """)
        .param("prefix", prefix)
        .param("s", sponsorId)
        .param("n", extra)
        .param("since", current.minusMonths(13))
        .param("mda", sponsor.name())
        .update();

    /*
     * Who has named somebody, and who has not.
     *
     * The ones without are the point. "203 with no beneficiary named" is a
     * number an officer works through, so it has to be rows they could open
     * rather than a figure printed on a dashboard.
     */
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            SELECT m.id, 'Next of kin for ' || m.display_name, 'Spouse', 100, 1
              FROM members m
             WHERE m.sponsor_id = :s
               AND m.csp_id LIKE format('CSP-%s-%%', :prefix)
               AND m.csp_id > format('CSP-%s-%s', :prefix, lpad(:without::text, 5, '0'))
            """)
        .param("s", sponsorId)
        .param("prefix", prefix)
        .param("without", sponsor.withoutBeneficiary())
        .update();

    /*
     * The months already closed.
     *
     * Everybody on the file paid, which is what "closed" means — a cycle is
     * only closed once its exceptions are resolved. Without these rows the
     * remittance history read ₦2,500 a month for a ministry of eight thousand,
     * because the screen counts what was credited and the seed had credited one
     * person.
     */
    /*
     * One month five people short, four months back.
     *
     * Not decoration. A history where every month reconciles to the penny
     * teaches an officer that the variance column is always zero, and the one
     * month it is not is the month they will skim past. The screen's job is to
     * make ₦12,500 missing visible a year later.
     */
    // Counted back from the current month, because `closed` runs oldest first
    // and an index from the front lands somewhere nobody chose.
    var shortMonth = closed.size() > 4 ? closed.get(closed.size() - 4) : null;

    for (var period : closed) {
      var missing = period.equals(shortMonth) ? 5 : 0;
      db.sql(
              """
              INSERT INTO contributions
                (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
              SELECT seated.id, c.id, :p, :amt, CAST(:src AS contribution_source), 'confirmed',
                     :ref, c.closed_at
                FROM collection_cycles c
                CROSS JOIN LATERAL (
                  SELECT m.id
                    FROM members m
                   WHERE m.sponsor_id = :s
                     AND m.csp_id LIKE format('CSP-%s-%%', :prefix)
                   ORDER BY m.csp_id
                   LIMIT :scheduled
                ) seated
               WHERE c.sponsor_id = :s AND c.period = :p
              """)
          .param("p", period)
          .param("amt", PREMIUM)
          .param("src", source)
          .param("ref", sponsor.code())
          .param("s", sponsorId)
          .param("prefix", prefix)
          .param("scheduled", sponsor.scheduled() - 1 - missing)
          .update();
    }

    /*
     * This month's collection, for everybody on the file.
     *
     * Confirmed for those who paid, expected for the rest, so "8,381 credited of
     * 8,412 scheduled" is arithmetic over rows rather than a sentence. The few
     * beyond `scheduled` are starters enrolled after the cut-off: on the roster,
     * not on this file, which is exactly the case an officer asks about.
     */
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
                 WHERE m.sponsor_id = :s
                   AND m.csp_id LIKE format('CSP-%s-%%', :prefix)
                 ORDER BY m.csp_id
                 LIMIT :scheduled
              ) seated
            """)
        .param("c", cycleId)
        .param("p", current)
        .param("amt", PREMIUM)
        .param("src", source)
        .param("ref", sponsor.code())
        .param("s", sponsorId)
        .param("prefix", prefix)
        .param("credited", sponsor.credited())
        .param("scheduled", sponsor.scheduled() - 1)
        .update();
  }

  /** Exception kinds are rail-specific: a file mismatches, a bank refuses. */
  private void seedExceptions(
      SponsorSeed sponsor, UUID sponsorId, UUID cycleId, UUID memberId, boolean payroll) {
    record Exc(String kind, String name, String svc, String resp, long expected, long received, boolean linked) {}
    var rows =
        payroll
            ? List.of(
                new Exc("unmatched", "ADAEZE N OKAFOR", "4471209", null, PREMIUM, PREMIUM, false),
                new Exc("no_deduction", null, null, null, PREMIUM, 0, true),
                new Exc("wrong_amount", null, null, null, PREMIUM, Money.naira(1_500), true))
            : List.of(
                new Exc("no_funds", null, null, "51 · INSUFFICIENT FUNDS", PREMIUM, 0, true),
                new Exc("mandate_revoked", null, null, "57 · MANDATE REVOKED", PREMIUM, 0, false));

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

    /*
     * The rest of them, so the count on the dashboard is a set of rows.
     *
     * As many as did not pay: 8,412 on the file and 8,381 credited is 31 rows
     * needing a decision, and ₦77,500 unallocated until they get one. The three
     * above carry the detail a reviewer reads — a name spelled differently, a
     * deduction that never happened, an amount short — and these carry the
     * arithmetic. A dashboard counting 57 over a ledger holding 3 is a number
     * somebody would act on and could not work through.
     */
    var unpaid = sponsor.scheduled() - sponsor.credited() - rows.size();
    if (unpaid > 0) {
      db.sql(
              """
              INSERT INTO reconciliation_exceptions
                (cycle_id, member_id, kind, name_as_written, service_no_as_written,
                 expected_minor, received_minor)
              SELECT :c, m.id, CAST(:k AS exception_kind), NULL, m.service_no, :exp, 0
                FROM members m
               WHERE m.sponsor_id = :s
               ORDER BY m.csp_id DESC
               LIMIT :n
              """)
          .param("c", cycleId)
          .param("k", payroll ? "unmatched" : "no_funds")
          .param("exp", PREMIUM)
          .param("s", sponsorId)
          .param("n", unpaid)
          .update();
    }
  }

  private void seedClaim(UUID memberId) {
    var year = LocalDate.now(ZoneOffset.UTC).getYear();
    var claimId =
        db.sql(
                """
                INSERT INTO claims
                  (claim_ref, member_id, type, state, claimant_relation, amount_minor)
                VALUES (:ref, :m, 'funeral_advance', 'assessing', 'Spouse', :amt)
                RETURNING id
                """)
            .param("ref", "CLM-%d-0091".formatted(year))
            .param("m", memberId)
            .param("amt", Money.naira(250_000))
            .query(UUID.class)
            .single();

    record StageSeed(String key, String note, String state, int daysAgo) {}
    for (var s :
        List.of(
            new StageSeed("submitted", "You told us", "done", 4),
            new StageSeed("documents_received", "We received your papers", "done", 3),
            new StageSeed("assessing", "We are checking them", "current", 2))) {
      db.sql(
              """
              INSERT INTO claim_stages (claim_id, stage_key, state, note, occurred_at)
              VALUES (:c, :k, :s, :n, now() - CAST(:d AS interval))
              """)
          .param("c", claimId).param("k", s.key()).param("s", s.state())
          .param("n", s.note()).param("d", s.daysAgo() + " days")
          .update();
    }
    for (var key : List.of("death_certificate", "claimant_id")) {
      db.sql(
              """
              INSERT INTO claim_documents (claim_id, doc_key, state, uploaded_at)
              VALUES (:c, :k, 'received', now() - interval '3 days')
              """)
          .param("c", claimId).param("k", key)
          .update();
    }
  }

  /** {@code count} months ending with the current one, as period first-days. */
  private static List<LocalDate> periods(int count) {
    var thisMonth = LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1);
    return java.util.stream.IntStream.range(0, count)
        .mapToObj(i -> thisMonth.minusMonths(count - 1L - i))
        .toList();
  }
}
