package ng.csp.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.enrolment.api.EnrolmentService;
import ng.csp.api.enrolment.api.JoiningService;
import ng.csp.api.member.api.MemberService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;

/**
 * Dependants: the people on a member's record.
 *
 * <p>A dependant is a person, not a priced line — benefit amounts come from the tier/fund rules, so
 * there is nothing here to quote by age band. What the screen still needs is the other rule: a
 * dependant is deactivated rather than deleted, because the row is what says this person was on the
 * record from March to September.
 */
@SpringBootTest
@ActiveProfiles("test")
class FamilyCoverTest {

  @Autowired MemberService members;
  @Autowired EnrolmentService enrolment;
  @Autowired JoiningService joining;
  @Autowired Nin nin;
  @Autowired JdbcClient db;

  private UUID memberId;
  private UUID otherMemberId;

  @BeforeEach
  void seed() {
    RlsScope.set(RlsScope.system());
    for (var table :
        List.of("integration_calls", "dependants", "beneficiary_events", "beneficiaries",
            "contributions", "collection_cycles", "users", "members", "sponsors")) {
      db.sql("TRUNCATE TABLE " + table + " CASCADE").update();
    }

    var sponsorId =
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

    memberId =
        JoiningFixture.enrol(
                db, nin, joining, enrolment, "22233344455", "Adaeze Nkiru Okafor",
                LocalDate.of(1990, 4, 12), "+2348031234567", sponsorId, "5512340", "GL 12",
                "standard", List.of())
            .memberId();
    otherMemberId =
        JoiningFixture.enrol(
                db, nin, joining, enrolment, "22233344466", "Musa Sani Ibrahim",
                LocalDate.of(1985, 1, 2), "+2348039999999", sponsorId, "5512341", "GL 09",
                "basic", List.of())
            .memberId();
  }

  @AfterEach
  void clearScope() {
    RlsScope.clear();
  }

  @Test
  @DisplayName("adding a dependant records the person, and no amount — there is nothing to price")
  void addingRecordsThePerson() {
    var added = members.addDependant(memberId, "Ada Okafor", "Daughter", LocalDate.now().minusYears(9));

    assertThat(added.name()).isEqualTo("Ada Okafor");
    assertThat(added.effectiveFrom()).isEqualTo(LocalDate.now().withDayOfMonth(1).plusMonths(1));

    var rows = members.dependants(memberId);
    assertThat(rows).hasSize(1);
    assertThat(rows.getFirst().name()).isEqualTo("Ada Okafor");
    assertThat(rows.getFirst().active()).isTrue();
  }

  @Test
  @DisplayName("a dependant is recorded from the first of next month, not the day somebody typed it in")
  void recordedFromNextMonth() {
    var added = members.addDependant(memberId, "Ada Okafor", "Daughter", LocalDate.now().minusYears(9));

    assertThat(added.effectiveFrom()).isEqualTo(LocalDate.now().withDayOfMonth(1).plusMonths(1));
  }

  @Test
  @DisplayName("removing a dependant keeps the row")
  void removingDeactivatesRatherThanDeletes() {
    var child = members.addDependant(memberId, "Ada Okafor", "Daughter", LocalDate.now().minusYears(9));
    var spouse = members.addDependant(memberId, "Chinedu Okafor", "Spouse", LocalDate.now().minusYears(38));
    var id = members.dependants(memberId).stream().filter(d -> d.name().equals("Ada Okafor")).findFirst().orElseThrow().id();

    var removed = members.removeDependant(memberId, id);

    assertThat(removed.name()).isEqualTo("Ada Okafor");
    assertThat(removed.effectiveFrom()).isEqualTo(LocalDate.now().withDayOfMonth(1).plusMonths(1));

    /*
     * Still there, marked inactive. A delete would leave a family arguing about
     * a record that no longer remembers this child was on it.
     */
    var rows = members.dependants(memberId);
    assertThat(rows).hasSize(2);
    assertThat(rows.stream().filter(d -> d.name().equals("Ada Okafor")).findFirst().orElseThrow().active())
        .isFalse();
  }

  @Test
  @DisplayName("removing the same person twice is refused rather than repeated")
  void removingIsNotRepeatable() {
    members.addDependant(memberId, "Ada Okafor", "Daughter", LocalDate.now().minusYears(9));
    var id = members.dependants(memberId).getFirst().id();

    members.removeDependant(memberId, id);

    assertThatThrownBy(() -> members.removeDependant(memberId, id))
        .hasMessageContaining("No such dependant");
  }

  @Test
  @DisplayName("one member cannot take somebody off another member's record")
  void oneMemberCannotTouchAnother_s() {
    members.addDependant(memberId, "Ada Okafor", "Daughter", LocalDate.now().minusYears(9));
    var id = members.dependants(memberId).getFirst().id();

    // The dependant exists. They are simply not this member's, and the answer
    // says so without confirming whose they are.
    assertThatThrownBy(() -> members.removeDependant(otherMemberId, id))
        .hasMessageContaining("No such dependant");

    assertThat(members.dependants(memberId).getFirst().active()).isTrue();
  }
}
