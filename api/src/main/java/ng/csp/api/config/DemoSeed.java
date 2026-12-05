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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import ng.csp.api.domain.Money;
import ng.csp.api.domain.Nin;
import ng.csp.api.domain.Pricing;
import ng.csp.api.evidence.Evidence;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.integration.DemoFixtures;
import ng.csp.api.payroll.api.PayrollBatchService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.CommandLineRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Seeds the multi-MDA demo. Active only under the {@code seed} profile.
 *
 * <p>CSP itself is the operating entity whose back-office staff (preparer, approver, viewer, admin,
 * benefit officer, operations) manage participating Federal MDAs across payroll cycles, while
 * individual civil servants see only their own workplace (MDA) when verifying via OTP.
 *
 * <p>Seed-if-empty, never truncate on startup: the seed runs only when the database holds no
 * sponsors and no members. A database that already holds data — seeded or demo-created — is left
 * exactly as it is, so batches built, schedules uploaded, returns received, proposals and
 * resolutions survive restarts, redeploys and idle wakes. A fresh demo is an explicit act instead:
 * {@link ng.csp.api.integration.DemoResetController} wipes the demo tables and re-seeds from
 * empty, demo-only, ops-only, with a typed confirmation.
 *
 * <p>Seeds all 5 MDAs, 170 members, consent records, mandates, 14-month contribution ledgers,
 * multi-stage payroll batches, exceptions, leavers, benefit cases, and audit entries.
 */
@Component
@Profile("seed")
public class DemoSeed implements CommandLineRunner {

  private static final Logger log = LoggerFactory.getLogger(DemoSeed.class);

  private static final String SUBJECT_AMINA = "11111111-0000-4000-8000-000000000001";
  private static final String SUBJECT_MUSA = "11111111-0000-4000-8000-000000000002";
  private static final String SUBJECT_NGOZI = "11111111-0000-4000-8000-000000000003";
  private static final String SUBJECT_IBRAHIM = "11111111-0000-4000-8000-000000000004";
  private static final String SUBJECT_ASSESSOR = "11111111-0000-4000-8000-000000000005";
  private static final String SUBJECT_OPS = "11111111-0000-4000-8000-000000000006";

  private static final String DECLINED_SERVICE_NO = "5512019";
  private static final String JOIN_DEMO_SERVICE_NO = "5512002";
  private static final String ADAEZE_SERVICE_NO = "5512001";
  private static final String MISMATCH_SERVICE_NO = "5512007";

  /**
   * The roster row the deceased member is: Sani Ibrahim Garba, service 5512012.
   *
   * <p>The death-benefit case belongs to him - he is the member the fixtures designate
   * (demo/fixtures/README.md, payout.csv CASE-2026-0001, DEMO.md step 6: beneficiary
   * Hafsat Sani Garba). It must never be Adaeze: she is the living canonical member -
   * the one the demo signs in as, whose January contribution is expected - and a member
   * cannot be both alive-and-contributing and the subject of a death-benefit case.
   */
  private static final String DECEASED_SERVICE_NO = "5512012";

  private static final Set<String> EXTRA_DECLINED_SERVICES = Set.of("6101035", "6201035");
  private static final Set<String> EXTRA_JOIN_DEMO_SERVICES = Set.of("6101002", "6201002", "6301014");
  private static final Set<String> LEAVER_SERVICES = Set.of("5512029", "6101017", "6201027", "6401008");

  private static final List<String> WITHOUT_BENEFICIARY_SERVICE_NOS =
      List.of("5512048", "5512049", "5512050", "6101025", "6101033", "6201018", "6301020", "6401022");

  private record SponsorSeed(
      String type, String name, String shortName, String tag,
      String method, String code, String label, int day,
      String batchDemoStage) {}

  private static final List<SponsorSeed> SPONSORS =
      List.of(
          new SponsorSeed("federal", "Federal Ministry of Works", "Works", "FEDERAL",
              "payroll", "CSP-114", "IPPIS deduction code CSP-114 · OAGF approved", 28, "reconciling"),
          new SponsorSeed("federal", "Federal Ministry of Health", "Health", "FEDERAL",
              "payroll", "CSP-201", "IPPIS deduction code CSP-201 · OAGF approved", 28, "remitted"),
          new SponsorSeed("federal", "Federal Ministry of Education", "Education", "FEDERAL",
              "payroll", "CSP-202", "IPPIS deduction code CSP-202 · OAGF approved", 28, "draft"),
          new SponsorSeed("federal", "Federal Ministry of Finance", "Finance", "FEDERAL",
              "payroll", "CSP-203", "IPPIS deduction code CSP-203 · OAGF approved", 28, "submitted"),
          new SponsorSeed("federal", "Federal Ministry of Agriculture", "Agriculture", "FEDERAL",
              "payroll", "CSP-204", "IPPIS deduction code CSP-204 · OAGF approved", 28, "authorised"));

  private record SeededMember(
      UUID id,
      UUID sponsorId,
      String mda,
      String railCode,
      String serviceNo,
      String cspId,
      String grade,
      String tier,
      long premiumMinor,
      LocalDate memberSince,
      boolean enrolled,
      String displayName,
      String fullName,
      LocalDate leftOn) {}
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
    db.sql("SET LOCAL csp.unscoped = 'on'").update();
    if (isSeeded()) {
      log.info(
          "Demo seed skipped: the database already holds data — batches, schedules, returns, "
              + "proposals and resolutions survive restarts now. Reset the demo data to re-seed.");
      return;
    }
    var seeded = seed();
    log.info(
        "Demo seed: seeded {} sponsors and {} members into an empty database.",
        seeded.sponsors(), seeded.members());
  }

  /**
   * Whether this database already holds seeded — or demo-created — data.
   *
   * <p>Sponsors are the seed's root (everything else hangs off one) and members the largest
   * seeded table, so both empty is what "genuinely empty" means here: a fresh database Flyway
   * just migrated. Either one non-empty means there is data worth keeping, and the seed stays
   * out: its inserts carry UNIQUE (sponsor_id, service_no), csp_id and oidc_subject constraints,
   * so seeding into a partly populated database would fail halfway rather than merge.
   *
   * <p>A partly populated database (one count zero, the other not) is skipped the same way, with
   * a warning — it is not a state the seed can repair, and the reset endpoint is the way back
   * to a clean seed.
   */
  boolean isSeeded() {
    var sponsors = db.sql("SELECT COUNT(*) FROM sponsors").query(Long.class).single();
    var members = db.sql("SELECT COUNT(*) FROM members").query(Long.class).single();
    if (sponsors == 0 && members == 0) {
      return false;
    }
    if (sponsors == 0 || members == 0) {
      log.warn(
          "Demo seed skipped: database is partly populated (sponsors={}, members={}) — "
              + "not a state the seed can repair. Reset the demo data to re-seed from empty.",
          sponsors, members);
    }
    return true;
  }

  /**
   * Wipe the demo tables and re-seed from empty, in one transaction — so a seed that fails
   * halfway rolls the wipe back with it instead of leaving an empty database behind.
   *
   * <p>Demo-only by construction: this bean exists only under the {@code seed} (or {@code demo})
   * profile, and the controller in front of it refuses unless mock integrations are in use and
   * the caller is scheme operations. The reset itself is recorded in the audit trail — the row
   * is written after the seed, because the wipe takes the old trail with it.
   *
   * @param actor the officer who asked for the reset, for the audit row.
   * @return how much the fresh seed holds.
   */
  @Transactional
  public SeedSummary resetDemoData(SessionUser actor) {
    db.sql("SET LOCAL csp.unscoped = 'on'").update();
    truncateDemoTables();
    var seeded = seed();
    db.sql(
            """
            INSERT INTO audit_log
              (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
            VALUES (:u, CAST(:r AS user_role), NULL, 'demo.reset', 'demo', 'reset', CAST(:d AS jsonb))
            """)
        .param("u", actor.userId())
        .param("r", actor.role().wire())
        .param("d", "{\"sponsors\":" + seeded.sponsors() + ",\"members\":" + seeded.members() + "}")
        .update();
    log.warn(
        "Demo data reset by {} ({}): wiped and re-seeded {} sponsors, {} members.",
        actor.userId(), actor.role().wire(), seeded.sponsors(), seeded.members());
    return seeded;
  }

  /** How many sponsors and members a seed holds — the reset's answer to the console. */
  public record SeedSummary(int sponsors, int members) {}

  /** Every table the seed owns, wiped only by an explicit reset — never on startup. */
  private void truncateDemoTables() {
    for (var table :
        List.of(
            "payroll_batch_lines", "payroll_batches", "audit_log", "reconciliation_exceptions",
            "schedule_batches", "source_profiles", "benefit_case_documents", "benefit_case_stages",
            "benefit_cases", "benefit_amount_history", "benefit_amounts",
            "beneficiary_events", "beneficiaries", "dependants", "mandates",
            "consent_records", "contributions", "collection_cycles", "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }
  }

  /**
   * The seed itself: sponsors, back-office staff, the roster with consent and mandates, the
   * 14-month ledgers and current-cycle stages, benefit cases. Unchanged by the seed-if-empty
   * change — only when it runs moved, from every startup to an empty database or an explicit
   * reset.
   */
  private SeedSummary seed() {
    var sponsorByMda = new HashMap<String, UUID>();
    var seedByMda = new HashMap<String, SponsorSeed>();
    for (var sp : SPONSORS) {
      var sid =
          db.sql(
                  """
                  INSERT INTO sponsors
                    (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
                  VALUES (CAST(:t AS sponsor_type), :n, :sn, :tag,
                          CAST(:m AS collection_method), :code, :label, :day)
                  RETURNING id
                  """)
              .param("t", sp.type()).param("n", sp.name()).param("sn", sp.shortName())
              .param("tag", sp.tag()).param("m", sp.method()).param("code", sp.code())
              .param("label", sp.label()).param("day", sp.day())
              .query(UUID.class)
              .single();
      sponsorByMda.put(sp.name(), sid);
      seedByMda.put(sp.name(), sp);
    }

    // Seed CSP back-office staff (sponsor_id = NULL: CSP is the operating entity).
    record Staff(String subject, String name, String email, String role, Integer lastSeenDaysAgo) {}
    var userIds = new HashMap<String, UUID>();
    for (var s :
        List.of(
            new Staff(SUBJECT_AMINA, "Amina Bello", "a.bello@csp.ng", "sponsor_preparer", 0),
            new Staff(SUBJECT_MUSA, "Musa Danjuma", "m.danjuma@csp.ng", "sponsor_approver", 1),
            new Staff(SUBJECT_NGOZI, "Ngozi Eze", "n.eze@csp.ng", "sponsor_viewer", 14),
            new Staff(SUBJECT_IBRAHIM, "Ibrahim Sule", "i.sule@csp.ng", "sponsor_admin", 4),
            new Staff(SUBJECT_ASSESSOR, "A. Bello", "assessor@csp.ng", "assessor", 0),
            new Staff(SUBJECT_OPS, "CSP Operations", "ops@csp.ng", "csp_admin", 0))) {
      var uid =
          db.sql(
                  """
                  INSERT INTO users (oidc_subject, full_name, email, role, sponsor_id, last_seen_at)
                  VALUES (:s, :n, :e, CAST(:r AS user_role), NULL,
                          CASE WHEN CAST(:days AS int) IS NULL THEN NULL
                               ELSE now() - make_interval(days => CAST(:days AS int)) END)
                  RETURNING id
                  """)
              .param("s", s.subject()).param("n", s.name()).param("e", s.email())
              .param("r", s.role()).param("days", s.lastSeenDaysAgo())
              .query(UUID.class)
              .single();
      userIds.put(s.role(), uid);
    }

    var periods = periods(14);
    var oldestMonth = periods.getFirst();
    var allRoster = new DemoFixtures(resolveFixturesDir()).roster();

    var seededByMda = new HashMap<String, List<SeededMember>>();
    var byServiceNo = new HashMap<String, SeededMember>();

    int idx = 0;
    for (var row : allRoster) {
      var sponsorId = sponsorByMda.get(row.mda());
      var sponsorSeed = seedByMda.get(row.mda());
      if (sponsorId == null || sponsorSeed == null) {
        continue;
      }
      var declined = DECLINED_SERVICE_NO.equals(row.serviceNo())
          || EXTRA_DECLINED_SERVICES.contains(row.serviceNo());
      var mismatch = MISMATCH_SERVICE_NO.equals(row.serviceNo());
      var joinDemo = JOIN_DEMO_SERVICE_NO.equals(row.serviceNo())
          || EXTRA_JOIN_DEMO_SERVICES.contains(row.serviceNo());
      var enrolled = !declined && !mismatch && !joinDemo && row.phone() != null;
      var status = declined ? "declined" : enrolled ? "enrolled" : "invited";

      var stem = sponsorSeed.code().replaceAll("[^0-9]", "");
      var suffix = row.serviceNo().substring(row.serviceNo().length() - 5);
      var cspId =
          enrolled
              ? ADAEZE_SERVICE_NO.equals(row.serviceNo())
                  ? "CSP-114-88214"
                  : "CSP-%s-%s".formatted(stem, suffix)
              : null;

      var tier = ADAEZE_SERVICE_NO.equals(row.serviceNo()) ? "standard" : tierFor(row.grade(), idx);
      long premiumMinor = Pricing.contributionFor(tier);
      var joinMonthOffset = ADAEZE_SERVICE_NO.equals(row.serviceNo()) ? 0 : (idx % 7 == 0 ? (idx % 5) : 0);
      var memberSince = periods.get(Math.min(joinMonthOffset, periods.size() - 3));
      if ("Federal Ministry of Works".equals(row.mda())) {
        memberSince = (idx % 9 == 0 && idx > 5) ? periods.get(periods.size() - 3) : oldestMonth;
      }

      boolean isLeaver = LEAVER_SERVICES.contains(row.serviceNo()) && enrolled;
      LocalDate leftOn = isLeaver ? LocalDate.now(ZoneOffset.UTC).minusDays(18) : null;
      String leaveReason = isLeaver ? leaveReasonFor(row.serviceNo()) : null;
      LocalDate graceUntil = leftOn == null ? null : leftOn.plusDays(60);

      var display = displayName(row.fullName());
      var memberId =
          db.sql(
                  """
                  INSERT INTO members
                    (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth,
                     grade, msisdn, tier, member_since, status, enrolled_at, mda, nin_hmac,
                     left_payroll_on, leave_reason, grace_until)
                  VALUES (:csp, :sp, :svc, :full, :name, :dob,
                          :grade, :msisdn, :tier, :since,
                          CAST(:status AS member_status), :since, :mda, :hmac,
                          :leftOn, CAST(:leaveReason AS leave_reason), :grace)
                  RETURNING id
                  """)
              .param("csp", cspId).param("sp", sponsorId).param("svc", row.serviceNo())
              .param("full", row.fullName()).param("name", display)
              .param("dob", row.dob()).param("grade", row.grade()).param("msisdn", row.phone())
              .param("tier", tier)
              .param("since", enrolled ? memberSince : null)
              .param("status", status)
              .param("mda", row.mda())
              .param("hmac", nin.hmac(row.ninRef()))
              .param("leftOn", leftOn)
              .param("leaveReason", leaveReason)
              .param("grace", graceUntil)
              .query(UUID.class)
              .single();

      if (enrolled) {
        var method = (idx % 5 == 0) ? "assisted" : (idx % 2 == 0 ? "one_time_code" : "nin_auth");
        var givenBy = "assisted".equals(method) ? userIds.get("sponsor_admin") : null;
        var consentId =
            db.sql(
                    """
                    INSERT INTO consent_records (member_id, scope, method, given_at, artefact_ref, given_by)
                    VALUES (:m, ARRAY['identity_verification','payroll_deduction','benefit_administration'],
                            CAST(:method AS consent_method), :givenAt, :artefact, :by)
                    RETURNING id
                    """)
                .param("m", memberId)
                .param("method", method)
                .param("givenAt", memberSince.atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
                .param("artefact", "DEMO-" + row.serviceNo())
                .param("by", givenBy)
                .query(UUID.class)
                .single();

        db.sql(
                """
                INSERT INTO mandates
                  (member_id, tier_id, mda, effective_from, effective_to, status,
                   authorisation_ref, monthly_contribution_minor)
                VALUES (:m, :tier, :mda, :from, :to,
                        CAST(:mst AS mandate_status), :authRef, :amt)
                """)
            .param("m", memberId)
            .param("tier", tier)
            .param("mda", row.mda())
            .param("from", memberSince)
            .param("to", leftOn)
            .param("mst", isLeaver ? "ended" : "active")
            .param("authRef", consentId)
            .param("amt", premiumMinor)
            .update();
      }

      var seeded =
          new SeededMember(
              memberId, sponsorId, row.mda(), sponsorSeed.code(), row.serviceNo(),
              cspId, row.grade(), tier, premiumMinor, memberSince, enrolled, display, row.fullName(),
              leftOn);
      seededByMda.computeIfAbsent(row.mda(), k -> new ArrayList<>()).add(seeded);
      byServiceNo.put(row.serviceNo(), seeded);
      idx++;
    }

    var adaeze = byServiceNo.get(ADAEZE_SERVICE_NO);
    if (adaeze != null) {
      seedBeneficiaries(adaeze.id());
    }
    for (var sp : SPONSORS) {
      var sid = sponsorByMda.get(sp.name());
      seedOtherBeneficiaries(sid);
      var mdaMembers = seededByMda.getOrDefault(sp.name(), List.of());
      seedMdaLedgerAndBatches(sp, sid, mdaMembers, periods, userIds);
    }

    seedAllBenefitCases(byServiceNo, userIds);
    seedPaidFuneralAdvance(byServiceNo, userIds);
    // The served benefit amounts: re-seeded here because a demo reset
    // truncates the table, and a migration only runs once — without this a
    // reset would leave the scheme with no priced benefits at all.
    seedBenefitAmounts();
    log.info("seeded {} Federal MDAs (sponsors), {} members across CSP back-office",
        SPONSORS.size(), allRoster.size());
    log.info("  worker OTP logins (each shows only their own Ministry):");
    log.info("    +234 803 100 0001   Adaeze Okafor     (Federal Ministry of Works)");
    log.info("    +234 805 200 0001   Dr. Chinedum Nwosu (Federal Ministry of Health)");
    log.info("    +234 807 300 0001   Prof. Adewale Falola (Federal Ministry of Education)");
    log.info("    +234 809 400 0001   Dr. Adesuwa Ehiagwina (Federal Ministry of Finance)");
    log.info("    +234 802 500 0001   Engr. Abdulkadir Maaji (Federal Ministry of Agriculture)");
    return new SeedSummary(SPONSORS.size(), allRoster.size());
  }

  private void seedMdaLedgerAndBatches(
      SponsorSeed sp,
      UUID sponsorId,
      List<SeededMember> mdaMembers,
      List<LocalDate> periods,
      Map<String, UUID> userIds) {

    var preparerId = userIds.get("sponsor_preparer");
    var approverId = userIds.get("sponsor_approver");
    var adminId = userIds.get("sponsor_admin");
    var activeEnrolled = mdaMembers.stream().filter(SeededMember::enrolled).toList();
    if (activeEnrolled.isEmpty()) {
      return;
    }

    var closed = periods.subList(0, periods.size() - 1);
    var current = periods.getLast();

    for (int i = 0; i < closed.size(); i++) {
      var period = closed.get(i);
      db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", period).query(String.class).single();

      int eligibleCap = Math.max(8, (int) Math.round(activeEnrolled.size() * (0.62 + 0.38 * ((i + 1.0) / closed.size()))));
      var eligible = activeEnrolled.stream().limit(Math.min(activeEnrolled.size(), eligibleCap)).toList();

      long scheduledMinor = eligible.stream().mapToLong(SeededMember::premiumMinor).sum();
      int shortfall = (i == closed.size() - 4) ? 2 : (i == closed.size() - 8 && eligible.size() > 12 ? 1 : 0);

      var cycleId =
          db.sql(
                  """
                  INSERT INTO collection_cycles
                    (sponsor_id, period, state, rail_ref, scheduled_count, scheduled_minor,
                     sent_at, returned_at, closed_at, closed_by)
                  VALUES (:s, :p, 'closed', :ref, :count, :minor,
                          :sent, :ret, :closedAt, :closedBy)
                  ON CONFLICT (sponsor_id, period) DO UPDATE SET state = 'closed'
                  RETURNING id
                  """)
              .param("s", sponsorId).param("p", period)
              .param("ref", "%s/%02d".formatted(sp.code(), period.getMonthValue()))
              .param("count", eligible.size())
              .param("minor", scheduledMinor)
              .param("sent", period.plusDays(3).atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
              .param("ret", period.plusDays(24).atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
              .param("closedAt", period.plusDays(27).atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
              .param("closedBy", approverId)
              .query(UUID.class)
              .single();

      var batchId = insertHistoricalReconciledBatch(
          cycleId, period, sp.name(), eligible, shortfall, preparerId, approverId);

      for (int mIdx = 0; mIdx < eligible.size(); mIdx++) {
        var mem = eligible.get(mIdx);
        boolean missed = mIdx >= eligible.size() - shortfall;
        /*
         * A rejected line posts nothing: the money never arrived, so there
         * is no contribution to confirm. The second-to-last member of a
         * two-shortfall month is the no-deduction row (see below) — crediting
         * them the partial ₦1,000 the other shortfall member received would
         * say money arrived that did not. The partial member (last) is
         * credited the ₦1,000 that did arrive.
         */
        if (shortfall > 1 && mIdx == eligible.size() - 2) {
          continue;
        }
        long creditAmt = missed ? Money.naira(1_000) : mem.premiumMinor();
        db.sql(
                """
                INSERT INTO contributions
                  (member_id, cycle_id, batch_id, period, amount_minor, source, status, rail_ref, received_at)
                VALUES (:m, :c, :b, :p, :amt, 'payroll',
                        CAST(:st AS contribution_status), :ref, :recAt)
                ON CONFLICT DO NOTHING
                """)
            .param("m", mem.id()).param("c", cycleId).param("b", batchId)
            .param("p", period)
            .param("amt", creditAmt)
            .param("st", "confirmed")
            .param("ref", sp.code())
            .param("recAt", period.plusDays(25).atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
            .update();
      }

      if (shortfall > 0 && eligible.size() >= 3) {
        seedExceptionRow(cycleId, eligible.getLast().id(), null, null,
            "Short deduction on monthly payroll run", eligible.getLast().premiumMinor(),
            Money.naira(1_000), "wrong_amount", "waive",
            "Net-pay ceiling prevented full deduction; credited partial arrival",
            preparerId, approverId);
        if (shortfall > 1) {
          seedExceptionRow(cycleId, eligible.get(eligible.size() - 2).id(), null, null,
              "Row omitted by MDA payroll officer due to study leave",
              eligible.get(eligible.size() - 2).premiumMinor(), 0L, "no_deduction",
              "chase", "Confirmed Officer resumed duty next payroll window",
              preparerId, approverId);
        }
      }
    }

    db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", current).query(String.class).single();
    /*
     * The current cycle counts only members still on payroll when the month
     * starts. A leaver — mandate ended, left payroll before this period — is
     * on the register's history and on earlier cycles, but not on this
     * month's schedule: the mandate register and a freshly built batch both
     * leave them out, and the cycle must agree with both. Earlier cycles
     * keep them: they were on payroll then.
     */
    var currentEnrolled =
        activeEnrolled.stream()
            .filter(m -> m.leftOn() == null || !m.leftOn().isBefore(current))
            .toList();
    long currentScheduledMinor = currentEnrolled.stream().mapToLong(SeededMember::premiumMinor).sum();
    String cycleState = "reconciling".equals(sp.batchDemoStage()) || "remitted".equals(sp.batchDemoStage())
        ? "reconciling" : "sent";
    boolean returned = "reconciling".equals(cycleState);

    var openCycleId =
        db.sql(
                """
                INSERT INTO collection_cycles
                  (sponsor_id, period, state, rail_ref, scheduled_count, scheduled_minor,
                   sent_at, returned_at)
                VALUES (:s, :p, CAST(:st AS cycle_state), :ref, :count, :minor,
                        now() - interval '18 days',
                        CASE WHEN :ret THEN now() - interval '2 days' ELSE NULL END)
                RETURNING id
                """)
            .param("s", sponsorId).param("p", current).param("st", cycleState)
            .param("ref", "%s/%02d".formatted(sp.code(), current.getMonthValue()))
            .param("count", currentEnrolled.size())
            .param("minor", currentScheduledMinor)
            .param("ret", returned)
            .query(UUID.class)
            .single();

    seedCurrentCycleStage(sp, openCycleId, current, currentEnrolled, preparerId, approverId);

    db.sql(
            """
            INSERT INTO audit_log (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail, created_at)
            VALUES
              (:prep, 'sponsor_preparer', :s, 'schedule.uploaded', 'cycle', :cid, CAST(:d1 AS jsonb), now() - interval '18 days'),
              (:app,  'sponsor_approver', :s, 'cycle.closed', 'cycle', :cid, CAST(:d2 AS jsonb), now() - interval '28 days'),
              (:adm,  'sponsor_admin',    :s, 'member.enrolled', 'member', :mid, CAST(:d3 AS jsonb), now() - interval '6 days')
            """)
        .param("prep", preparerId).param("app", approverId).param("adm", adminId)
        .param("s", sponsorId).param("cid", openCycleId.toString())
        .param("mid", activeEnrolled.getFirst().cspId())
        .param("d1", "{\"mda\":\"" + sp.name() + "\",\"lines\":" + currentEnrolled.size() + "}")
        .param("d2", "{\"mda\":\"" + sp.name() + "\",\"status\":\"closed\"}")
        .param("d3", "{\"cspId\":\"" + activeEnrolled.getFirst().cspId() + "\"}")
        .update();
  }

  private UUID insertHistoricalReconciledBatch(
      UUID cycleId, LocalDate period, String mda, List<SeededMember> members,
      int shortfall, UUID makerId, UUID checkerId) {
    var total = members.stream().mapToLong(SeededMember::premiumMinor).sum();
    var hash = PayrollBatchService.hashTotal(members.stream().map(SeededMember::serviceNo).toList());
    var batchId =
        db.sql(
                """
                INSERT INTO payroll_batches
                  (cycle_id, batch_type, payroll_month, mda, line_count, total_amount_minor,
                   hash_total, status, created_by, authorised_by, submitted_at, created_at)
                VALUES (:c, 'deduction', :m, :mda, :n, :total, :hash, 'reconciled',
                        :maker, :checker, :sub, :cr)
                RETURNING id
                """)
            .param("c", cycleId).param("m", period).param("mda", mda)
            .param("n", members.size()).param("total", total).param("hash", hash)
            .param("maker", makerId).param("checker", checkerId)
            .param("sub", period.plusDays(4).atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
            .param("cr", period.plusDays(2).atStartOfDay(ZoneOffset.UTC).toOffsetDateTime())
            .query(UUID.class)
            .single();

    for (int i = 0; i < members.size(); i++) {
      var mem = members.get(i);
      /*
       * The two shortfalls are different rows: the last member was deducted
       * short (partial ₦1,000, matching the wrong_amount exception); the one
       * before was not deducted at all (rejected, matching the no_deduction
       * exception). Marking both partial would credit money that never
       * arrived.
       */
      boolean rejected = shortfall > 1 && i == members.size() - 2;
      boolean partial = shortfall > 0 && i == members.size() - 1;
      long actual = rejected ? 0L : partial ? Money.naira(1_000) : mem.premiumMinor();
      db.sql(
              """
              INSERT INTO payroll_batch_lines
                (batch_id, mandate_id, member_id, service_no, csp_id,
                 expected_amount_minor, actual_amount_minor, status, reason)
              SELECT :b, md.mandate_id, :m, :svc, :csp, :exp, :act,
                     :st, :rsn
                FROM mandates md WHERE md.member_id = :m LIMIT 1
              """)
          .param("b", batchId).param("m", mem.id()).param("svc", mem.serviceNo()).param("csp", mem.cspId())
          .param("exp", mem.premiumMinor()).param("act", actual)
          .param("st", rejected ? "rejected" : partial ? "partial" : "matched")
          .param("rsn", rejected
              ? "Row omitted by MDA payroll officer due to study leave"
              : partial ? "Net-pay floor partial remittance" : null)
          .update();
    }
    return batchId;
  }

  private void seedCurrentCycleStage(
      SponsorSeed sp, UUID cycleId, LocalDate current, List<SeededMember> currentEnrolled,
      UUID preparerId, UUID approverId) {
    String stage = sp.batchDemoStage();
    boolean hasReturn = "reconciling".equals(stage) || "remitted".equals(stage);
    boolean hasLeftService = "CSP-114".equals(sp.code()) || "CSP-201".equals(sp.code());
    boolean hasExceptions = hasReturn && currentEnrolled.size() >= 4;

    /*
     * The schedule that went out: one outbound load row for the month, so the
     * timeline's first step agrees with the cycle instead of saying nothing
     * was sent for a month that already has a return. A return without a
     * schedule is the disagreement this seed used to plant.
     */
    seedScheduleLoad(sp, cycleId, current, currentEnrolled, preparerId);

    if (hasReturn) {
      // The return has arrived and been reconciled: the batch is reconciled,
      // with one line per scheduled member saying what the money did.
      insertCurrentReconciledBatch(
          sp, cycleId, current, currentEnrolled, preparerId, approverId, hasLeftService);
    } else {
      var hash = PayrollBatchService.hashTotal(currentEnrolled.stream().map(SeededMember::serviceNo).toList());
      var total = currentEnrolled.stream().mapToLong(SeededMember::premiumMinor).sum();
      var checker = "draft".equals(stage) ? null : approverId;
      var submittedAt = "submitted".equals(stage)
          ? java.time.OffsetDateTime.now(ZoneOffset.UTC).minusDays(3) : null;

      var batchId =
          db.sql(
                  """
                  INSERT INTO payroll_batches
                    (cycle_id, batch_type, payroll_month, mda, line_count, total_amount_minor,
                     hash_total, status, created_by, authorised_by, submitted_at)
                  VALUES (:c, 'deduction', :m, :mda, :n, :total, :hash, :st,
                          :maker, :checker, :sub)
                  RETURNING id
                  """)
              .param("c", cycleId).param("m", current).param("mda", sp.name())
              .param("n", currentEnrolled.size()).param("total", total).param("hash", hash)
              .param("st", stage).param("maker", preparerId).param("checker", checker)
              .param("sub", submittedAt)
              .query(UUID.class)
              .single();

      for (int i = 0; i < currentEnrolled.size(); i++) {
        var mem = currentEnrolled.get(i);
        db.sql(
                """
                INSERT INTO payroll_batch_lines
                  (batch_id, mandate_id, member_id, service_no, csp_id,
                   expected_amount_minor, actual_amount_minor, status, reason)
                SELECT :b, md.mandate_id, :m, :svc, :csp, :exp, :act, :st, :rsn
                  FROM mandates md WHERE md.member_id = :m LIMIT 1
                """)
            .param("b", batchId).param("m", mem.id()).param("svc", mem.serviceNo()).param("csp", mem.cspId())
            .param("exp", mem.premiumMinor()).param("act", null)
            .param("st", "pending").param("rsn", null)
            .update();
      }
    }

    /*
     * Contributions exactly as the ingest posts them: matched in full, a
     * partial at the amount that arrived, nothing where nothing arrived. The
     * exception members are the ones with no full credit — the unmatched
     * member's money arrived under another service number, the left-service
     * and no-deduction members had nothing deducted, and the wrong-amount
     * member had ₦1,500 of ₦6,000 deducted. Crediting any of them in full
     * would say money arrived that did not, and is why Money used to count
     * more credited members than Recon counted reconciled.
     */
    for (int i = 0; i < currentEnrolled.size(); i++) {
      var mem = currentEnrolled.get(i);
      boolean isPartial = hasExceptions && i == currentEnrolled.size() - 2;
      boolean isException =
          hasExceptions
              && (i == 0
                  || (hasLeftService && i == 1)
                  || i == currentEnrolled.size() - 2
                  || i == currentEnrolled.size() - 1);
      boolean confirmed = hasReturn && (!isException || isPartial);
      db.sql(
              """
              INSERT INTO contributions
                (member_id, cycle_id, period, amount_minor, source, status, rail_ref, received_at)
              VALUES (:m, :c, :p, :amt, 'payroll',
                      CAST(:st AS contribution_status), :ref,
                      CASE WHEN :conf THEN now() - interval '2 days' ELSE NULL END)
              """)
          .param("m", mem.id()).param("c", cycleId).param("p", current)
          .param("amt", isPartial ? Money.naira(1_500) : mem.premiumMinor())
          .param("st", confirmed ? "confirmed" : "expected")
          .param("ref", sp.code())
          .param("conf", confirmed)
          .update();
    }

    if (hasExceptions) {
      var first = currentEnrolled.getFirst();
      var second = currentEnrolled.get(1);
      var last = currentEnrolled.getLast();
      var prev = currentEnrolled.get(currentEnrolled.size() - 2);
      seedExceptionRow(cycleId, null, first.displayName().toUpperCase(),
          sp.code().replaceAll("[^0-9]", "") + "99",
          "Name spelling variant against nominal roll", first.premiumMinor(), first.premiumMinor(),
          "unmatched", "reconciling".equals(stage) ? null : "match",
          "reconciling".equals(stage) ? null : "Verified surname & GL against IPPIS extract",
          "reconciling".equals(stage) ? null : preparerId, null);
      seedExceptionRow(cycleId, prev.id(), null, null,
          "Net-pay floor reduced deduction", prev.premiumMinor(), Money.naira(1_500),
          "wrong_amount", "waive", "Salary net-pay cap confirmed on IPPIS schedule",
          preparerId, null);
      seedExceptionRow(cycleId, last.id(), null, null,
          "No line returned in MDA remittance", last.premiumMinor(), 0L,
          "no_deduction", null, null, null, null);
      if (hasLeftService) {
        seedExceptionRow(cycleId, second.id(), null, null,
            "Officer marked seconded/transferred on payroll return",
            second.premiumMinor(), 0L, "left_service", null, null, null, null);
      }
    }
  }

  /*
   * One outbound schedule load for the current cycle, as if an officer had
   * sent the schedule file when the cycle was sent: complete, every row
   * loaded, uploaded by the preparer.
   *
   * <p>No signed record is produced for it: the roll file is written by the
   * load job from the staged rows, and the seed stages none — opening the
   * load's signed record will say it is still being written. Seeding the
   * rows and producing the file is a follow-up, not a reason to leave the
   * month without a schedule.
   */
  private void seedScheduleLoad(
      SponsorSeed sp, UUID cycleId, LocalDate current, List<SeededMember> members, UUID preparerId) {
    db.sql(
            """
            INSERT INTO schedule_batches
              (cycle_id, direction, filename, row_count, parsed_count, rejected, uploaded_by,
               state, staged_count, matched_count, loaded_count, started_at, finished_at, created_at)
            VALUES (:c, 'outbound', :f, :n, :n, '[]'::jsonb, :u,
                    'complete', :n, :n, :n,
                    now() - interval '18 days', now() - interval '18 days', now() - interval '18 days')
            """)
        .param("c", cycleId)
        .param("f", "%s-schedule-%s.csv".formatted(sp.code(), current.toString().substring(0, 7)))
        .param("n", members.size())
        .param("u", preparerId)
        .update();
  }

  /*
   * The deduction batch for a month whose return has arrived, as the ingest
   * and the reconcile step would have left it: reconciled, with one line per
   * scheduled member — matched in full where the money arrived, partial
   * where it arrived short, rejected where nothing arrived for that service
   * number. The exception members are the rejected and partial lines, so the
   * batch, the contributions, and the exceptions queue all say the same
   * thing about the same members. Without a reconciled batch the month can
   * never close: the close gate refuses a month whose batch is not
   * reconciled.
   */
  private void insertCurrentReconciledBatch(
      SponsorSeed sp, UUID cycleId, LocalDate current, List<SeededMember> members,
      UUID preparerId, UUID approverId, boolean hasLeftService) {
    var total = members.stream().mapToLong(SeededMember::premiumMinor).sum();
    var hash = PayrollBatchService.hashTotal(members.stream().map(SeededMember::serviceNo).toList());
    var batchId =
        db.sql(
                """
                INSERT INTO payroll_batches
                  (cycle_id, batch_type, payroll_month, mda, line_count, total_amount_minor,
                   hash_total, status, created_by, authorised_by, submitted_at, created_at)
                VALUES (:c, 'deduction', :m, :mda, :n, :total, :hash, 'reconciled',
                        :maker, :checker, :sub, :cr)
                RETURNING id
                """)
            .param("c", cycleId).param("m", current).param("mda", sp.name())
            .param("n", members.size()).param("total", total).param("hash", hash)
            .param("maker", preparerId).param("checker", approverId)
            .param("sub", java.time.OffsetDateTime.now(ZoneOffset.UTC).minusDays(3))
            .param("cr", java.time.OffsetDateTime.now(ZoneOffset.UTC).minusDays(18))
            .query(UUID.class)
            .single();

    for (int i = 0; i < members.size(); i++) {
      var mem = members.get(i);
      String lStatus;
      Long actual;
      String reason;
      if (i == 0) {
        // The unmatched row: money arrived under a service number that is not
        // this member's, so this member's own line received nothing.
        lStatus = "rejected";
        actual = 0L;
        reason = "No remittance line received for this service number";
      } else if (hasLeftService && i == 1) {
        lStatus = "rejected";
        actual = 0L;
        reason = "Officer left service — no deduction";
      } else if (i == members.size() - 2) {
        lStatus = "partial";
        actual = Math.min(Money.naira(1_500), mem.premiumMinor() - Money.naira(500));
        reason = "Net-pay floor applied by IPPIS";
      } else if (i == members.size() - 1) {
        lStatus = "rejected";
        actual = 0L;
        reason = "Service number absent from MDA return extract";
      } else {
        lStatus = "matched";
        actual = mem.premiumMinor();
        reason = null;
      }
      db.sql(
              """
              INSERT INTO payroll_batch_lines
                (batch_id, mandate_id, member_id, service_no, csp_id,
                 expected_amount_minor, actual_amount_minor, status, reason)
              SELECT :b, md.mandate_id, :m, :svc, :csp, :exp, :act, :st, :rsn
                FROM mandates md WHERE md.member_id = :m LIMIT 1
              """)
          .param("b", batchId).param("m", mem.id()).param("svc", mem.serviceNo()).param("csp", mem.cspId())
          .param("exp", mem.premiumMinor()).param("act", actual)
          .param("st", lStatus).param("rsn", reason)
          .update();
    }
  }

  private void seedExceptionRow(
      UUID cycleId, UUID memberId, String nameAsWritten, String svcAsWritten,
      String railResponse, long expected, long received, String kind,
      String proposedAction, String proposedNote, UUID proposedBy, UUID resolvedBy) {
    db.sql(
            """
            INSERT INTO reconciliation_exceptions
              (cycle_id, member_id, kind, name_as_written, service_no_as_written,
               rail_response, expected_minor, received_minor,
               proposed_action, proposed_note, proposed_by, proposed_at,
               resolved_action, resolved_note, resolved_by, resolved_at)
            VALUES (:c, :m, CAST(:k AS exception_kind), :nw, :sw,
                    :resp, :exp, :rec,
                    CAST(:pa AS exception_action), :pn, :pb,
                    CASE WHEN CAST(:pa AS text) IS NOT NULL THEN now() - interval '1 day' ELSE NULL END,
                    CAST(:ra AS exception_action), :rn, :rb,
                    CASE WHEN CAST(:ra AS text) IS NOT NULL THEN now() - interval '6 hours' ELSE NULL END)
            """)
        .param("c", cycleId).param("m", memberId).param("k", kind)
        .param("nw", nameAsWritten).param("sw", svcAsWritten)
        .param("resp", railResponse).param("exp", expected).param("rec", received)
        .param("pa", proposedAction).param("pn", proposedNote).param("pb", proposedBy)
        .param("ra", resolvedBy != null ? proposedAction : null)
        .param("rn", resolvedBy != null ? "Verified & committed by approver" : null)
        .param("rb", resolvedBy)
        .update();
  }

  private void seedAllBenefitCases(Map<String, SeededMember> byServiceNo, Map<String, UUID> userIds) {
    var year = LocalDate.now(ZoneOffset.UTC).getYear();
    var assessorId = userIds.get("assessor");
    var opsId = userIds.get("csp_admin");

    record CaseSeed(String ref, String serviceNo, String status, String relation, long amountMinor, int daysAgo, boolean docsAllReceived) {}
    var seeds =
        List.of(
            new CaseSeed("BEN-%d-0091".formatted(year), DECEASED_SERVICE_NO, "verifying", "Spouse", Money.naira(5_000_000), 4, true),
            new CaseSeed("BEN-%d-0092".formatted(year), "6101003", "approved", "Spouse", Money.naira(10_000_000), 12, true),
            new CaseSeed("BEN-%d-0093".formatted(year), "6101012", "paid", "Daughter", Money.naira(20_000_000), 45, true),
            new CaseSeed("BEN-%d-0094".formatted(year), "6201001", "paid", "Spouse", Money.naira(20_000_000), 72, true),
            new CaseSeed("BEN-%d-0095".formatted(year), "6201017", "verifying", "Son", Money.naira(10_000_000), 6, true),
            new CaseSeed("BEN-%d-0096".formatted(year), "6301008", "paid", "Spouse", Money.naira(20_000_000), 29, true),
            new CaseSeed("BEN-%d-0097".formatted(year), "6301015", "reported", "Spouse", Money.naira(5_000_000), 2, false),
            new CaseSeed("BEN-%d-0098".formatted(year), "6401009", "declined", "Brother", Money.naira(5_000_000), 34, true));

    for (var s : seeds) {
      var mem = byServiceNo.get(s.serviceNo());
      if (mem == null) continue;
      boolean decided = "approved".equals(s.status()) || "paid".equals(s.status()) || "declined".equals(s.status());
      boolean paid = "paid".equals(s.status());
      var caseId =
          db.sql(
                  """
                  INSERT INTO benefit_cases
                    (case_ref, member_id, status, reporter_relation, amount_minor,
                     decision, decision_note, decided_by, decided_at,
                     payout_bank_code, payout_account_number, payout_account_name,
                     payout_session_id, paid_by, paid_at, created_at)
                  VALUES (:ref, :m, CAST(:st AS benefit_case_status), :rel, :amt,
                          :dec, :dnote, :dby,
                          CASE WHEN CAST(:dec AS text) IS NOT NULL THEN now() - CAST(:ddays AS interval) ELSE NULL END,
                          :bank, :acct, :aname, :psess, :pby,
                          CASE WHEN :paid THEN now() - CAST(:pdays AS interval) ELSE NULL END,
                          now() - CAST(:cdays AS interval))
                  RETURNING id
                  """)
              .param("ref", s.ref()).param("m", mem.id()).param("st", s.status())
              .param("rel", s.relation()).param("amt", s.amountMinor())
              .param("dec", decided ? ("declined".equals(s.status()) ? "decline" : "approve") : null)
              .param("dnote", decided ? ("declined".equals(s.status()) ? "Claimant not on nominated beneficiary list" : "NIMC & service records verified") : null)
              .param("dby", decided ? assessorId : null)
              .param("ddays", Math.max(1, s.daysAgo() - 2) + " days")
              .param("bank", paid ? "011" : null)
              .param("acct", paid ? "0012345678" : null)
              .param("aname", paid ? "Nominated Family Account" : null)
              .param("psess", paid ? "NIBSS-" + s.ref() : null)
              .param("pby", paid ? opsId : null)
              .param("paid", paid)
              .param("pdays", Math.max(0, s.daysAgo() - 1) + " days")
              .param("cdays", s.daysAgo() + " days")
              .query(UUID.class)
              .single();

      db.sql(
              """
              INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, note, occurred_at)
              VALUES (:c, 'reported', 'done', 'You told us', now() - CAST(:d AS interval))
              """)
          .param("c", caseId).param("d", s.daysAgo() + " days").update();

      if (s.docsAllReceived()) {
        db.sql(
                """
                INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, note, occurred_at)
                VALUES (:c, 'documents_received', 'done', 'We received your papers', now() - CAST(:d AS interval))
                """)
            .param("c", caseId).param("d", Math.max(1, s.daysAgo() - 1) + " days").update();
        db.sql(
                """
                INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, note, occurred_at)
                VALUES (:c, 'verifying', :vst, 'We are checking them', now() - CAST(:d AS interval))
                """)
            .param("c", caseId).param("vst", "verifying".equals(s.status()) ? "current" : "done")
            .param("d", Math.max(1, s.daysAgo() - 2) + " days").update();
      }
      if (paid) {
        db.sql(
                """
                INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, note, occurred_at)
                VALUES (:c, 'paid', 'done', 'Settled via NIBSS', now() - CAST(:d AS interval))
                """)
            .param("c", caseId).param("d", Math.max(0, s.daysAgo() - 1) + " days").update();
      }

      for (var key : List.of("death_certificate", "claimant_id")) {
        if (s.docsAllReceived()) {
          var title = "death_certificate".equals(key)
              ? "Death certificate (demo copy)"
              : "Claimant identity (demo copy)";
          var storageKey = "benefit-cases/%s/%s/%s.pdf".formatted(caseId, key, UUID.randomUUID());
          var pdf = demoPdf(title, mem.fullName(), mem.cspId(), "A demo copy for the console, not a real document.");
          storeDemoEvidence(storageKey, pdf);
          db.sql(
                  """
                  INSERT INTO benefit_case_documents
                    (benefit_case_id, doc_key, state, filename, content_type, byte_size,
                     storage_key, uploaded_at)
                  VALUES (:c, :k, 'received', :f, 'application/pdf', :size, :key,
                          now() - interval '2 days')
                  """)
              .param("c", caseId).param("k", key)
              .param("f", key + ".pdf").param("size", pdf.length).param("key", storageKey)
              .update();
        } else {
          db.sql(
                  """
                  INSERT INTO benefit_case_documents (benefit_case_id, doc_key, state, uploaded_at)
                  VALUES (:c, :k, 'required', NULL)
                  """)
              .param("c", caseId).param("k", key)
              .update();
        }
      }
    }
  }

  /**
   * The benefit amounts the scheme pays, at the proposal's figures.
   *
   * <p>The same rows V25/V26 seed. A reset truncates them, so they are
   * re-inserted here rather than left to a migration that will not run
   * again — and an admin's edits are deliberately lost by a reset, because
   * a reset is a return to the clean demo.
   */
  private void seedBenefitAmounts() {
    db.sql(
            """
            INSERT INTO benefit_amounts (kind, contribution_naira, amount_minor, meta) VALUES
              ('death',         1500, 300000000, NULL),
              ('death',         2500, 500000000, NULL),
              ('death',         4000, 1000000000, NULL),
              ('death',         6000, 1500000000, NULL),
              ('accidental_death', 1500, 300000000, NULL),
              ('accidental_death', 2500, 500000000, NULL),
              ('accidental_death', 4000, 1000000000, NULL),
              ('accidental_death', 6000, 1500000000, NULL),
              ('disability',    1500, 300000000, NULL),
              ('disability',    2500, 500000000, NULL),
              ('disability',    4000, 1000000000, NULL),
              ('disability',    6000, 1500000000, NULL),
              ('accident',      1500, 15000000, NULL),
              ('accident',      2500, 25000000, NULL),
              ('accident',      4000, 50000000, NULL),
              ('accident',      6000, 100000000, NULL),
              ('sickness',      1500, 25000000, NULL),
              ('sickness',      2500, 50000000, NULL),
              ('sickness',      4000, 75000000, NULL),
              ('sickness',      6000, 100000000, NULL),
              ('funeral_advance', 0, 25000000, NULL),
              ('education_support', 0, 25000000, NULL),
              ('temporary_disability', 0, 5000000, '{"max_weeks": 12}'::jsonb)
            ON CONFLICT (kind, contribution_naira) DO NOTHING
            """)
        .update();
  }

  /**
   * A funeral advance already paid, on the same member as the verifying
   * death case (BEN-…-0091).
   *
   * <p>The advance is additional, not deducted (proposal §9.6): when the
   * assessor approves that death case, the family benefit is ₦5,000,000
   * in full, and the ₦250,000 already paid stays paid on top of it. The
   * seeded pair is how the console shows an advance already paid beside
   * the death case it belongs to.
   */
  private void seedPaidFuneralAdvance(Map<String, SeededMember> byServiceNo, Map<String, UUID> userIds) {
    var year = LocalDate.now(ZoneOffset.UTC).getYear();
    var mem = byServiceNo.get(DECEASED_SERVICE_NO);
    if (mem == null) {
      return;
    }
    var assessorId = userIds.get("assessor");
    var opsId = userIds.get("csp_admin");
    var ref = "BEN-%d-0090".formatted(year);
    var caseId =
        db.sql(
                """
                INSERT INTO benefit_cases
                  (case_ref, member_id, kind, status, reporter_relation, amount_minor,
                   decision, decision_note, decided_by, decided_at,
                   payout_bank_code, payout_account_number, payout_account_name,
                   payout_session_id, paid_by, paid_at, created_at)
                VALUES (:ref, :m, 'funeral_advance', 'paid', 'Spouse', :amt,
                        'approve', 'Hospital notification verified', :dby, now() - interval '6 days',
                        '011', '0012345678', 'Nominated Family Account', :psess, :pby,
                        now() - interval '5 days', now() - interval '7 days')
                RETURNING id
                """)
            .param("ref", ref)
            .param("m", mem.id())
            .param("amt", Money.naira(250_000))
            .param("dby", assessorId)
            .param("psess", "NIBSS-" + ref)
            .param("pby", opsId)
            .query(UUID.class)
            .single();

    db.sql(
            """
            INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, note, occurred_at)
            VALUES (:c, 'reported', 'done', 'You told us', now() - interval '7 days'),
                   (:c, 'documents_received', 'done', 'We received your papers', now() - interval '6 days'),
                   (:c, 'approved', 'done', 'Hospital notification verified', now() - interval '6 days'),
                   (:c, 'paid', 'done', 'Settled via NIBSS', now() - interval '5 days')
            """)
        .param("c", caseId)
        .update();

    for (var key : List.of("death_notification", "claimant_id", "member_id_card")) {
      var title =
          switch (key) {
            case "death_notification" -> "Notification of death (demo copy)";
            case "claimant_id" -> "Claimant identity (demo copy)";
            default -> "Member identity (demo copy)";
          };
      var storageKey = "benefit-cases/%s/%s/%s.pdf".formatted(caseId, key, UUID.randomUUID());
      var pdf = demoPdf(title, mem.fullName(), mem.cspId(), "A demo copy for the console, not a real document.");
      storeDemoEvidence(storageKey, pdf);
      db.sql(
              """
              INSERT INTO benefit_case_documents
                (benefit_case_id, doc_key, state, filename, content_type, byte_size,
                 storage_key, uploaded_at)
              VALUES (:c, :k, 'received', :f, 'application/pdf', :size, :key,
                      now() - interval '6 days')
              """)
          .param("c", caseId).param("k", key)
          .param("f", key + ".pdf").param("size", pdf.length).param("key", storageKey)
          .update();
    }
  }

  private static String tierFor(String grade, int idx) {
    if (grade != null && grade.startsWith("GL")) {
      try {
        int gl = Integer.parseInt(grade.substring(2));
        if (gl >= 15) return "executive";
        if (gl >= 12) return "enhanced";
        if (gl >= 7) return (idx % 3 == 0) ? "enhanced" : "standard";
        return "basic";
      } catch (NumberFormatException ignored) {
        return "standard";
      }
    }
    return "standard";
  }

  private static String leaveReasonFor(String serviceNo) {
    return switch (serviceNo) {
      case "5512029" -> "retired";
      case "6101017" -> "transferred";
      case "6201027" -> "resigned";
      default -> "dismissed";
    };
  }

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
   * A named next of kin for every enrolled member except Adaeze - hers are
   * seeded by name in {@link #seedBeneficiaries} - and except the three on
   * the chase list, who have named nobody. Shares total 100 per member.
   *
   * <p>Sani Ibrahim Garba is excepted from the generic row as well: his nominated
   * beneficiary is Hafsat Sani Garba (payout.csv CASE-2026-0001, DEMO.md step 6),
   * so the death-benefit case's reporter - his spouse - matches the nomination
   * on record, which is what the decision step verifies (§7 step 2).
   */
  private void seedOtherBeneficiaries(UUID sponsorId) {
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            SELECT m.id, 'Next of kin for ' || m.full_name, 'Spouse', 100, 1
              FROM members m
             WHERE m.sponsor_id = :s
               AND m.status = 'enrolled'
               AND m.service_no <> :adaeze
               AND NOT (m.service_no = ANY(:withoutList))
               AND m.service_no <> :deceased
            """)
        .param("s", sponsorId)
        .param("adaeze", ADAEZE_SERVICE_NO)
        .param("deceased", DECEASED_SERVICE_NO)
        .param("withoutList", WITHOUT_BENEFICIARY_SERVICE_NOS.toArray(String[]::new))
        .update();
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            SELECT m.id, 'Hafsat Sani Garba', 'Spouse', 100, 1
              FROM members m
             WHERE m.sponsor_id = :s AND m.service_no = :deceased AND m.status = 'enrolled'
            """)
        .param("s", sponsorId)
        .param("deceased", DECEASED_SERVICE_NO)
        .update();
  }

  private static List<LocalDate> periods(int count) {
    var thisMonth = LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1);
    return java.util.stream.IntStream.range(0, count)
        .mapToObj(i -> thisMonth.minusMonths(count - 1L - i))
        .toList();
  }
}
