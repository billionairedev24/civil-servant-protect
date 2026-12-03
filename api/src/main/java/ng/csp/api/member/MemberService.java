package ng.csp.api.member;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.auth.SessionUser;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.domain.Pricing;
import ng.csp.api.domain.Rails;
import ng.csp.api.web.ApiException;
import ng.csp.api.web.Rows;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
public class MemberService {

  private final JdbcClient db;
  /** The context's mapper, so the audit trail is serialised exactly as a response body is. */
  private final ObjectMapper json;
  private final Nin nin;

  public MemberService(JdbcClient db, ObjectMapper json, Nin nin) {
    this.db = db;
    this.json = json;
    this.nin = nin;
  }

  // ── Records on the wire ────────────────────────────────────────────────────

  public record MemberInfo(String name, String fullName, String cspId, String grade) {}

  public record SponsorInfo(
      UUID id, String type, String name, String shortName, String method, String rail, String ref) {}

  /**
   * The family benefit a member holds, and what it costs them.
   *
   * <p>The contribution is here rather than worked out by a screen: the family-benefit page adds
   * it to the dependants' contributions to show one figure somebody is deciding about, and a
   * client that multiplies is a client that can be out of date about money.
   */
  public record BenefitInfo(String tier, long benefitAmountMinor, long contributionMinor, LocalDate memberSince) {}

  public record CollectionInfo(
      String state, LocalDate lastPeriod, LocalDate nextDate, Instant answerDueAt) {}

  /** Ranked by the server. Three surfaces render this and they must agree. */
  public record Attention(String key, String severity) {}

  public record Summary(
      MemberInfo member,
      SponsorInfo sponsor,
      BenefitInfo benefit,
      CollectionInfo collection,
      List<Attention> attention) {}

  private record MemberRow(
      UUID id,
      String cspId,
      String fullName,
      String displayName,
      String grade,
      String tier,
      LocalDate memberSince,
      UUID sponsorId,
      String sponsorType,
      String sponsorName,
      String sponsorShort,
      String railCode,
      String railLabel,
      int collectionDay,
      String method) {}

  private MemberRow load(UUID memberId) {
    return db.sql(
            """
            SELECT m.id, m.csp_id, m.full_name, m.display_name, m.grade, m.tier, m.member_since,
                   s.id AS sponsor_id, s.type::text AS sponsor_type, s.name AS sponsor_name,
                   s.short_name, s.rail_code, s.rail_label, s.collection_day, s.method::text AS method
              FROM members m JOIN sponsors s ON s.id = m.sponsor_id
             WHERE m.id = :id
            """)
        .param("id", memberId)
        .query(
            (rs, n) ->
                new MemberRow(
                    rs.getObject("id", UUID.class),
                    rs.getString("csp_id"),
                    rs.getString("full_name"),
                    rs.getString("display_name"),
                    rs.getString("grade"),
                    rs.getString("tier"),
                    rs.getObject("member_since", LocalDate.class),
                    rs.getObject("sponsor_id", UUID.class),
                    rs.getString("sponsor_type"),
                    rs.getString("sponsor_name"),
                    rs.getString("short_name"),
                    rs.getString("rail_code"),
                    rs.getString("rail_label"),
                    rs.getInt("collection_day"),
                    rs.getString("method")))
        .optional()
        .orElseThrow(() -> ApiException.notFound("No such member."));
  }

  /**
   * One call paints the whole dashboard.
   *
   * <p>{@code attention} is ranked here rather than in the client, because three surfaces render it
   * and they must agree on what the most important thing is. Letting each decide is how the phone
   * nags about a beneficiary while the web nags about a late deduction, for the same person, on the
   * same morning.
   */
  public Summary summary(UUID memberId, Instant now) {
    var m = load(memberId);
    var method = Rails.methodFor(Rails.SponsorType.fromWire(m.sponsorType()));

    var latest =
        db.sql(
                """
                SELECT period, status::text AS status FROM contributions
                 WHERE member_id = :id AND source <> 'reversal'
                 ORDER BY period DESC, created_at DESC LIMIT 1
                """)
            .param("id", memberId)
            .query((rs, n) -> Map.entry(rs.getObject("period", LocalDate.class), rs.getString("status")))
            .optional();

    var period = latest.map(Map.Entry::getKey).orElseGet(() -> LocalDate.now(java.time.ZoneOffset.UTC).withDayOfMonth(1));
    var confirmed = latest.map(Map.Entry::getValue).filter("confirmed"::equals).isPresent();
    var state = Rails.collectionState(period, method, confirmed, now);
    var timeline = Rails.timelineFor(period, method);

    var shareTotal =
        db.sql("SELECT COALESCE(SUM(share_pct), 0)::int FROM beneficiaries WHERE member_id = :id")
            .param("id", memberId)
            .query(Integer.class)
            .single();
    var lastConfirmed =
        db.sql(
                """
                SELECT max(created_at) FROM beneficiary_events
                 WHERE member_id = :id AND action = 'confirmed'
                """)
            .param("id", memberId)
            .query(Instant.class)
            .optional()
            .orElse(null);

    var attention = new ArrayList<Attention>();
    if (state == Rails.CollectionState.LATE) {
      attention.add(new Attention("collection_late", "attention"));
    }
    if (lastConfirmed == null || ChronoUnit.MONTHS.between(lastConfirmed.atZone(java.time.ZoneOffset.UTC), now.atZone(java.time.ZoneOffset.UTC)) >= 12) {
      attention.add(new Attention("confirm_beneficiaries", "attention"));
    }
    if (shareTotal != 100) {
      attention.add(new Attention("shares_incomplete", "attention"));
    }

    return new Summary(
        new MemberInfo(m.displayName(), m.fullName(), m.cspId(), m.grade()),
        new SponsorInfo(
            m.sponsorId(), m.sponsorType(), m.sponsorName(), m.sponsorShort(),
            m.method(), m.railLabel(), m.railCode()),
        new BenefitInfo(
            m.tier(), Pricing.benefitAmountFor(m.tier()), Pricing.contributionFor(m.tier()), m.memberSince()),
        new CollectionInfo(
            state.wire(),
            latest.map(Map.Entry::getKey).orElse(null),
            period.withDayOfMonth(Math.min(m.collectionDay(), period.lengthOfMonth())),
            timeline.answerDueAt()),
        List.copyOf(attention));
  }

  // ── Card ───────────────────────────────────────────────────────────────────

  public record Card(
      String cspId,
      String tier,
      LocalDate memberSince,
      String collectedBy,
      String qrPayload,
      /**
       * The same payload as a PNG data URI, because nothing was drawing it.
       *
       * <p>See {@link CardQr}: rendered here rather than on each surface, so the phone does not
       * carry a native SVG module to draw one square.
       */
      String qrImage,
      String signature,
      Instant expiresAt) {}

  public Card card(UUID memberId, CardSigner signer, CardQr qr) {
    var m = load(memberId);
    var signed = signer.sign(m.cspId(), m.tier(), m.memberSince());
    return new Card(
        m.cspId(), m.tier(), m.memberSince(), m.railLabel(),
        signed.qrPayload(), qr.dataUri(signed.qrPayload()),
        signed.signature(), signed.expiresAt());
  }

  /** Narrow seam so {@link MemberService} does not depend on the crypto. */
  public interface CardSigner {
    SignedCard sign(String cspId, String tier, LocalDate memberSince);
  }

  public record SignedCard(String qrPayload, String signature, Instant expiresAt) {}

  // ── Mandate ────────────────────────────────────────────────────────────────

  /** A member's deduction mandate (§10 Mandate), as the member screens read it. */
  public record MandateView(
      UUID mandateId,
      String status,
      String tierId,
      long contributionMinor,
      LocalDate effectiveFrom,
      String mda) {}

  /**
   * A member's own deduction mandate.
   *
   * <p>The row-level policy on mandates is sponsor-or-unscoped — a member-scoped connection sees
   * no mandate row at all — so this reads unscoped. The fence is the member id, which the caller
   * takes from the verified session, never from a request parameter: a member reads their own
   * mandate and nobody else's. The latest mandate by effective date is the live one; an exited
   * member's is the ended one, which is still their mandate to see. No mandate at all is a 404,
   * not an empty mandate — a member with no mandate has nothing deducted, and a screen must not
   * invent a contribution from an absent row.
   */
  public MandateView mandate(UUID memberId) {
    return RlsScope.runUnscoped(
        () ->
            db.sql(
                    """
                    SELECT mandate_id, status::text AS status, tier_id,
                           monthly_contribution_minor, effective_from, mda
                      FROM mandates
                     WHERE member_id = :id
                     ORDER BY effective_from DESC
                     LIMIT 1
                    """)
                .param("id", memberId)
                .query(
                    (rs, n) ->
                        new MandateView(
                            rs.getObject("mandate_id", UUID.class),
                            rs.getString("status"),
                            rs.getString("tier_id"),
                            rs.getLong("monthly_contribution_minor"),
                            rs.getObject("effective_from", LocalDate.class),
                            rs.getString("mda")))
                .optional()
                .orElseThrow(
                    () ->
                        ApiException.notFound(
                            "No deduction mandate on this membership yet. "
                                + "A mandate is created at enrolment.")));
  }

  // ── Ledger ─────────────────────────────────────────────────────────────────

  public record LedgerRow(
      LocalDate period,
      long amountMinor,
      String source,
      String status,
      String railRef,
      Instant receivedAt,
      UUID reversesId) {}

  public record Totals(long paidMinor, int monthsCovered) {}

  public record Ledger(List<LedgerRow> rows, Totals totals) {}

  public Ledger contributions(UUID memberId, LocalDate from, LocalDate to, String status, int limit) {
    var rows =
        db.sql(
                """
                SELECT period, amount_minor, source::text AS source, status::text AS status,
                       rail_ref, received_at, reverses_id
                  FROM contributions
                 WHERE member_id = :id
                   AND (CAST(:from AS date) IS NULL OR period >= CAST(:from AS date))
                   AND (CAST(:to   AS date) IS NULL OR period <= CAST(:to   AS date))
                   AND (CAST(:status AS text) IS NULL OR status::text = CAST(:status AS text))
                 ORDER BY period DESC, created_at DESC
                 LIMIT :limit
                """)
            .param("id", memberId)
            .param("from", from)
            .param("to", to)
            .param("status", status)
            .param("limit", limit)
            .query(
                (rs, n) ->
                    new LedgerRow(
                        rs.getObject("period", LocalDate.class),
                        rs.getLong("amount_minor"),
                        rs.getString("source"),
                        rs.getString("status"),
                        rs.getString("rail_ref"),
                        Rows.instant(rs, "received_at"),
                        rs.getObject("reverses_id", UUID.class)))
            .list();

    var totals =
        db.sql(
                """
                SELECT COALESCE(SUM(amount_minor), 0) AS paid, COUNT(DISTINCT period)::int AS months
                  FROM contributions WHERE member_id = :id AND status = 'confirmed'
                """)
            .param("id", memberId)
            .query((rs, n) -> new Totals(rs.getLong("paid"), rs.getInt("months")))
            .single();

    return new Ledger(rows, totals);
  }

  // ── Beneficiaries ──────────────────────────────────────────────────────────

  /**
   * A beneficiary as the member sees them.
   *
   * <p>No NIN. It is L3 and stored only as an HMAC plus ciphertext, so there is nothing to show
   * that is not either useless or a leak. {@code ninOnFile} is what a member actually needs to
   * know — whether a benefit request will move in days or in weeks.
   */
  public record Person(
      UUID id, String name, String relation, String msisdn, boolean ninOnFile, int sharePct) {}

  public record BeneficiarySet(List<Person> people, Instant lastConfirmedAt) {}

  public BeneficiarySet beneficiaries(UUID memberId) {
    var people =
        db.sql(
                """
                SELECT id, full_name, relation, msisdn,
                       nin_hmac IS NOT NULL AS nin_on_file, share_pct
                  FROM beneficiaries WHERE member_id = :id ORDER BY position
                """)
            .param("id", memberId)
            .query(
                (rs, n) ->
                    new Person(
                        rs.getObject("id", UUID.class),
                        rs.getString("full_name"),
                        rs.getString("relation"),
                        rs.getString("msisdn"),
                        rs.getBoolean("nin_on_file"),
                        rs.getInt("share_pct")))
            .list();
    var last =
        db.sql(
                """
                SELECT max(created_at) FROM beneficiary_events
                 WHERE member_id = :id AND action = 'confirmed'
                """)
            .param("id", memberId)
            .query(Instant.class)
            .optional()
            .orElse(null);
    return new BeneficiarySet(people, last);
  }

  public record PersonInput(String name, String relation, String msisdn, String nin, int sharePct) {}

  /**
   * Replace the whole set in one transaction.
   *
   * <p>PUT rather than PATCH deliberately: a half-saved split — 60% here, nothing there — is the one
   * state this record must never be in, and the only way to guarantee that is to make a partial
   * update unexpressible.
   */
  @Transactional
  public void replaceBeneficiaries(SessionUser session, List<PersonInput> people) {
    var total = people.stream().mapToInt(PersonInput::sharePct).sum();
    if (total != 100) {
      throw ApiException.conflict("shares_not_100", "Shares total %d%%, not 100%%.".formatted(total));
    }
    var memberId = session.requireMemberId();

    var before =
        db.sql(
                "SELECT full_name, relation, share_pct FROM beneficiaries WHERE member_id = :id ORDER BY position")
            .param("id", memberId)
            .query(
                (rs, n) ->
                    Map.of(
                        "name", rs.getString("full_name"),
                        "relation", rs.getString("relation"),
                        "sharePct", rs.getInt("share_pct")))
            .list();

    // The share check is a statement-level trigger, so clearing and reinserting
    // inside one transaction is legal while a partial write is not.
    db.sql("DELETE FROM beneficiaries WHERE member_id = :id").param("id", memberId).update();
    for (int i = 0; i < people.size(); i++) {
      var p = people.get(i);
      db.sql(
              """
              INSERT INTO beneficiaries
                (member_id, full_name, relation, msisdn, nin_hmac, share_pct, position)
              VALUES (:m, :name, :rel, :msisdn, :ninHmac, :share, :pos)
              """)
          .param("m", memberId)
          .param("name", p.name())
          .param("rel", p.relation())
          .param("msisdn", p.msisdn())
          .param("ninHmac", nin.hmac(p.nin()))
          .param("share", p.sharePct())
          .param("pos", i)
          .update();
    }
    writeEvent(memberId, actorUserId(session), "replaced", before, people);
  }

  @Transactional
  public Instant confirmBeneficiaries(SessionUser session) {
    writeEvent(session.requireMemberId(), actorUserId(session), "confirmed", null, null);
    return Instant.now();
  }

  /**
   * The actor on a beneficiary event, if they have a user row.
   *
   * <p>A member verification session has no users row — members hold no
   * accounts — so the actor is null and the event still names the member and
   * the action. An administrator's session carries their user id, as before.
   */
  private static UUID actorUserId(SessionUser session) {
    return session.role().isMemberSide() ? null : session.userId();
  }

  private void writeEvent(UUID memberId, UUID actor, String action, Object before, Object after) {
    db.sql(
            """
            INSERT INTO beneficiary_events (member_id, actor_user_id, action, before, after)
            VALUES (:m, :a, :action, CAST(:before AS jsonb), CAST(:after AS jsonb))
            """)
        .param("m", memberId)
        .param("a", actor)
        .param("action", action)
        .param("before", write(before))
        .param("after", write(after))
        .update();
  }

  private String write(Object value) {
    return value == null ? null : json.writeValueAsString(value);
  }

  // ── Dependants ─────────────────────────────────────────────────────────────

  /**
   * Somebody on a member's record.
   *
   * <p>A dependant is a person, not a priced line: benefit amounts come from the tier/fund rules,
   * so there is no per-dependant amount here to quote, add, or remove.
   */
  public record Dependant(UUID id, String name, String relation, LocalDate dob, boolean active) {}

  public List<Dependant> dependants(UUID memberId) {
    return db.sql(
            """
            SELECT id, full_name, relation, date_of_birth, active
              FROM dependants WHERE member_id = :id ORDER BY date_of_birth
            """)
        .param("id", memberId)
        .query(
            (rs, n) ->
                new Dependant(
                    rs.getObject("id", UUID.class),
                    rs.getString("full_name"),
                    rs.getString("relation"),
                    rs.getObject("date_of_birth", LocalDate.class),
                    rs.getBoolean("active")))
        .list();
  }

  public record RemovedDependant(String name, LocalDate effectiveFrom) {}

  /**
   * Take a dependant off the record.
   *
   * <p>Deactivated, not deleted. The row is what says this person was on the record from March to
   * September. Nothing is priced here: there is no per-dependant amount to stop, because benefit
   * amounts come from the tier/fund rules.
   */
  @Transactional
  public RemovedDependant removeDependant(UUID memberId, UUID dependantId) {
    var name =
        db.sql(
                """
                SELECT full_name FROM dependants
                 WHERE id = :d AND member_id = :m AND active
                """)
            .param("d", dependantId)
            .param("m", memberId)
            .query(String.class)
            .optional()
            .orElseThrow(() -> ApiException.notFound("No such dependant on your membership."));

    db.sql("UPDATE dependants SET active = false WHERE id = :d AND member_id = :m")
        .param("d", dependantId)
        .param("m", memberId)
        .update();

    var nextMonth = LocalDate.now(java.time.ZoneOffset.UTC).withDayOfMonth(1).plusMonths(1);
    return new RemovedDependant(name, nextMonth);
  }

  public record AddedDependant(String name, LocalDate effectiveFrom) {}

  /**
   * Add a dependant to the record.
   *
   * <p>A person on the record, not a priced line: no amount is quoted, because the family benefit
   * is set by the member's tier, not by who is named here.
   */
  @Transactional
  public AddedDependant addDependant(UUID memberId, String name, String relation, LocalDate dob) {
    db.sql(
            """
            INSERT INTO dependants (member_id, full_name, relation, date_of_birth)
            VALUES (:m, :name, :rel, :dob)
            """)
        .param("m", memberId)
        .param("name", name)
        .param("rel", relation)
        .param("dob", dob)
        .update();

    return new AddedDependant(
        name, LocalDate.now(java.time.ZoneOffset.UTC).withDayOfMonth(1).plusMonths(1));
  }
}
