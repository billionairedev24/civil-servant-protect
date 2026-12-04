package ng.csp.api.member.impl;

import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.benefit.api.BenefitAmountsService;
import ng.csp.api.config.RlsScope;
import ng.csp.api.domain.Nin;
import ng.csp.api.domain.Pricing;
import ng.csp.api.domain.Rails;
import ng.csp.api.member.CardQr;
import ng.csp.api.member.api.MemberService;
import ng.csp.api.web.ApiException;
import ng.csp.api.util.Rows;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Implementation of {@link MemberService}. */
@Service
public class MemberServiceImpl implements MemberService {

  private final JdbcClient db;
  /** The context's mapper, so the audit trail is serialised exactly as a response body is. */
  private final ObjectMapper json;
  private final Nin nin;
  private final BenefitAmountsService amounts;

  public MemberServiceImpl(JdbcClient db, ObjectMapper json, Nin nin, BenefitAmountsService amounts) {
    this.db = db;
    this.json = json;
    this.nin = nin;
    this.amounts = amounts;
  }

  // ── Records on the wire ────────────────────────────────────────────────────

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

  @Override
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
            m.tier(),
            // The family benefit, from the served configuration — not the
            // static schedule — so a member whose admin changed the amounts
            // sees the new figure here too, on next load.
            amounts.amountMinorFor("death", m.tier()),
            Pricing.contributionFor(m.tier()), m.memberSince()),
        new CollectionInfo(
            state.wire(),
            latest.map(Map.Entry::getKey).orElse(null),
            period.withDayOfMonth(Math.min(m.collectionDay(), period.lengthOfMonth())),
            timeline.answerDueAt()),
        List.copyOf(attention));
  }

  // ── Card ───────────────────────────────────────────────────────────────────

  @Override
  public Card card(UUID memberId, CardSigner signer, CardQr qr) {
    var m = load(memberId);
    var signed = signer.sign(m.cspId(), m.tier(), m.memberSince());
    return new Card(
        m.cspId(), m.tier(), m.memberSince(), m.railLabel(),
        signed.qrPayload(), qr.dataUri(signed.qrPayload()),
        signed.signature(), signed.expiresAt());
  }

  // ── Mandate ────────────────────────────────────────────────────────────────

  @Override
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

  @Override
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

  @Override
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

  @Transactional
  @Override
  public void replaceBeneficiaries(SessionUser session, List<PersonInput> people) {
    // Nobody on the list may hold nothing: a person with a 0% share is not a
    // beneficiary. The total alone would not catch that — 60 + 40 + 0 is 100
    // and leaves the third person with nothing — so each share is checked on
    // its own as well, before the total.
    for (var p : people) {
      if (p.sharePct() < 1) {
        throw ApiException.conflict(
            "share_below_minimum",
            "%s has a %d%% share — a beneficiary must receive at least 1%%."
                .formatted(p.name(), p.sharePct()));
      }
    }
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
  @Override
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

  @Override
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

  @Transactional
  @Override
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

  @Transactional
  @Override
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
