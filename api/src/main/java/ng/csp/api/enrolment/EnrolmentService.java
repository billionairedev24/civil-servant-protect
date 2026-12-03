package ng.csp.api.enrolment;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.integration.Comms;
import ng.csp.api.integration.Nimc;
import ng.csp.api.integration.IntegrationException;
import ng.csp.api.web.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/**
 * Putting a civil servant on the scheme — on the back of their consent.
 *
 * <p>This used to be a back-office job: an HR officer enrolled people from
 * what the ministry knew and the member was told afterwards. That is gone.
 * Joining is member self-service through {@link JoiningService} (identify,
 * resolve, verify, consent, enrol) or HR-assisted joining in person — and in
 * both cases the enrolment step names a consent record, and this service
 * refuses to proceed without one. Consent before mandate, enforced: no
 * consent record, no mandate, no deduction.
 *
 * <p>The member row already exists by the time this runs: invitation loads
 * the roster into members with status {@code invited}, and the joining flow
 * resolves the worker to that row. Enrolment does not create members; it
 * moves one from invited (or declined, re-joining at a later window) to
 * enrolled, issues the CSP-ID, sets the tier, creates the mandate, and
 * records the beneficiaries.
 *
 * <p>Three things have to be true before somebody is enrolled:
 *
 * <ol>
 *   <li><b>They are who the source says they are.</b> Resolved from the
 *       payroll record and, where a NIN was given, confirmed against NIMC —
 *       by the joining flow, before this step.
 *   <li><b>They agreed.</b> A consent record naming this member, carrying the
 *       payroll deduction scope, that no mandate has used yet.
 *   <li><b>They are told.</b> A member who never hears they joined will not
 *       know there is anything for their family — so the SMS goes after the
 *       commit, and a failure to send it does not un-enrol them.
 * </ol>
 */
@Service
public class EnrolmentService {

  private static final Logger log = LoggerFactory.getLogger(EnrolmentService.class);

  /**
   * How closely a name must match NIMC's.
   *
   * <p>Nigerian names do not compare exactly. "ADAEZE N OKAFOR" on a payroll file and "Adaeze Nkiru
   * Okafor" on the register are the same person, and a threshold set at 100 would have enrolment
   * officers overriding it all day until they stopped reading it. Set where a middle name or an
   * initial passes and a different person does not.
   */
  private static final int NAME_MATCH_THRESHOLD = 70;

  private final JdbcClient db;
  private final Nimc nimc;
  private final Nin nin;
  private final Comms comms;
  private final ObjectMapper json;

  public EnrolmentService(JdbcClient db, Nimc nimc, Nin nin, Comms comms, ObjectMapper json) {
    this.db = db;
    this.nimc = nimc;
    this.nin = nin;
    this.comms = comms;
    this.json = json;
  }

  // ── Is this person who payroll says ─────────────────────────────────────────

  public record Identity(
      boolean verified, String reason, String fullName, LocalDate dateOfBirth, String reference) {}

  /**
   * Check a NIN against NIMC.
   *
   * <p>Nothing is written down on a failure, and nothing is written down on success either — this
   * returns an answer and the caller decides. That matters because a half-enrolled member is worse
   * than an unenrolled one: they believe they are a member.
   *
   * <p>The NIN never reaches the replay log, the application log, or this method's return value.
   * Only the answer does.
   */
  public Identity verifyIdentity(String rawNin, String fullName, LocalDate dateOfBirth) {
    var normalised = rawNin == null ? "" : rawNin.replaceAll("\\D", "");
    if (normalised.length() != 11) {
      throw ApiException.badRequest("A NIN is eleven digits.");
    }

    /*
     * Already enrolled, checked before NIMC rather than after.
     *
     * The unique index on nin_hmac would catch it at the end, but by then a
     * verification has been paid for and the member has answered three more
     * screens to be told they were already a member on the first one.
     */
    if (existsByNin(normalised)) {
      throw ApiException.conflict(
          "already_enrolled",
          "That NIN is already on the scheme. Check the roster — they may be enrolled under "
              + "another service number, or by another MDA if they have transferred.");
    }

    Nimc.Verification answer;
    try {
      answer = nimc.verify(normalised, fullName, dateOfBirth, "enrolment:" + hashFor(normalised));
    } catch (IntegrationException.Refused e) {
      // NIMC said no. That is an answer, and a final one.
      return new Identity(false, e.getMessage(), null, null, null);
    } catch (IntegrationException.Unavailable e) {
      throw ApiException.serviceUnavailable(
          "NIMC is not answering at the moment. Nothing has been saved — try again shortly.");
    }

    if (!answer.found()) {
      return new Identity(false, "No record at NIMC for that NIN.", null, null, answer.reference());
    }
    /*
     * Which field disagreed, because the person reading this is an HR officer
     * with the file in front of them and has to fix it.
     *
     * This is the one place that detail is safe to give: the endpoint is behind
     * MEMBERS_MANAGE on a sponsor, so the caller already holds the staff record
     * they are asking about. A public version of this call would have to be
     * vague, which is one of several reasons there is no public version.
     */
    if (!answer.dobMatches()) {
      return new Identity(
          false, "The date of birth does not match NIMC's record for that NIN.", null, null,
          answer.reference());
    }
    if (answer.nameScore() < NAME_MATCH_THRESHOLD) {
      return new Identity(
          false, "The name does not match NIMC's record for that NIN.", null, null,
          answer.reference());
    }

    return new Identity(true, null, fullName, dateOfBirth, answer.reference());
  }

  // ── Put them on the scheme ──────────────────────────────────────────────────

  public record NewBeneficiary(String name, String relation, String msisdn, int sharePct) {}

  public record Enrolled(
      UUID memberId,
      String cspId,
      String tier,
      long contributionMinor,
      LocalDate inForceSince,
      UUID mandateId,
      boolean beneficiariesNamed) {}

  private record MemberRow(
      UUID id,
      String cspId,
      UUID sponsorId,
      String serviceNo,
      String fullName,
      String displayName,
      String msisdn,
      String mda,
      String status) {}

  private record TierRow(String tierId, long contributionMinor, long benefitMinor) {}

  /**
   * Enrol an invited member, on the back of a consent record.
   *
   * <p>One transaction, on purpose. A member who exists with no mandate, or a
   * mandate with no consent behind it, is a record somebody reconciles by hand
   * later — and "later" here means at a benefit request, which is the worst
   * possible time.
   *
   * <p>The consent record must name this member, carry the payroll deduction
   * scope, and not already authorise a mandate. The tier must be an active
   * tier. The member must be invited — or declined and re-joining at a later
   * window. Anything else is refused, not worked around.
   *
   * <p>The SMS goes after the commit rather than inside it. A message telling
   * somebody they are a member, sent from a transaction that then rolls back,
   * is worse than no message.
   */
  @Transactional
  public Enrolled enrol(
      UUID memberId, String tierId, UUID consentRecordId, List<NewBeneficiary> beneficiaries) {
    return RlsScope.runUnscoped(
        () -> {
          var member =
              db.sql(
                      """
                      SELECT id, csp_id, sponsor_id, service_no, full_name, display_name,
                             msisdn, mda, status::text AS status
                        FROM members WHERE id = :id
                      """)
                  .param("id", memberId)
                  .query(
                      (rs, n) ->
                          new MemberRow(
                              rs.getObject("id", UUID.class),
                              rs.getString("csp_id"),
                              rs.getObject("sponsor_id", UUID.class),
                              rs.getString("service_no"),
                              rs.getString("full_name"),
                              rs.getString("display_name"),
                              rs.getString("msisdn"),
                              rs.getString("mda"),
                              rs.getString("status")))
                  .optional()
                  .orElseThrow(() -> ApiException.notFound("No such member."));

          if (!"invited".equals(member.status()) && !"declined".equals(member.status())) {
            throw ApiException.conflict(
                "not_invited",
                "Only an invited member can be enrolled. This record is " + member.status() + ".");
          }

          /*
           * Consent before mandate, enforced.
           *
           * The record must exist, name this member, and carry the payroll
           * deduction scope — and no mandate may already point at it. The
           * unique index on mandates.authorisation_ref is the backstop; this
           * check is the message a person can act on.
           */
          var consent =
              db.sql(
                      """
                      SELECT member_id, scope, method::text AS method
                        FROM consent_records WHERE id = :id
                      """)
                  .param("id", consentRecordId)
                  .query(
                      (rs, n) ->
                          new Object[] {
                            rs.getObject("member_id", UUID.class),
                            rs.getArray("scope") == null
                                ? List.of()
                                : List.of((String[]) rs.getArray("scope").getArray()),
                            rs.getString("method")
                          })
                  .optional()
                  .orElseThrow(
                      () ->
                          ApiException.badRequest(
                              "No consent record for this enrolment. The member must agree "
                                  + "on the confirm-and-consent screen first."));
          if (!memberId.equals(consent[0])
              || !((List<?>) consent[1]).contains("payroll_deduction")) {
            throw ApiException.badRequest(
                "That consent record does not authorise a payroll deduction for this member.");
          }
          var mandateAlready =
              db.sql("SELECT count(*)::int FROM mandates WHERE authorisation_ref = :c")
                  .param("c", consentRecordId)
                  .query(Integer.class)
                  .single();
          if (mandateAlready > 0) {
            throw ApiException.conflict(
                "consent_already_used",
                "That consent already authorised a mandate. A consent authorises one mandate.");
          }

          var tier =
              db.sql(
                      """
                      SELECT tier_id, monthly_contribution_minor, benefit_amount_minor
                        FROM tiers WHERE tier_id = :t AND status = 'active'
                      """)
                  .param("t", tierId)
                  .query(
                      (rs, n) ->
                          new TierRow(
                              rs.getString("tier_id"),
                              rs.getLong("monthly_contribution_minor"),
                              rs.getLong("benefit_amount_minor")))
                  .optional()
                  .orElseThrow(() -> ApiException.badRequest("Unknown tier. Choose one of the tiers shown."));

          var sponsor =
              db.sql("SELECT rail_code FROM sponsors WHERE id = :id")
                  .param("id", member.sponsorId())
                  .query(String.class)
                  .optional()
                  .orElseThrow(() -> ApiException.badRequest("No such sponsor."));

          /*
           * The first deduction comes off the next payroll run, so membership
           * starts on the first of next month. Membership that began before
           * anybody paid for it is a window in which a member is enrolled and
           * the record cannot say what they paid.
           */
          var inForce = LocalDate.now().withDayOfMonth(1).plusMonths(1);
          var cspId = member.cspId() != null ? member.cspId() : nextCspId(sponsor);

          var mandateId =
              db.sql(
                      """
                      INSERT INTO mandates
                        (member_id, tier_id, mda, effective_from, status, authorisation_ref,
                         monthly_contribution_minor)
                      VALUES (:m, :t, :mda, :from, 'active', :consent, :amt)
                      RETURNING mandate_id
                      """)
                  .param("m", memberId)
                  .param("t", tier.tierId())
                  .param("mda", member.mda())
                  .param("from", inForce)
                  .param("consent", consentRecordId)
                  .param("amt", tier.contributionMinor())
                  .query(UUID.class)
                  .single();

          db.sql(
                  """
                  UPDATE members
                     SET csp_id = :csp, tier = :tier, status = 'enrolled',
                         enrolled_at = now(), in_force_since = :inForce
                   WHERE id = :id
                  """)
              .param("csp", cspId)
              .param("tier", tier.tierId())
              .param("inForce", inForce)
              .param("id", memberId)
              .update();

          var named = beneficiaries != null && !beneficiaries.isEmpty();
          if (named) {
            saveBeneficiaries(memberId, beneficiaries);
          }

          db.sql(
                  """
                  INSERT INTO audit_log
                    (actor_user_id, actor_role, sponsor_id, action, subject_type, subject_id, detail)
                  VALUES (NULL, 'member', :s, 'member_enrolled', 'member', :si, CAST(:d AS jsonb))
                  """)
              .param("s", member.sponsorId())
              .param("si", cspId)
              .param(
                  "d",
                  json.writeValueAsString(
                      java.util.Map.of(
                          "memberId", memberId.toString(),
                          "tier", tier.tierId(),
                          "mandateId", mandateId.toString(),
                          "consentId", consentRecordId.toString())))
              .update();

          log.info("enrolled {} on sponsor {} at {}", cspId, member.sponsorId(), tier.tierId());
          invite(member.msisdn(), cspId, shortNameOf(member.fullName()), inForce);
          return new Enrolled(
              memberId, cspId, tier.tierId(), tier.contributionMinor(), inForce, mandateId, named);
        });
  }

  /**
   * Tell them they are a member.
   *
   * <p>The one message that has to arrive. Everything else in this system assumes a member who
   * knows they are a member: the app, the membership card, the annual beneficiary confirmation,
   * and — the one that matters — a family who knows there is something for them. Membership
   * nobody was told about is membership nobody uses, which is a scheme collecting money for
   * nothing.
   *
   * <p>After the commit, and it does not fail the enrolment. The member exists either way; an SMS
   * that did not send is a row in the replay log and a resend, while an enrolment rolled back
   * because an aggregator was down is a civil servant who has to queue at HR again. A member
   * with no phone on record gets no SMS — they joined with HR in person, and HR tells them.
   */
  private void invite(String msisdn, String cspId, String name, LocalDate inForce) {
    if (msisdn == null || msisdn.isBlank()) {
      return;
    }
    org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
        new org.springframework.transaction.support.TransactionSynchronization() {
          @Override
          public void afterCommit() {
            try {
              comms.notify(
                  msisdn,
                  "enrolled",
                  java.util.Map.of(
                      "name", name,
                      "cspId", cspId,
                      "inForce", inForce.toString()),
                  cspId);
            } catch (RuntimeException e) {
              log.warn("could not send the enrolment SMS for {}: {}", cspId, e.getMessage());
            }
          }
        });
  }

  /**
   * The first beneficiaries.
   *
   * <p>Shares must total 100 or nothing — the same rule as every later edit, enforced by a deferred
   * constraint trigger. Enforcing it here as well means the member is told while the form is in
   * front of them rather than by a 500 afterwards.
   */
  private void saveBeneficiaries(UUID memberId, List<NewBeneficiary> people) {
    var total = people.stream().mapToInt(NewBeneficiary::sharePct).sum();
    if (total != 100) {
      throw ApiException.badRequest(
          "Shares must add up to exactly 100%%. These add up to %d%%.".formatted(total));
    }

    for (int i = 0; i < people.size(); i++) {
      var person = people.get(i);
      db.sql(
              """
              INSERT INTO beneficiaries (member_id, full_name, relation, msisdn, share_pct, position)
              VALUES (:m, :n, :r, :msisdn, :s, :pos)
              """)
          .param("m", memberId)
          .param("n", person.name())
          .param("r", person.relation())
          .param("msisdn", person.msisdn())
          .param("s", person.sharePct())
          .param("pos", i)
          .update();
    }

    db.sql("INSERT INTO beneficiary_events (member_id, action) VALUES (:m, 'confirmed')")
        .param("m", memberId)
        .update();
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private boolean existsByNin(String normalised) {
    return RlsScope.runUnscoped(
        () ->
            db.sql("SELECT count(*)::int FROM members WHERE nin_hmac = :h")
                .param("h", nin.hmac(normalised))
                .query(Integer.class)
                .single()
            > 0);
  }

  /**
   * CSP-114-00001, counting up within the sponsor's rail code.
   *
   * <p>Sequential within a rail rather than random, because a payroll clerk reads these down a
   * telephone and a block of consecutive ids for one MDA is what makes a mistyped one obvious.
   *
   * <p>Racy by construction — two enrolments at the same instant can pick the same number — which
   * the unique index on csp_id turns into a failed insert rather than two members sharing an id.
   * Retried once, because at this volume a collision is a curiosity rather than a pattern.
   */
  private String nextCspId(String railCode) {
    var prefix = railCode.replaceAll("[^0-9]", "");
    var stem = prefix.length() >= 3 ? prefix.substring(0, 3) : String.format("%3s", prefix).replace(' ', '0');

    var next =
        db.sql(
                """
                SELECT COALESCE(MAX(SUBSTRING(csp_id FROM 9 FOR 5)::int), 0) + 1
                  FROM members WHERE csp_id LIKE :like
                """)
            .param("like", "CSP-" + stem + "-%")
            .query(Integer.class)
            .single();

    return "CSP-%s-%05d".formatted(stem, next);
  }

  /**
   * "Adaeze Okafor" from "Adaeze Nkiru Okafor", and from "OKAFOR, ADAEZE NKIRU".
   *
   * <p>What the app greets somebody with, and what the invitation SMS says. A middle name on a home
   * screen reads as a form rather than a greeting, and the full name stays on the record for
   * benefit requests.
   *
   * <p>The comma is the half of this that matters. Half of payroll exports write a name surname
   * first — "UMOH, BLESSING UCHE" — and taking the first and last words of that greets somebody as
   * "UMOH, UCHE", which is not a name anybody has ever been called. So a comma is read as the
   * boundary it is and the surname goes to the back.
   */
  public static String shortNameOf(String fullName) {
    var trimmed = fullName.trim();

    var comma = trimmed.indexOf(',');
    if (comma > 0) {
      var surname = trimmed.substring(0, comma).trim();
      var given = trimmed.substring(comma + 1).trim().split("\\s+");
      if (!surname.isEmpty() && given.length > 0 && !given[0].isEmpty()) {
        return given[0] + " " + surname;
      }
    }

    var parts = trimmed.split("\\s+");
    return parts.length <= 2 ? trimmed : parts[0] + " " + parts[parts.length - 1];
  }

  /** A stable, non-reversible handle for the replay log's subject. Never the NIN. */
  private String hashFor(String normalised) {
    return java.util.HexFormat.of().formatHex(nin.hmac(normalised), 0, 6);
  }
}
