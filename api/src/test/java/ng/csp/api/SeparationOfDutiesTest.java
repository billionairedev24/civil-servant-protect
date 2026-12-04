package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.identity.Permission;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.config.RlsScope;
import ng.csp.api.benefit.api.BenefitCaseService;
import ng.csp.api.sponsor.api.SponsorService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;

/**
 * The rules that make the console defensible, against a real Postgres.
 *
 * <p>Driven through the services rather than over HTTP, because that is where the rules live: the
 * maker–checker aspect wraps the service call, and everything else is enforced by the database. The
 * HTTP layer only decides which of these to call.
 *
 * <p>Every assertion here is a rule someone could reasonably argue away in review — "just let the
 * preparer approve it, they know what they're doing" — so each one is pinned by a test that says
 * what goes wrong when it is removed.
 */
@SpringBootTest
@ActiveProfiles("test")
class SeparationOfDutiesTest {

  @Autowired SponsorService sponsors;
  @Autowired BenefitCaseService cases;
  @Autowired JdbcClient db;

  private UUID sponsorId;
  private UUID otherSponsorId;
  private UUID memberId;
  private UUID cycleId;
  private UUID exceptionId;
  private SessionUser preparer;
  private SessionUser approver;
  private SessionUser viewer;
  private SessionUser operations;
  private int nextCase = 1000;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of("integration_calls", "audit_log", "reconciliation_exceptions", "schedule_batches", "benefit_case_documents",
            "benefit_case_stages", "benefit_cases", "beneficiary_events", "beneficiaries", "dependants",
            "contributions", "collection_cycles", "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    sponsorId = sponsor("federal", "Fed. Min. of Education", "CSP-114");
    otherSponsorId = sponsor("federal", "Federal Ministry of Works", "CSP-207");

    memberId =
        db.sql(
                """
                INSERT INTO members
                  (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth,
                   msisdn, tier, member_since, status, enrolled_at, mda)
                VALUES ('CSP-114-88214', :s, '4471208', 'Adaeze Nkiru Okafor', 'Adaeze Okafor',
                        DATE '1987-11-04', '+2348030000214', 'standard', DATE '2025-08-01',
                        'enrolled', DATE '2025-08-01', 'Fed. Min. of Education')
                RETURNING id
                """)
            .param("s", sponsorId)
            .query(UUID.class)
            .single();

    preparer = new SessionUser(user("Amina Bello", "sponsor_preparer"), Role.SPONSOR_PREPARER, null, sponsorId, null);
    approver = new SessionUser(user("Musa Danjuma", "sponsor_approver"), Role.SPONSOR_APPROVER, null, sponsorId, null);
    viewer = new SessionUser(user("Ngozi Eze", "sponsor_viewer"), Role.SPONSOR_VIEWER, null, sponsorId, null);
    // Unscoped: operations pays across every rail, and the replay log is only
    // readable unscoped in any case.
    operations = new SessionUser(unscopedUser("CSP Operations", "csp_admin"), Role.CSP_ADMIN, null, null, null);

    var period = LocalDate.now().withDayOfMonth(1);
    db.sql("SELECT csp.ensure_contribution_partition(:p)").param("p", period).query(String.class).single();
    cycleId =
        db.sql(
                """
                INSERT INTO collection_cycles (sponsor_id, period, state, rail_ref, returned_at)
                VALUES (:s, :p, 'reconciling', 'CSP-114/09', now()) RETURNING id
                """)
            .param("s", sponsorId).param("p", period)
            .query(UUID.class)
            .single();

    exceptionId =
        db.sql(
                """
                INSERT INTO reconciliation_exceptions
                  (cycle_id, member_id, kind, expected_minor, received_minor)
                VALUES (:c, :m, 'no_deduction', 250000, 0) RETURNING id
                """)
            .param("c", cycleId).param("m", memberId)
            .query(UUID.class)
            .single();

    // The seeded month is one whose return arrived and whose deduction batch
    // was reconciled — the state the close gate requires. Without it the
    // happy-path close below would be refused for the wrong reason.
    db.sql(
            """
            INSERT INTO payroll_batches
              (cycle_id, batch_type, payroll_month, mda, line_count,
               total_amount_minor, hash_total, status, created_by, authorised_by, submitted_at)
            VALUES (:c, 'deduction', :p, 'Fed. Min. of Education', 1,
                    250000, 'seed', 'reconciled', :maker, :checker, now())
            """)
        .param("c", cycleId)
        .param("p", period)
        .param("maker", preparer.userId())
        .param("checker", approver.userId())
        .update();
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  // ── Maker–checker ──────────────────────────────────────────────────────────

  @Test
  @DisplayName("a preparer proposes and cannot commit — that is the whole control")
  void preparerCannotCommit() {
    sponsors.propose(preparer, exceptionId, "waive", "member left service in July, payroll confirmed");

    assertThat(proposedAction()).isEqualTo("waive");
    assertThat(resolvedAction()).isNull();

    assertThatThrownBy(() -> sponsors.resolve(preparer, exceptionId, "approving my own work", null))
        .hasMessageContaining("cannot commit");
  }

  @Test
  @DisplayName("an approver cannot commit an exception nobody has worked")
  void approverCannotActAlone() {
    assertThatThrownBy(() -> sponsors.resolve(approver, exceptionId, "clearing this myself", null))
        .hasMessageContaining("Nobody has proposed");
  }

  @Test
  @DisplayName("the same person cannot be both halves, even holding both permissions")
  void makerCannotBeChecker() {
    // An approver may legitimately also prepare. What they may not do is
    // approve the thing they themselves proposed.
    sponsors.propose(approver, exceptionId, "waive", "I worked this one myself");

    assertThatThrownBy(() -> sponsors.resolve(approver, exceptionId, "and approving it too", null))
        .hasMessageContaining("You proposed this");
  }

  @Test
  @DisplayName("a viewer holds no writing permission at all")
  void viewerIsReadOnly() {
    assertThat(viewer.role().can(Permission.SPONSOR_READ)).isTrue();
    assertThat(viewer.role().can(Permission.EXCEPTION_PROPOSE)).isFalse();
    assertThat(viewer.role().can(Permission.EXCEPTION_RESOLVE)).isFalse();
    assertThat(viewer.role().can(Permission.CYCLE_CLOSE)).isFalse();
    assertThat(viewer.role().can(Permission.BATCH_BUILD)).isFalse();
    assertThat(viewer.role().can(Permission.BATCH_AUTHORISE)).isFalse();
  }

  @Test
  @DisplayName("an admin hands out authority but cannot approve money with it")
  void adminIsNotASuperset() {
    var admin = Role.SPONSOR_ADMIN;
    assertThat(admin.can(Permission.ROLES_MANAGE)).isTrue();
    assertThat(admin.can(Permission.MEMBERS_MANAGE)).isTrue();
    // Otherwise one account is both halves of the two-person rule.
    assertThat(admin.can(Permission.EXCEPTION_RESOLVE)).isFalse();
    assertThat(admin.can(Permission.CYCLE_CLOSE)).isFalse();
    assertThat(admin.can(Permission.BATCH_AUTHORISE)).isFalse();
  }

  @Test
  @DisplayName("preparer proposes, approver commits, cycle closes")
  void theHappyPathTakesTwoPeople() {
    sponsors.propose(preparer, exceptionId, "match", "service number was one digit out");
    var outcome = sponsors.resolve(approver, exceptionId, "checked against the July file, agreed", null);

    assertThat(outcome.memberState()).isEqualTo("in_force");
    assertThat(resolvedAction()).isEqualTo("match");

    var closed = sponsors.closeCycle(approver, cycleId, sponsorId);
    assertThat(closed.closed()).isTrue();
  }

  @Test
  @DisplayName("a cycle cannot close while an exception is undecided")
  void openExceptionsBlockTheCycle() {
    assertThatThrownBy(() -> sponsors.closeCycle(approver, cycleId, sponsorId))
        .hasMessageContaining("need a decision");
  }

  @Test
  @DisplayName("a cycle cannot close before the return file has arrived")
  void closeRequiresTheReturnFile() {
    var sentCycle =
        db.sql(
                """
                INSERT INTO collection_cycles (sponsor_id, period, state, rail_ref)
                VALUES (:s, :p, 'sent', 'CSP-114/10') RETURNING id
                """)
            .param("s", sponsorId)
            .param("p", LocalDate.now().withDayOfMonth(1).plusMonths(1))
            .query(UUID.class)
            .single();

    // Zero exceptions, freshly sent — the exact cycle the old code would
    // have closed with nothing behind it.
    assertThatThrownBy(() -> sponsors.closeCycle(approver, sentCycle, sponsorId))
        .hasMessageContaining("return file");
  }

  @Test
  @DisplayName("a cycle cannot close while its batch is not reconciled")
  void closeRequiresAReconciledBatch() {
    var returnedCycle =
        db.sql(
                """
                INSERT INTO collection_cycles (sponsor_id, period, state, rail_ref, returned_at)
                VALUES (:s, :p, 'reconciling', 'CSP-114/11', now()) RETURNING id
                """)
            .param("s", sponsorId)
            .param("p", LocalDate.now().withDayOfMonth(1).plusMonths(2))
            .query(UUID.class)
            .single();

    // The return arrived, but no deduction batch was reconciled for it.
    assertThatThrownBy(() -> sponsors.closeCycle(approver, returnedCycle, sponsorId))
        .hasMessageContaining("not been reconciled");
  }

  // ── Scope ──────────────────────────────────────────────────────────────────

  @Test
  @DisplayName("the URL check and the row policies are two independent defences")
  void sponsorScopeIsEnforcedTwice() {
    // First defence: the request is refused for naming someone else's sponsor.
    assertThatThrownBy(() -> preparer.assertSponsorScope(otherSponsorId))
        .hasMessageContaining("not yours");

    // Second: even with that check gone, the rows are not there to be read.
    // The service does not throw here — it simply finds nothing, which is the
    // failure mode to want.
    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(sponsors.roster(otherSponsorId, null, 50).members()).isEmpty();
    assertThat(sponsors.roster(sponsorId, null, 50).members()).hasSize(1);
    // The chip counts are scoped the same way. A count that leaked across rails
    // would tell an officer how many members another MDA has.
    assertThat(sponsors.roster(otherSponsorId, null, 50).counts().all()).isZero();
  }

  @Test
  @DisplayName("the role these tests connect as cannot bypass row-level security")
  void theRoleIsSubjectToItsOwnPolicies() {
    /*
     * First, because everything below it is meaningless otherwise.
     *
     * A superuser — or any role with rolbypassrls — does not have policies
     * applied to it. They are not consulted at all. Every assertion in this
     * class about one employer not seeing another's people would then pass or
     * fail for reasons having nothing to do with the policies being tested, and
     * the dangerous direction is the quiet one: a suite that proves nothing
     * while reporting that it proved something.
     *
     * This is not only a test concern. An application connecting as a superuser
     * has no row-level security in production either, whatever the schema says.
     */
    var bypasses =
        db.sql(
                """
                SELECT rolsuper OR rolbypassrls
                  FROM pg_roles WHERE rolname = current_user
                """)
            .query(Boolean.class)
            .single();

    assertThat(bypasses)
        .as(
            "This suite is connected as a role that bypasses row-level security, so none of it "
                + "means anything. Postgres does not apply policies to a superuser or to a role "
                + "with BYPASSRLS. Create the application role as an ordinary one — see "
                + "deploy/local/init-db.sql.")
        .isFalse();
  }

  @Test
  @DisplayName("row-level security hides another sponsor's members even from a raw query")
  void rowLevelSecurityHidesOtherRails() {
    RlsScope.set(RlsScope.forSponsor(otherSponsorId));
    assertThat(countMembers()).isZero();

    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(countMembers()).isOne();
  }

  @Test
  @DisplayName("a sponsor cannot see who a member leaves their money to")
  void beneficiariesAreNotTheEmployersBusiness() {
    RlsScope.set(RlsScope.system());
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            VALUES (:m, 'Chinedu Okafor', 'Spouse', 60, 0),
                   (:m, 'Ngozi Okafor', 'Daughter', 40, 1)
            """)
        .param("m", memberId)
        .update();

    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(countBeneficiaries()).isZero();

    RlsScope.set(RlsScope.forMember(memberId));
    assertThat(countBeneficiaries()).isEqualTo(2);
  }

  // ── The ledger and the trail ───────────────────────────────────────────────

  @Test
  @DisplayName("the ledger refuses to be rewritten")
  void ledgerIsAppendOnly() {
    RlsScope.set(RlsScope.system());
    db.sql(
            """
            INSERT INTO contributions (member_id, period, amount_minor, source, status)
            VALUES (:m, :p, 250000, 'payroll', 'confirmed')
            """)
        .param("m", memberId).param("p", LocalDate.now().withDayOfMonth(1))
        .update();

    assertThatThrownBy(() -> db.sql("UPDATE contributions SET amount_minor = 1").update())
        .hasMessageContaining("append-only");
    assertThatThrownBy(() -> db.sql("DELETE FROM contributions").update())
        .hasMessageContaining("append-only");
  }

  @Test
  @DisplayName("a contribution lands in its month's partition")
  void contributionsArePartitionedByMonth() {
    RlsScope.set(RlsScope.system());
    var period = LocalDate.now().withDayOfMonth(1);
    db.sql(
            """
            INSERT INTO contributions (member_id, period, amount_minor, source, status)
            VALUES (:m, :p, 250000, 'payroll', 'confirmed')
            """)
        .param("m", memberId).param("p", period)
        .update();

    var partition =
        db.sql("SELECT tableoid::regclass::text FROM contributions LIMIT 1")
            .query(String.class)
            .single();
    assertThat(partition).isEqualTo("contributions_%d_%02d".formatted(period.getYear(), period.getMonthValue()));
  }

  @Test
  @DisplayName("the audit trail notices a row removed behind its back")
  void auditChainDetectsTampering() {
    RlsScope.set(RlsScope.system());
    for (var action : List.of("cycle.opened", "exception.waive", "cycle.closed")) {
      db.sql(
              """
              INSERT INTO audit_log (actor_user_id, actor_role, sponsor_id, action, detail)
              VALUES (:u, 'sponsor_approver', :s, :a, '{}'::jsonb)
              """)
          .param("u", approver.userId()).param("s", sponsorId).param("a", action)
          .update();
    }
    assertThat(brokenAt()).isNull();

    // As someone with enough rights would actually do it: disable the guard first.
    db.sql("ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only").update();
    db.sql("DELETE FROM audit_log WHERE action = 'exception.waive'").update();
    db.sql("ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only").update();

    assertThat(brokenAt()).isNotNull();
  }

  @Test
  @DisplayName("a split that does not reach 100% is refused when the transaction settles")
  void sharesMustReachOneHundred() {
    RlsScope.set(RlsScope.system());
    assertThatThrownBy(
            () ->
                db.sql(
                        """
                        INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
                        VALUES (:m, 'Chinedu Okafor', 'Spouse', 60, 0),
                               (:m, 'Ngozi Okafor', 'Daughter', 30, 1)
                        """)
                    .param("m", memberId)
                    .update())
        .hasMessageContaining("not 100%");
  }

  @Test
  @DisplayName("a named beneficiary holding nothing is allowed — that is why confirmation exists")
  void aBeneficiaryMayHoldNoShare() {
    RlsScope.set(RlsScope.system());
    assertThatCode(
            () ->
                db.sql(
                        """
                        INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
                        VALUES (:m, 'Chinedu Okafor', 'Spouse', 60, 0),
                               (:m, 'Ngozi Okafor', 'Daughter', 40, 1),
                               (:m, 'Emeka Okafor', 'Son', 0, 2)
                        """)
                    .param("m", memberId)
                    .update())
        .doesNotThrowAnyException();
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private UUID sponsor(String type, String name, String code) {
    return db.sql(
            """
            INSERT INTO sponsors (type, name, short_name, tag, method, rail_code, rail_label, collection_day)
            VALUES (CAST(:t AS sponsor_type), :n, :n, 'TAG', 'payroll', :c, :c, 28)
            RETURNING id
            """)
        .param("t", type).param("n", name).param("c", code)
        .query(UUID.class)
        .single();
  }

  private UUID user(String name, String role) {
    return db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, role, sponsor_id)
            VALUES (:sub, :n, CAST(:r AS user_role), :s) RETURNING id
            """)
        .param("sub", "kc-" + name.replace(' ', '-'))
        .param("n", name).param("r", role).param("s", sponsorId)
        .query(UUID.class)
        .single();
  }

  // ── Paying a benefit case ─────────────────────────────────────────────────────────

  @Test
  @DisplayName("a benefit case that has not been decided cannot be paid")
  void undecidedCaseCannotBePaid() {
    var ref = openApprovableCase("verifying");

    assertThatThrownBy(() -> cases.pay(operations, ref, "058", "0123456789"))
        .hasMessageContaining("Only an approved benefit case can be paid");

    // And nothing went out. An instruction that was refused must leave no
    // record of having been sent, or the replay log stops meaning anything.
    assertThat(payoutCalls(ref)).isZero();
  }

  @Test
  @DisplayName("the benefit officer who approved a benefit case cannot also send the money")
  void payerIsNotDecider() {
    var ref = openApprovableCase("approved");
    db.sql("UPDATE benefit_cases SET decided_by = :u WHERE case_ref = :ref")
        .param("u", operations.userId()).param("ref", ref)
        .update();

    assertThatThrownBy(() -> cases.pay(operations, ref, "058", "0123456789"))
        .hasMessageContaining("You decided this benefit case");
  }

  @Test
  @DisplayName("the database refuses a paid case whose payer is its decider, whatever the service did")
  void payerIsNotDeciderInTheDatabaseToo() {
    var ref = openApprovableCase("approved");
    assertThatThrownBy(
            () ->
                db.sql(
                        """
                        UPDATE benefit_cases
                           SET decided_by = :u, paid_by = :u, paid_at = now(),
                               payout_session_id = 'x', payout_account_number = '0123456789'
                         WHERE case_ref = :ref
                        """)
                    .param("u", operations.userId()).param("ref", ref)
                    .update())
        .hasMessageContaining("payer_is_not_decider");
  }

  @Test
  @DisplayName("paying works, records the bank's name for the account, and cannot be repeated")
  void payingIsIdempotent() {
    var ref = openApprovableCase("approved");

    var paid = cases.pay(operations, ref, "058", "0123456789");
    assertThat(paid.status()).isEqualTo("paid");
    assertThat(paid.sessionId()).isNotBlank();
    // The name stored is the one the bank returned, not the one supplied —
    // that is what catches a transposed digit.
    assertThat(paid.accountName()).isEqualTo("STUB ACCOUNT HOLDER");

    assertThatThrownBy(() -> cases.pay(operations, ref, "058", "0123456789"))
        .hasMessageContaining("already been paid");

    // One transfer instruction, not two.
    assertThat(payoutCalls(ref)).isEqualTo(1);
  }

  @Test
  @DisplayName("the replay log keeps the account's last four and never the whole number")
  void replayLogIsRedacted() {
    var ref = openApprovableCase("approved");
    cases.pay(operations, ref, "058", "0123456789");

    var request =
        db.sql(
                """
                SELECT request::text FROM integration_calls
                 WHERE system = 'payout' AND operation = 'transfer' AND subject = :ref
                """)
            .param("ref", ref)
            .query(String.class)
            .single();

    assertThat(request).contains("••••6789").doesNotContain("0123456789");
  }

  private String openApprovableCase(String status) {
    // The schema pins the shape of a case reference — BEN-yyyy-nnnn — so the
    // test has to mint a real one rather than an obviously-fake string.
    var ref = "BEN-2026-%04d".formatted(nextCase++);
    db.sql(
            """
            INSERT INTO benefit_cases (case_ref, member_id, status, amount_minor)
            VALUES (:ref, :m, CAST(:s AS benefit_case_status), 500000000)
            """)
        .param("ref", ref).param("m", memberId).param("s", status)
        .update();
    return ref;
  }

  private int payoutCalls(String ref) {
    return db.sql(
            """
            SELECT count(*)::int FROM integration_calls
             WHERE system = 'payout' AND operation = 'transfer' AND subject = :ref
            """)
        .param("ref", ref)
        .query(Integer.class)
        .single();
  }

  private UUID unscopedUser(String name, String role) {
    return db.sql(
            """
            INSERT INTO users (oidc_subject, full_name, role)
            VALUES (:sub, :n, CAST(:r AS user_role)) RETURNING id
            """)
        .param("sub", "kc-" + name.replace(' ', '-'))
        .param("n", name).param("r", role)
        .query(UUID.class)
        .single();
  }

  // ── What a sponsor may know, about rows they may not read ──────────────────

  @Test
  @DisplayName("a sponsor sees that a member has nominated somebody, and not who")
  void sponsorSeesTheFlagAndNotTheNames() {
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            VALUES (:m, 'Chinedu Okafor', 'Spouse', 100, 0)
            """)
        .param("m", memberId)
        .update();

    RlsScope.set(RlsScope.forSponsor(sponsorId));

    // The flag is on the member row, which the sponsor may read.
    assertThat(sponsors.roster(sponsorId, null, 50).members().getFirst().hasBeneficiary()).isTrue();
    assertThat(sponsors.roster(sponsorId, null, 50).counts().noBeneficiary()).isZero();

    // The names are not, and are not reachable by asking directly either.
    var names =
        db.sql("SELECT count(*)::int FROM beneficiaries WHERE member_id = :m")
            .param("m", memberId)
            .query(Integer.class)
            .single();
    assertThat(names).isZero();
  }

  @Test
  @DisplayName("a member with nobody nominated is counted, which a subquery under RLS could not do")
  void unnominatedMembersAreCounted() {
    /*
     * The bug this pins: `NOT EXISTS (SELECT 1 FROM beneficiaries ...)` run by a
     * sponsor sees no beneficiaries at all, so it was true for every member
     * alive. The dashboard reported that nobody on the payroll had named
     * anyone — and it looked like a number rather than an error.
     */
    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(sponsors.roster(sponsorId, null, 50).counts().noBeneficiary()).isEqualTo(1);

    RlsScope.set(RlsScope.system());
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            VALUES (:m, 'Chinedu Okafor', 'Spouse', 100, 0)
            """)
        .param("m", memberId)
        .update();

    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(sponsors.roster(sponsorId, null, 50).counts().noBeneficiary()).isZero();
  }

  @Test
  @DisplayName("someone named at 0% is not a payee, so the member still counts as unnominated")
  void aNameWithNoShareIsNotANomination() {
    db.sql(
            """
            INSERT INTO beneficiaries (member_id, full_name, relation, share_pct, position)
            VALUES (:m, 'Emeka Okafor', 'Son', 0, 0)
            """)
        .param("m", memberId)
        .update();

    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(sponsors.roster(sponsorId, null, 50).members().getFirst().hasBeneficiary()).isFalse();
  }

  @Test
  @DisplayName("a sponsor sees that a benefit case exists on their member, and none of what it says")
  void sponsorSeesTheCaseAndNotItsContents() {
    var ref = "BEN-2026-7001";
    db.sql(
            """
            INSERT INTO benefit_cases (case_ref, member_id, status, amount_minor)
            VALUES (:ref, :m, 'verifying', 500000000)
            """)
        .param("ref", ref).param("m", memberId)
        .update();

    RlsScope.set(RlsScope.forSponsor(sponsorId));

    var seen = cases.forSponsor(sponsorId);
    assertThat(seen.cases()).hasSize(1);
    assertThat(seen.cases().getFirst().ref()).isEqualTo(ref);
    // The record carries no amount at all — see SponsorCase. What a family is
    // paid is between them and the Benefit Fund.

    // And the benefit case itself is still closed to them.
    var rows =
        db.sql("SELECT count(*)::int FROM benefit_cases WHERE case_ref = :ref")
            .param("ref", ref)
            .query(Integer.class)
            .single();
    assertThat(rows).isZero();
  }

  @Test
  @DisplayName("the projection does not carry another sponsor's benefit cases")
  void projectionIsScopedByRail() {
    var otherMember =
        db.sql(
                """
                INSERT INTO members
                  (csp_id, sponsor_id, service_no, full_name, display_name, date_of_birth,
                   msisdn, tier, member_since, status, enrolled_at, mda)
                VALUES ('CSP-115-00001', :s, '9990001', 'Other Person', 'Other Person',
                        DATE '1990-01-01', '+2348039990001', 'basic', DATE '2025-08-01',
                        'enrolled', DATE '2025-08-01', 'Lagos State Head of Service')
                RETURNING id
                """)
            .param("s", otherSponsorId)
            .query(UUID.class)
            .single();

    db.sql(
            """
            INSERT INTO benefit_cases (case_ref, member_id, status, amount_minor)
            VALUES ('BEN-2026-7002', :m, 'verifying', 500000000)
            """)
        .param("m", otherMember)
        .update();

    RlsScope.set(RlsScope.forSponsor(sponsorId));
    assertThat(cases.forSponsor(otherSponsorId).cases()).isEmpty();
  }

  private String proposedAction() {
    return db.sql("SELECT proposed_action::text FROM reconciliation_exceptions WHERE id = :id")
        .param("id", exceptionId).query(String.class).single();
  }

  private String resolvedAction() {
    return db.sql("SELECT resolved_action::text FROM reconciliation_exceptions WHERE id = :id")
        .param("id", exceptionId).query(String.class).optional().orElse(null);
  }

  private int countMembers() {
    return db.sql("SELECT count(*)::int FROM members").query(Integer.class).single();
  }

  private int countBeneficiaries() {
    return db.sql("SELECT count(*)::int FROM beneficiaries").query(Integer.class).single();
  }

  private Long brokenAt() {
    return db.sql("SELECT broken_at FROM csp.verify_audit_chain()")
        .query(Long.class).optional().orElse(null);
  }
}
