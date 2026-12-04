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
 * <p>The amounts are seeded by the V25 migration, so this file does not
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
        .containsExactly("death", "disability", "accident", "sickness", "funeral_advance");
    @SuppressWarnings("unchecked")
    var death = (Map<String, Long>) current.get("death");
    assertThat(death)
        .containsEntry("1500", 2_000_000L)
        .containsEntry("2500", 5_000_000L)
        .containsEntry("4000", 10_000_000L)
        .containsEntry("6000", 20_000_000L);
    assertThat(current.get("funeral_advance")).isEqualTo(250_000L);
  }

  @Test
  @DisplayName("the rules engine reads the current configuration, not a constant")
  void amountMinorForReadsTheCurrentConfiguration() {
    // The accident lump sum for the standard tier: ₦500,000.
    assertThat(amounts.amountMinorFor("accident", "standard")).isEqualTo(50_000_000L);
    // The funeral advance is flat, whatever the tier.
    assertThat(amounts.amountMinorFor("funeral_advance", "basic")).isEqualTo(25_000_000L);
    assertThat(amounts.amountMinorFor("funeral_advance", "executive")).isEqualTo(25_000_000L);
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
            Map.of("1500", 300_000L, "2500", 500_000L, "4000", 750_000L, "6000", 1_000_000L)),
        null,
        "Actuarial review");

    try {
      @SuppressWarnings("unchecked")
      var accident = (Map<String, Long>) amounts.current().get("accident");
      assertThat(accident.get("1500")).isEqualTo(300_000L);
      assertThat(amounts.amountMinorFor("accident", "basic")).isEqualTo(30_000_000L);

      // Only the changed tier wrote history: the three tiers sent back
      // unchanged did not manufacture rows.
      var fresh = amounts.history().stream().limit(amounts.history().size() - before).toList();
      assertThat(fresh).hasSize(1);
      var entry = fresh.getFirst();
      assertThat(entry.kind()).isEqualTo("accident");
      assertThat(entry.contributionNaira()).isEqualTo(1500);
      assertThat(entry.previousAmountNaira()).isEqualTo(250_000L);
      assertThat(entry.newAmountNaira()).isEqualTo(300_000L);
      assertThat(entry.changedBy()).isEqualTo("Ibrahim Sule");
      assertThat(entry.note()).isEqualTo("Actuarial review");
    } finally {
      amounts.update(
          admin,
          Map.of(
              "accident",
              Map.of("1500", 250_000L, "2500", 500_000L, "4000", 750_000L, "6000", 1_000_000L)),
          null,
          null);
    }
  }

  @Test
  @DisplayName("re-saving the same figures changes nothing and writes no history")
  void resavingTheSameFiguresWritesNoHistory() {
    var before = amounts.history().size();

    amounts.update(
        admin,
        Map.of(
            "sickness",
            Map.of("1500", 250_000L, "2500", 500_000L, "4000", 750_000L, "6000", 1_000_000L)),
        250_000L,
        null);

    assertThat(amounts.history()).hasSize(before);
  }

  @Test
  @DisplayName("a half-priced kind and an unknown kind are both refused")
  void aHalfPricedKindIsRefused() {
    assertThatThrownBy(
            () ->
                amounts.update(
                    admin, Map.of("accident", Map.of("1500", 300_000L)), null, null))
        .hasMessageContaining("every tier");

    assertThatThrownBy(
            () ->
                amounts.update(
                    admin,
                    Map.of("bereavement", Map.of("1500", 1L)),
                    null,
                    null))
        .hasMessageContaining("Unknown benefit kind");
  }
}
