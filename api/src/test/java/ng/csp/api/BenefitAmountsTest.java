package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.benefit.api.BenefitAmountsService;
import ng.csp.api.config.RlsScope;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;

/**
 * The served benefit-amounts configuration (§8.8): what the amounts
 * endpoint returns, what an admin edit changes, and what the change history
 * records.
 *
 * <p>The amounts are seeded by the V25/V26 migrations, so this file does not
 * truncate {@code benefit_amounts}: wiping the configuration to test it
 * would leave the scheme with nothing priced. Tests that change a value put
 * it back before they finish.
 */
@SpringBootTest
@ActiveProfiles("test")
class BenefitAmountsTest {

  @Autowired BenefitAmountsService amounts;
  @Autowired JdbcClient db;

  private SessionUser admin;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    var adminId =
        db.sql(
                """
                INSERT INTO users (oidc_subject, full_name, role)
                VALUES ('kc-admin', 'Ibrahim Sule', CAST('sponsor_admin' AS user_role)) RETURNING id
                """)
            .query(UUID.class)
            .single();
    admin = new SessionUser(adminId, Role.SPONSOR_ADMIN, null, null, null);
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  @Test
  @DisplayName("the amounts endpoint serves the contract shape, in whole naira")
  void currentServesTheContractShape() {
    var current = amounts.current();

    assertThat(current.keySet())
        .containsExactly(
            "death", "accidental_death", "disability", "accident", "sickness",
            "temporary_disability", "funeral_advance", "education_support");
    @SuppressWarnings("unchecked")
    var death = (Map<String, Long>) current.get("death");
    assertThat(death)
        .containsEntry("1500", 3_000_000L)
        .containsEntry("2500", 5_000_000L)
        .containsEntry("4000", 10_000_000L)
        .containsEntry("6000", 15_000_000L);
    @SuppressWarnings("unchecked")
    var accidentalDeath = (Map<String, Long>) current.get("accidental_death");
    assertThat(accidentalDeath)
        .containsEntry("1500", 3_000_000L)
        .containsEntry("2500", 5_000_000L)
        .containsEntry("4000", 10_000_000L)
        .containsEntry("6000", 15_000_000L);
    @SuppressWarnings("unchecked")
    var disability = (Map<String, Long>) current.get("disability");
    assertThat(disability)
        .containsEntry("1500", 3_000_000L)
        .containsEntry("6000", 15_000_000L);
    @SuppressWarnings("unchecked")
    var accident = (Map<String, Long>) current.get("accident");
    assertThat(accident)
        .containsEntry("1500", 150_000L)
        .containsEntry("2500", 250_000L)
        .containsEntry("4000", 500_000L)
        .containsEntry("6000", 1_000_000L);
    assertThat(current.get("funeral_advance")).isEqualTo(250_000L);
    assertThat(current.get("education_support")).isEqualTo(250_000L);
    @SuppressWarnings("unchecked")
    var tempDisability = (Map<String, Object>) current.get("temporary_disability");
    assertThat(tempDisability).containsEntry("weekly", 50_000L).containsEntry("max_weeks", 12);
  }

  @Test
  @DisplayName("the rules engine reads the current configuration, not a constant")
  void amountMinorForReadsTheCurrentConfiguration() {
    // The accident medical limit for the standard tier: ₦250,000.
    assertThat(amounts.amountMinorFor("accident", "standard")).isEqualTo(25_000_000L);
    // The accidental-death additional benefit for the standard tier: ₦5,000,000.
    assertThat(amounts.amountMinorFor("accidental_death", "standard")).isEqualTo(500_000_000L);
    // The education support is flat, whatever the tier.
    assertThat(amounts.amountMinorFor("education_support", "basic")).isEqualTo(25_000_000L);
    assertThat(amounts.amountMinorFor("education_support", "executive")).isEqualTo(25_000_000L);
    // The funeral advance is flat, whatever the tier.
    assertThat(amounts.amountMinorFor("funeral_advance", "basic")).isEqualTo(25_000_000L);
    assertThat(amounts.amountMinorFor("funeral_advance", "executive")).isEqualTo(25_000_000L);
    // Temporary disability reads the weekly rate: ₦50,000 a week.
    assertThat(amounts.amountMinorFor("temporary_disability", "standard")).isEqualTo(5_000_000L);
    var temp = amounts.temporaryDisability();
    assertThat(temp.weeklyMinor()).isEqualTo(5_000_000L);
    assertThat(temp.maxWeeks()).isEqualTo(12);
    // A kind and tier the scheme has not priced is zero, and the decision
    // path refuses a zero rather than paying a guess.
    assertThat(amounts.amountMinorFor("death", "no_such_tier")).isZero();
  }

  @Test
  @DisplayName("an admin edit changes the served amount and writes one history row per changed value")
  void anAdminEditChangesTheServedAmount() {
    var before = amounts.history().size();

    amounts.update(
        admin,
        Map.of(
            "accident",
            Map.of("1500", 200_000L, "2500", 250_000L, "4000", 500_000L, "6000", 1_000_000L),
            "note",
            "Actuarial review"));

    try {
      @SuppressWarnings("unchecked")
      var accident = (Map<String, Long>) amounts.current().get("accident");
      assertThat(accident.get("1500")).isEqualTo(200_000L);
      assertThat(amounts.amountMinorFor("accident", "basic")).isEqualTo(20_000_000L);

      // Only the changed tier wrote history: the three tiers sent back
      // unchanged did not manufacture rows.
      var fresh = amounts.history().stream().limit(amounts.history().size() - before).toList();
      assertThat(fresh).hasSize(1);
      var entry = fresh.getFirst();
      assertThat(entry.kind()).isEqualTo("accident");
      assertThat(entry.contributionNaira()).isEqualTo(1500);
      assertThat(entry.previousAmountNaira()).isEqualTo(150_000L);
      assertThat(entry.newAmountNaira()).isEqualTo(200_000L);
      assertThat(entry.changedBy()).isEqualTo("Ibrahim Sule");
      assertThat(entry.note()).isEqualTo("Actuarial review");
    } finally {
      amounts.update(
          admin,
          Map.of(
              "accident",
              Map.of("1500", 150_000L, "2500", 250_000L, "4000", 500_000L, "6000", 1_000_000L)));
    }
  }

  @Test
  @DisplayName("the new kinds round-trip through an admin edit, with history")
  void theNewKindsRoundTripThroughAnAdminEdit() {
    var before = amounts.history().size();

    amounts.update(
        admin,
        Map.of(
            "accidental_death",
            Map.of("1500", 3_000_000L, "2500", 5_000_000L, "4000", 10_000_000L, "6000", 14_000_000L),
            "education_support",
            300_000L,
            "temporary_disability",
            Map.of("weekly", 60_000L, "max_weeks", 10),
            "note",
            "Proposal alignment"));

    try {
      @SuppressWarnings("unchecked")
      var accidentalDeath = (Map<String, Long>) amounts.current().get("accidental_death");
      assertThat(accidentalDeath.get("6000")).isEqualTo(14_000_000L);
      assertThat(amounts.amountMinorFor("accidental_death", "executive"))
          .isEqualTo(1_400_000_000L);
      assertThat(amounts.current().get("education_support")).isEqualTo(300_000L);
      assertThat(amounts.amountMinorFor("education_support", "basic")).isEqualTo(30_000_000L);
      @SuppressWarnings("unchecked")
      var temp = (Map<String, Object>) amounts.current().get("temporary_disability");
      assertThat(temp).containsEntry("weekly", 60_000L).containsEntry("max_weeks", 10);
      assertThat(amounts.temporaryDisability().weeklyMinor()).isEqualTo(6_000_000L);
      assertThat(amounts.temporaryDisability().maxWeeks()).isEqualTo(10);

      // The weekly-rate change wrote history; the week-cap change is in
      // the audit row, not the amount history.
      var fresh = amounts.history().stream().limit(amounts.history().size() - before).toList();
      assertThat(fresh.stream().map(BenefitAmountsService.HistoryEntry::kind))
          .contains("accidental_death", "education_support", "temporary_disability");
      var weekly = fresh.stream()
          .filter(e -> e.kind().equals("temporary_disability"))
          .findFirst()
          .orElseThrow();
      assertThat(weekly.previousAmountNaira()).isEqualTo(50_000L);
      assertThat(weekly.newAmountNaira()).isEqualTo(60_000L);
      assertThat(weekly.contributionNaira()).isNull();
    } finally {
      amounts.update(
          admin,
          Map.of(
              "accidental_death",
              Map.of(
                  "1500", 3_000_000L, "2500", 5_000_000L, "4000", 10_000_000L, "6000", 15_000_000L),
              "education_support",
              250_000L,
              "temporary_disability",
              Map.of("weekly", 50_000L, "max_weeks", 12)));
    }
  }

  @Test
  @DisplayName("a half-priced accidental-death kind and a bad temporary-disability entry are refused")
  void theNewKindsAreValidated() {
    assertThatThrownBy(
            () ->
                amounts.update(
                    admin,
                    Map.of(
                        "accidental_death",
                        Map.of("1500", 3_000_000L, "2500", 5_000_000L))))
        .hasMessageContaining("every tier");

    assertThatThrownBy(
            () ->
                amounts.update(admin, Map.of("temporary_disability", Map.of("weekly", 50_000L))))
        .hasMessageContaining("both a weekly rate and a maximum number of weeks");

    assertThatThrownBy(
            () ->
                amounts.update(
                    admin, Map.of("temporary_disability", Map.of("weekly", 50_000L, "max_weeks", 0))))
        .hasMessageContaining("maximum weeks");

    assertThatThrownBy(
            () ->
                amounts.update(
                    admin, Map.of("temporary_disability", Map.of("weekly", 0L, "max_weeks", 12))))
        .hasMessageContaining("more than ₦0");
  }

  @Test
  @DisplayName("re-saving the same figures changes nothing and writes no history")
  void resavingTheSameFiguresWritesNoHistory() {
    var before = amounts.history().size();

    amounts.update(
        admin,
        Map.of(
            "sickness",
            Map.of("1500", 250_000L, "2500", 500_000L, "4000", 750_000L, "6000", 1_000_000L),
            "funeral_advance",
            250_000L));

    assertThat(amounts.history()).hasSize(before);
  }

  @Test
  @DisplayName("a half-priced kind and an unknown kind are both refused")
  void aHalfPricedKindIsRefused() {
    assertThatThrownBy(
            () ->
                amounts.update(admin, Map.of("accident", Map.of("1500", 300_000L))))
        .hasMessageContaining("every tier");

    assertThatThrownBy(
            () ->
                amounts.update(admin, Map.of("bereavement", Map.of("1500", 1L))))
        .hasMessageContaining("Unknown benefit kind");
  }
}
