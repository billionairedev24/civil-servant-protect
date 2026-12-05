package ng.csp.api.benefit.impl;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ng.csp.api.benefit.api.BenefitAmountsService;
import ng.csp.api.benefit.api.BenefitCaseService;
import ng.csp.api.domain.BenefitCases;
import ng.csp.api.domain.BenefitKind;
import ng.csp.api.domain.DisabilitySubtype;
import ng.csp.api.domain.Money;
import ng.csp.api.identity.Permission;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.evidence.Evidence;
import ng.csp.api.integration.Comms;
import ng.csp.api.integration.NotificationTemplates;
import ng.csp.api.integration.Payout;
import ng.csp.api.integration.ReplayLog;
import ng.csp.api.web.ApiException;
import ng.csp.api.util.Rows;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Implementation of {@link BenefitCaseService}. */
@Service
public class BenefitCaseServiceImpl implements BenefitCaseService {

  private static final Logger log = LoggerFactory.getLogger(BenefitCaseServiceImpl.class);

  private final JdbcClient db;
  private final ObjectMapper json;
  private final Payout payout;
  private final Evidence evidence;
  private final BenefitAmountsService amounts;
  private final Comms comms;

  public BenefitCaseServiceImpl(
      JdbcClient db, ObjectMapper json, Payout payout, Evidence evidence,
      BenefitAmountsService amounts, Comms comms) {
    this.db = db;
    this.json = json;
    this.payout = payout;
    this.evidence = evidence;
    this.amounts = amounts;
    this.comms = comms;
  }

  @Override
  @Transactional
  public Opened open(
      SessionUser session, String reporterRelation, UUID beneficiaryId, Object answers, String kind) {
    var memberId = session.memberId();
    if (memberId == null) {
      throw ApiException.forbidden("A benefit case is opened against a member record.");
    }

    var benefitKind = parseKind(kind);

    // The kind's inputs, from the case answers. A disability case carries
    // its §9.3 assessment; an accident case its total medical bills, in
    // whole naira; a temporary-disability case its weeks of incapacity.
    // Anything else a client sent rides along in the answers JSON, but
    // these three are what the decision path prices from, so they are
    // columns, not buried JSON.
    var subtype = parseDisabilitySubtype(benefitKind, answers);
    var medicalBillsMinor = parseMedicalBills(benefitKind, answers);
    var weeks = parseWeeks(benefitKind, answers);

    if (beneficiaryId != null) {
      var belongs =
          db.sql(
                  """
                  SELECT count(*)::int FROM beneficiaries
                   WHERE id = :b AND member_id = :m
                  """)
              .param("b", beneficiaryId)
              .param("m", memberId)
              .query(Integer.class)
              .single();
      if (belongs == 0) {
        throw ApiException.badRequest("That beneficiary is not nominated for this member.");
      }
    }

    var ref = nextRef();
    var caseId =
        db.sql(
                """
                INSERT INTO benefit_cases
                  (case_ref, member_id, beneficiary_id, kind, status, reporter_relation, reporter_user_id,
                   answers, disability_subtype, medical_bills_minor, weeks)
                VALUES (:ref, :m, :b, :kind, 'reported', :rel, :u, CAST(:a AS jsonb),
                        :subtype, :bills, :weeks)
                RETURNING id
                """)
            .param("ref", ref)
            .param("m", memberId)
            .param("b", beneficiaryId)
            .param("kind", benefitKind.wire())
            .param("rel", reporterRelation)
            .param("u", reporterUserId(session))
            .param("a", json.writeValueAsString(answers))
            .param("subtype", subtype)
            .param("bills", medicalBillsMinor)
            .param("weeks", weeks)
            .query(UUID.class)
            .single();

    // Who reported it, on the trail. "Reported on the member app" was true of every
    // case when only a member could report one; on a death case it is usually a
    // relative, and a benefit officer reading the trail should see that.
    stage(
        caseId, "reported", "done", session.userId().toString(),
        session.role() == Role.NEXT_OF_KIN
            ? "Reported by the next of kin"
            : "Reported on the member app");
    var requiredDocs = BenefitCases.requiredDocsFor(benefitKind.wire(), answers);
    requireDocs(caseId, requiredDocs);

    return new Opened(ref, requiredDocs);
  }

  /** The kind on the wire, or a refusal when it is not one of the eight. */
  private static BenefitKind parseKind(String kind) {
    try {
      return BenefitKind.fromWire(kind);
    } catch (IllegalArgumentException e) {
      throw ApiException.badRequest(
          "A benefit request is for death, accidental death, accident, sickness, disability, "
              + "temporary disability, funeral advance or education support.");
    }
  }

  /**
   * The §9.3 assessment on a disability case, or null for any other kind.
   *
   * <p>Absent means permanent total — the assessment the build paid until
   * sub-types existed. An unknown value is refused: a typo is not an
   * assessment, and a wrong percentage is money.
   */
  private static String parseDisabilitySubtype(BenefitKind kind, Object answers) {
    if (kind != BenefitKind.DISABILITY) {
      return null;
    }
    try {
      return DisabilitySubtype.fromWire(answerString(answers, "disability_subtype")).wire();
    } catch (IllegalArgumentException e) {
      throw ApiException.badRequest(e.getMessage());
    }
  }

  /**
   * Total medical bills on an accident case, in minor — or null when the
   * request did not carry them. The reimbursement is min(bills, tier
   * limit); a case opened before bills were captured pays the tier limit,
   * as the lump sum did.
   */
  private static Long parseMedicalBills(BenefitKind kind, Object answers) {
    if (kind != BenefitKind.ACCIDENT) {
      return null;
    }
    var bills = answerNumber(answers, "medical_bills");
    if (bills == null) {
      return null;
    }
    if (bills.doubleValue() < 0 || bills.doubleValue() != bills.longValue()) {
      throw ApiException.badRequest("Medical bills are a whole number of naira, not less than ₦0.");
    }
    return Money.naira(bills.longValue());
  }

  /**
   * Weeks of incapacity on a temporary-disability case — required, 1–12.
   *
   * <p>The case cannot be priced without it: the payable is weeks times
   * the weekly rate, so a case with no weeks has no amount to approve.
   */
  private static Integer parseWeeks(BenefitKind kind, Object answers) {
    if (kind != BenefitKind.TEMPORARY_DISABILITY) {
      return null;
    }
    var weeks = answerNumber(answers, "weeks");
    if (weeks == null) {
      throw ApiException.badRequest(
          "A temporary-disability request says how many weeks of incapacity — 1 to 12.");
    }
    if (weeks.doubleValue() != weeks.intValue() || weeks.intValue() < 1 || weeks.intValue() > 12) {
      throw ApiException.badRequest("Weeks of incapacity are a whole number from 1 to 12.");
    }
    return weeks.intValue();
  }

  /** One answer, as a string, or null when the answers carry no such key. */
  private static String answerString(Object answers, String key) {
    if (answers instanceof Map<?, ?> map) {
      var value = map.get(key);
      return value == null ? null : String.valueOf(value);
    }
    return null;
  }

  /** One answer, as a number, or null when the answers carry no such key or it is not a number. */
  private static Number answerNumber(Object answers, String key) {
    if (answers instanceof Map<?, ?> map && map.get(key) instanceof Number number) {
      return number;
    }
    return null;
  }

  /**
   * The reporter on a case, if they have a user row.
   *
   * <p>A member or relative verification session has no users row — members hold no accounts — so
   * the reporter is null and the case still names the member and the relation. An administrator
   * reporting a death on someone's behalf carries their user id, as before.
   */
  private static UUID reporterUserId(ng.csp.api.identity.SessionUser session) {
    return session.role().isMemberSide() ? null : session.userId();
  }

  @Override
  public CaseDetail byRef(SessionUser session, String ref) {
    var row =
        db.sql(
                """
                SELECT b.id, b.case_ref, b.kind, b.member_id,
                       b.status::text AS status, b.amount_minor, b.funeral_advance_minor,
                       b.disability_subtype, b.medical_bills_minor, b.weeks,
                       m.tier, u.full_name AS officer_name
                  FROM benefit_cases b
                  JOIN members m ON m.id = b.member_id
                  LEFT JOIN users u ON u.id = b.decided_by
                 WHERE b.case_ref = :ref
                """)
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class),
                      rs.getString("case_ref"),
                      rs.getString("kind"),
                      rs.getObject("member_id", UUID.class),
                      rs.getString("status"),
                      rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor"),
                      rs.getLong("funeral_advance_minor"),
                      rs.getString("disability_subtype"),
                      rs.getObject("medical_bills_minor") == null
                          ? null
                          : rs.getLong("medical_bills_minor"),
                      rs.getObject("weeks") == null ? null : rs.getInt("weeks"),
                      rs.getString("tier"),
                      rs.getString("officer_name")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    var caseId = (UUID) row[0];
    var memberId = (UUID) row[3];

    // A benefit officer reads any case; everyone else reads only their own member's.
    var deciding = session.role() == Role.ASSESSOR || session.role() == Role.CSP_ADMIN;
    if (!deciding && !memberId.equals(session.memberId())) {
      throw ApiException.forbidden("That benefit case is not yours.");
    }

    var stages =
        db.sql(
                """
                SELECT stage_key, state, actor, note, occurred_at
                  FROM benefit_case_stages WHERE benefit_case_id = :c ORDER BY occurred_at, id
                """)
            .param("c", caseId)
            .query(
                (rs, n) ->
                    new Stage(
                        rs.getString("stage_key"),
                        rs.getString("state"),
                        Rows.instant(rs, "occurred_at"),
                        rs.getString("actor"),
                        rs.getString("note")))
            .list();

    var documents =
        db.sql(
                """
                SELECT doc_key, state, filename, uploaded_at
                  FROM benefit_case_documents WHERE benefit_case_id = :c ORDER BY doc_key
                """)
            .param("c", caseId)
            .query(
                (rs, n) ->
                    new Document(
                        rs.getString("doc_key"),
                        rs.getString("state"),
                        rs.getString("filename"),
                        Rows.instant(rs, "uploaded_at")))
            .list();

    var officerName = (String) row[11];
    // The benefit for this kind and tier, from the served configuration —
    // what the assessor's amount display reads, so it moves when the admin
    // moves the amounts. The stored amount is the payable once decided.
    // A funeral advance already paid is shown, not subtracted: it is
    // additional to the family benefit (proposal §9.6), never deducted.
    var kind = (String) row[2];
    var tier = (String) row[10];
    var subtype = (String) row[7];
    var billsMinor = (Long) row[8];
    var weeks = (Integer) row[9];
    var tierAmount =
        payableMinorFor(kind, tier, subtype, billsMinor, weeks);
    var status = (String) row[4];
    var storedAdvance = (Long) row[6];
    /*
     * What the family has already been paid as a rapid advance, shown
     * before the case is decided and after: a death case still waiting
     * has no stored figure yet, but the assessor deciding it needs to see
     * the advance already paid. Once decided, the stored figure is the
     * truth — the amount was fixed then, and an advance paid afterwards
     * cannot reach back into it.
     */
    var advance =
        ("approved".equals(status) || "paid".equals(status) || "declined".equals(status))
            ? storedAdvance
            : ("death".equals(kind) ? paidFuneralAdvances(memberId) : 0L);
    return new CaseDetail(
        (String) row[1], kind, status, (Long) row[5],
        tierAmount, advance,
        componentsFor(kind, tier, subtype, billsMinor, weeks),
        tier, subtype, billsMinor, weeks,
        officerName == null ? null : new BenefitOfficer(officerName, "Benefit Fund office"),
        stages, documents);
  }

  @Override
  @Transactional
  public Evidence.Upload beginUpload(
      SessionUser session, String ref, String docKey, String filename,
      String contentType, int byteSize) {

    var benefitCase = ownCase(session, ref);

    /*
     * One key per upload attempt, not per document. A second attempt writes a
     * new object rather than overwriting the first, which is what object lock
     * requires and what lets a benefit officer see that a file was replaced
     * rather than quietly find different bytes behind the same key.
     */
    var key = "benefit-cases/%s/%s/%s%s".formatted(benefitCase[0], docKey, UUID.randomUUID(), extensionFor(contentType));

    var updated =
        db.sql(
                """
                UPDATE benefit_case_documents
                   SET filename = :f, content_type = :ct, byte_size = :size, storage_key = :key
                 WHERE benefit_case_id = :c AND doc_key = :k AND state <> 'received'
                """)
            .param("f", filename)
            .param("ct", contentType)
            .param("size", byteSize)
            .param("key", key)
            .param("c", benefitCase[0])
            .param("k", docKey)
            .update();

    if (updated == 0) {
      throw ApiException.badRequest(
          "%s is not a document this case is still waiting for.".formatted(docKey));
    }

    return evidence.begin(key, contentType, byteSize);
  }

  /** The extension keeps a downloaded file openable; the content type is what is enforced. */
  private static String extensionFor(String contentType) {
    return switch (contentType) {
      case "application/pdf" -> ".pdf";
      case "image/png" -> ".png";
      default -> ".jpg";
    };
  }

  @Override
  @Transactional
  public DocumentResult attachDocument(SessionUser session, String ref, String docKey) {

    var benefitCase = ownCase(session, ref);

    /*
     * Coalesced, because `optional()` on a row whose only column is NULL comes
     * back empty — which would report a document the case does not ask for
     * when what happened is that nobody asked for an upload URL yet. Two
     * different mistakes by the client, and they need two different messages.
     */
    var storageKey =
        db.sql(
                """
                SELECT coalesce(storage_key, '') FROM benefit_case_documents
                 WHERE benefit_case_id = :c AND doc_key = :k
                """)
            .param("c", benefitCase[0])
            .param("k", docKey)
            .query(String.class)
            .optional()
            // The required list is derived server-side, so a client asking to
            // attach something outside it is out of date rather than right.
            .orElseThrow(
                () ->
                    ApiException.badRequest(
                        "%s is not a document this case asks for.".formatted(docKey)));

    if (storageKey.isEmpty()) {
      throw ApiException.badRequest("Ask for an upload URL for %s first.".formatted(docKey));
    }
    if (!evidence.exists(storageKey)) {
      throw ApiException.badRequest("That file did not arrive. Send it again.");
    }

    db.sql(
            """
            UPDATE benefit_case_documents SET state = 'received', uploaded_at = now()
             WHERE benefit_case_id = :c AND doc_key = :k
            """)
        .param("c", benefitCase[0])
        .param("k", docKey)
        .update();

    var outstanding =
        db.sql("SELECT count(*)::int FROM benefit_case_documents WHERE benefit_case_id = :c AND state = 'required'")
            .param("c", benefitCase[0])
            .query(Integer.class)
            .single();

    if (outstanding == 0) {
      db.sql("UPDATE benefit_cases SET status = 'verifying' WHERE id = :c").param("c", benefitCase[0]).update();
      stage((UUID) benefitCase[0], "documents_received", "done", session.userId().toString(),
          "All required documents received");
    }

    return new DocumentResult(docKey, outstanding);
  }

  /** The benefit case, if it is this member's. Everything a reporter does goes through here. */
  private Object[] ownCase(SessionUser session, String ref) {
    var benefitCase =
        db.sql("SELECT id, member_id FROM benefit_cases WHERE case_ref = :ref")
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class), rs.getObject("member_id", UUID.class)
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    if (!benefitCase[1].equals(session.memberId())) {
      throw ApiException.forbidden("That benefit case is not yours.");
    }
    return benefitCase;
  }

  @Override
  public StoredDocument document(SessionUser session, String ref, String docKey) {
    var officer = session.role().can(Permission.BENEFIT_CASE_READ_ANY);
    var caseId = officer ? anyCase(ref) : (UUID) ownCase(session, ref)[0];

    var row =
        db.sql(
                """
                SELECT storage_key, filename, content_type FROM benefit_case_documents
                 WHERE benefit_case_id = :c AND doc_key = :k AND state = 'received'
                """)
            .param("c", caseId)
            .param("k", docKey)
            .query(
                (rs, n) ->
                    new String[] {
                      rs.getString("storage_key"),
                      rs.getString("filename"),
                      rs.getString("content_type")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("That document has not been uploaded."));

    /*
     * A row with no stored file — the seed used to write these, and a
     * database seeded before the fix still holds them. A missing file is a
     * missing document, not a server error: evidence.read(null) is a
     * NullPointerException, which is a 500 that tells the officer nothing.
     */
    if (row[0] == null) {
      throw ApiException.notFound("That document has not been uploaded.");
    }

    return new StoredDocument(row[1], row[2], evidence.read(row[0]));
  }

  private UUID anyCase(String ref) {
    return db.sql("SELECT id FROM benefit_cases WHERE case_ref = :ref")
        .param("ref", ref)
        .query(UUID.class)
        .optional()
        .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));
  }

  @Override
  public Subject subject(SessionUser session) {
    var memberId = session.memberId();
    if (memberId == null) {
      throw ApiException.forbidden("A benefit case is opened against a member record.");
    }
    return db.sql("SELECT full_name, csp_id FROM members WHERE id = :id")
        .param("id", memberId)
        .query((rs, n) -> new Subject(rs.getString("full_name"), rs.getString("csp_id")))
        .optional()
        .orElseThrow(() -> ApiException.notFound("No member record."));
  }

  @Override
  public List<MyCase> mine(SessionUser session) {
    if (session.memberId() == null) {
      throw ApiException.badRequest("Only a member has benefit cases of their own.");
    }
    return db.sql(
            """
            SELECT b.case_ref, b.kind, b.status::text AS status, b.amount_minor, b.created_at,
                   m.tier, b.disability_subtype, b.medical_bills_minor, b.weeks
              FROM benefit_cases b JOIN members m ON m.id = b.member_id
             WHERE b.member_id = :m
             ORDER BY b.created_at DESC
             LIMIT 50
            """)
        .param("m", session.memberId())
        .query(
            (rs, n) ->
                new MyCase(
                    rs.getString("case_ref"),
                    rs.getString("kind"),
                    rs.getString("status"),
                    rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor"),
                    Rows.instant(rs, "created_at"),
                    rs.getString("tier"),
                    rs.getString("disability_subtype"),
                    rs.getObject("medical_bills_minor") == null
                        ? null
                        : rs.getLong("medical_bills_minor"),
                    rs.getObject("weeks") == null ? null : rs.getInt("weeks")))
        .list();
  }

  @Override
  public SponsorCases forSponsor(UUID sponsorId) {
    var cases =
        db.sql(
                """
                /*
                 * A projection, not `benefit_cases`.
                 *
                 * `benefit_cases` is closed to a sponsor by policy and stays closed: a
                 * policy loose enough to let them read the row lets them read
                 * the amount, the officer's note and the payout account through
                 * any query that asks, because RLS is row-level and this
                 * restriction is about columns. sponsor_benefit_case_view holds the
                 * few facts an employer is entitled to and cannot grow the rest
                 * by accident. See V9/V21.
                 */
                SELECT v.case_ref, v.state, v.created_at, v.awaiting_sponsor,
                       m.full_name, m.csp_id, b.kind
                  FROM sponsor_benefit_case_view v JOIN members m ON m.id = v.member_id
                 JOIN benefit_cases b ON b.case_ref = v.case_ref
                 -- Open means undecided: paid cases leave on paid_at, and a declined
                 -- case is decided too, so it leaves on state. Listing it under
                 -- "open benefit cases" with a Declined badge is the screen
                 -- contradicting its own heading.
                 WHERE v.sponsor_id = :s AND v.paid_at IS NULL AND v.state <> 'declined'
                 ORDER BY v.created_at DESC
                 LIMIT 100
                """)
            .param("s", sponsorId)
            .query(
                (rs, n) ->
                    new SponsorCase(
                        rs.getString("case_ref"),
                        rs.getString("kind"),
                        rs.getString("state"),
                        Rows.instant(rs, "created_at"),
                        rs.getString("full_name"),
                        rs.getString("csp_id"),
                        rs.getBoolean("awaiting_sponsor")))
            .list();

    /*
     * Paid this year, in total. An employer seeing "₦18.4m went to the families
     * of your staff" is the number that gets a scheme renewed, and it discloses
     * nothing about any one household.
     */
    var totals =
        db.sql(
                """
                SELECT paid_count AS n, paid_minor AS total FROM csp.sponsor_benefit_cases_paid(:s)
                """)
            .param("s", sponsorId)
            .query((rs, n) -> new long[] {rs.getInt("n"), rs.getLong("total")})
            .single();

    return new SponsorCases(cases, cases.size(), (int) totals[0], totals[1]);
  }

  @Override
  public List<QueueItem> queue() {
    return db.sql(
            """
            SELECT b.case_ref, b.kind, b.status::text AS status, b.created_at,
                   m.full_name, m.csp_id, m.mda, m.tier,
                   b.disability_subtype, b.medical_bills_minor, b.weeks, b.amount_minor,
                   (SELECT count(*) FILTER (WHERE d.state = 'required')
                      FROM benefit_case_documents d WHERE d.benefit_case_id = b.id)::int AS outstanding
              FROM benefit_cases b JOIN members m ON m.id = b.member_id
             -- The queue is work waiting: paid and declined are both decided, so
             -- both leave it. The screen says as much ("settled claims leave the
             -- queue"), and decide() already refuses either state as decided.
             WHERE b.status NOT IN ('paid', 'declined')
             ORDER BY b.created_at
             LIMIT 100
            """)
        .query(
            (rs, n) ->
                new QueueItem(
                    rs.getString("case_ref"),
                    rs.getString("kind"),
                    rs.getString("status"),
                    Rows.instant(rs, "created_at"),
                    rs.getString("full_name"),
                    rs.getString("csp_id"),
                    rs.getInt("outstanding"),
                    rs.getString("mda"),
                    rs.getString("tier"),
                    rs.getString("disability_subtype"),
                    rs.getObject("medical_bills_minor") == null
                        ? null
                        : rs.getLong("medical_bills_minor"),
                    rs.getObject("weeks") == null ? null : rs.getInt("weeks"),
                    rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor")))
        .list();
  }

  @Override
  @Transactional
  public String decide(SessionUser session, String ref, String decision, String note, Long amountMinor) {
    var row =
        db.sql(
                """
                SELECT b.id, b.member_id, b.kind, b.status::text AS status, m.tier,
                       m.status::text AS member_status,
                       b.disability_subtype, b.medical_bills_minor, b.weeks
                  FROM benefit_cases b JOIN members m ON m.id = b.member_id
                 WHERE b.case_ref = :ref
                """)
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class),
                      rs.getObject("member_id", UUID.class),
                      rs.getString("kind"),
                      rs.getString("status"),
                      rs.getString("tier"),
                      rs.getString("member_status"),
                      rs.getString("disability_subtype"),
                      rs.getObject("medical_bills_minor") == null
                          ? null
                          : rs.getLong("medical_bills_minor"),
                      rs.getObject("weeks") == null ? null : rs.getInt("weeks")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    var caseId = (UUID) row[0];
    var memberId = (UUID) row[1];
    var kind = (String) row[2];
    var status = (String) row[3];
    var tier = (String) row[4];
    /*
     * An approved case is decided: the forward step from it is pay, not a
     * second decision. Re-deciding it would re-stage the decision, re-notify
     * the member, and let an approval be quietly turned back into a decline
     * after the fact — so a retry, or a double-click, is refused rather than
     * applied twice.
     */
    if ("approved".equals(status) || "paid".equals(status) || "declined".equals(status)) {
      throw ApiException.conflict(
          "already_decided", "That benefit case is already %s.".formatted(status));
    }

    /*
     * The amount comes from the served benefit-amounts configuration, never
     * from a constant and never from the officer: an approval sets the amount
     * the scheme rules give for this kind and tier, and a caller-supplied
     * amount that disagrees with it is refused rather than recorded. A
     * funeral advance is the flat figure, whatever the tier. A funeral
     * advance already paid to the family is NOT taken off the family
     * benefit: proposal §9.6 makes it additional, rapid assistance while
     * the death claim is assessed — so it is recorded on the case for the
     * assessor to see, and the death case pays the full family benefit.
     */
    long payable =
        payableMinorFor(
            kind, tier, (String) row[6], (Long) row[7], (Integer) row[8]);
    long advanceRecorded = "death".equals(kind) ? paidFuneralAdvances(memberId) : 0;

    Long approvedAmount = null;
    if ("approve".equals(decision)) {
      // §7 step 3: the scheme confirms membership was active, contributions
      // were current per the ledger, and the benefit amount per the scheme
      // rules — before it approves, not after it has paid.
      requireEligible(memberId, (String) row[5]);
      if (payable <= 0) {
        throw ApiException.conflict(
            "no_benefit_amount", "That member's tier has no benefit amount in the schedule.");
      }
      if (amountMinor != null && amountMinor.longValue() != payable) {
        throw ApiException.badRequest(
            "The benefit amount comes from the tier rules: %d minor for this %s case%s."
                .formatted(
                    payable, kind,
                    advanceRecorded > 0
                        ? " — ₦%,d funeral advance already paid is additional to the family benefit, not deducted from it"
                            .formatted(advanceRecorded / 100)
                        : ""));
      }
      approvedAmount = payable;
    }

    var nextStatus =
        switch (decision) {
          case "approve" -> "approved";
          case "decline" -> "declined";
          default -> "verifying";
        };

    db.sql(
            """
            UPDATE benefit_cases
               SET status = CAST(:s AS benefit_case_status),
                   decision = :d,
                   decision_note = :n,
                   decided_at = now(),
                   decided_by = :u,
                   funeral_advance_minor = :adv,
                   amount_minor = COALESCE(:amt, amount_minor)
             WHERE id = :id
            """)
        .param("s", nextStatus)
        .param("d", decision)
        .param("n", note)
        .param("u", session.userId())
        .param("adv", advanceRecorded)
        .param("amt", approvedAmount)
        .param("id", caseId)
        .update();

    stage(caseId, "request_more".equals(decision) ? "more_needed" : nextStatus, "done",
        session.userId().toString(), note);
    if (advanceRecorded > 0 && "approve".equals(decision)) {
      stage(
          caseId, "funeral_advance_additional", "done", session.userId().toString(),
          "₦%,d funeral advance already paid — additional to the family benefit, not deducted from it."
              .formatted(advanceRecorded / 100));
    }
    notifyCaseUpdate(memberId, ref, kind, nextStatus, approvedAmount);
    return nextStatus;
  }

  /**
   * §7 step 3, the eligibility half: membership active, contributions current.
   *
   * <p>Active is the member's status: {@code enrolled}. Current is the
   * ledger: the latest confirmed contribution must be for this payroll month
   * or the one before it. A member with no contribution rows at all has
   * nothing due yet — cover that started days ago, before any payroll ran —
   * so there is nothing to be behind on, and the check passes.
   */
  private void requireEligible(UUID memberId, String memberStatus) {
    if (!"enrolled".equals(memberStatus)) {
      throw ApiException.conflict(
          "membership_not_active",
          "That membership is %s, not active — the scheme cannot approve a benefit on it."
              .formatted(memberStatus));
    }
    var latestConfirmed =
        db.sql(
                """
                SELECT max(period) FROM contributions
                 WHERE member_id = :m AND status = 'confirmed' AND source <> 'reversal'
                """)
            .param("m", memberId)
            .query(LocalDate.class)
            .optional()
            .orElse(null);
    var anyRows =
        db.sql("SELECT count(*)::int FROM contributions WHERE member_id = :m")
            .param("m", memberId)
            .query(Integer.class)
            .single();
    if (anyRows > 0) {
      var currentFrom = LocalDate.now(ZoneOffset.UTC).withDayOfMonth(1).minusMonths(1);
      if (latestConfirmed == null || latestConfirmed.isBefore(currentFrom)) {
        throw ApiException.conflict(
            "contributions_not_current",
            "The contribution ledger shows no confirmed deduction for this member in the current "
                + "or previous payroll month — the scheme cannot approve a benefit until "
                + "contributions are current.");
      }
    }
  }

  /**
   * What the scheme rules pay for this case, in minor — the figure an
   * approval sets and a caller-supplied amount must match.
   *
   * <ul>
   *   <li>Death: the life benefit for the tier.
   *   <li>Accidental death: the life benefit plus the additional
   *       accidental-death benefit for the tier (§9.2).
   *   <li>Disability: the tier's disability sum times the §9.3 percentage
   *       for the case's sub-type.
   *   <li>Accident: the medical bills reimbursed, up to the tier limit
   *       (§9.5) — a case with no bills captured pays the tier limit.
   *   <li>Temporary disability: weeks times the weekly rate, capped at
   *       the configured maximum weeks (§9.4).
   *   <li>Anything else: the configured amount for the kind and tier.
   * </ul>
   *
   * <p>A funeral advance already paid is deliberately not in here: it is
   * additional, never deducted (§9.6).
   */
  private long payableMinorFor(
      String kind, String tier, String disabilitySubtype, Long medicalBillsMinor, Integer weeks) {
    return switch (kind) {
      case "accidental_death" ->
          amounts.amountMinorFor("death", tier) + amounts.amountMinorFor("accidental_death", tier);
      case "disability" -> {
        var base = amounts.amountMinorFor("disability", tier);
        var percentage = DisabilitySubtype.fromWire(disabilitySubtype).percentage();
        yield base * percentage / 100;
      }
      case "accident" -> {
        var limit = amounts.amountMinorFor("accident", tier);
        yield medicalBillsMinor == null ? limit : Math.min(medicalBillsMinor, limit);
      }
      case "temporary_disability" -> {
        var rate = amounts.temporaryDisability();
        var payableWeeks = weeks == null ? 0 : Math.min(weeks, rate.maxWeeks());
        yield payableWeeks * rate.weeklyMinor();
      }
      default -> amounts.amountMinorFor(kind, tier);
    };
  }

  /**
   * The payable broken into its parts, in minor — they sum to
   * {@link #payableMinorFor}. One entry for most kinds; an accidental-death
   * case has two, so the family can see the life benefit and the additional
   * accidental-death benefit separately.
   */
  private Map<String, Long> componentsFor(
      String kind, String tier, String disabilitySubtype, Long medicalBillsMinor, Integer weeks) {
    if ("accidental_death".equals(kind)) {
      var components = new LinkedHashMap<String, Long>();
      components.put("death", amounts.amountMinorFor("death", tier));
      components.put("accidental_death", amounts.amountMinorFor("accidental_death", tier));
      return components;
    }
    return Map.of(kind, payableMinorFor(kind, tier, disabilitySubtype, medicalBillsMinor, weeks));
  }

  /** Funeral advances already paid to this member's family, in minor. */
  private long paidFuneralAdvances(UUID memberId) {
    return db.sql(
            """
            SELECT COALESCE(sum(amount_minor), 0)::bigint FROM benefit_cases
             WHERE member_id = :m AND kind = 'funeral_advance' AND status = 'paid'
            """)
        .param("m", memberId)
        .query(Long.class)
        .single();
  }

  /**
   * Tell the member's phone what happened to their benefit case.
   *
   * <p>Best-effort and after commit, like the enrolment SMS: a notification
   * that fails must not fail the decision, and a notification about a
   * decision that rolled back must never go out. The message names the
   * benefit type — "accident benefit", not "death benefit" — because the
   * family reading it may be dealing with a hospital bill, not a funeral.
   */
  private void notifyCaseUpdate(
      UUID memberId, String ref, String kind, String status, Long amountMinor) {
    var member =
        db.sql("SELECT full_name, csp_id, msisdn FROM members WHERE id = :m")
            .param("m", memberId)
            .query(
                (rs, n) ->
                    new String[] {
                      rs.getString("full_name"), rs.getString("csp_id"), rs.getString("msisdn")
                    })
            .optional()
            .orElse(null);
    if (member == null || member[2] == null || member[2].isBlank()) {
      return;
    }
    var outcome =
        switch (status) {
          case "approved" -> "approved";
          case "declined" -> "declined";
          case "paid" -> "paid";
          default -> "needs more information";
        };
    var values = new java.util.HashMap<String, String>();
    values.put("name", member[0]);
    values.put("cspId", member[1]);
    values.put("kind", kindLabel(kind));
    values.put("ref", ref);
    values.put("outcome", outcome);
    if (amountMinor != null) {
      values.put("amount", NotificationTemplates.nairaOf(amountMinor));
    }
    var subject = ref + ":" + outcome;
    org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
        new org.springframework.transaction.support.TransactionSynchronization() {
          @Override
          public void afterCommit() {
            try {
              comms.notify(member[2], "benefit_case_update", values, subject);
            } catch (RuntimeException e) {
              log.warn("could not send the benefit-case SMS for {}: {}", ref, e.getMessage());
            }
          }
        });
  }

  /** "funeral advance", "accident benefit" — the words a family is told, not the wire value. */
  private static String kindLabel(String kind) {
    return switch (kind) {
      case "death" -> "death benefit";
      case "accidental_death" -> "accidental death benefit";
      case "accident" -> "accident benefit";
      case "sickness" -> "sickness benefit";
      case "disability" -> "disability benefit";
      case "temporary_disability" -> "temporary disability benefit";
      case "funeral_advance" -> "funeral advance";
      case "education_support" -> "education support";
      default -> kind.replace('_', ' ');
    };
  }

  @Override
  @Transactional
  public Paid pay(SessionUser session, String ref, String bankCode, String accountNumber) {
    var benefitCase =
        db.sql(
                """
                SELECT id, member_id, kind, status::text AS status, amount_minor, decided_by, paid_at
                  FROM benefit_cases WHERE case_ref = :ref
                """)
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class),
                      rs.getObject("member_id", UUID.class),
                      rs.getString("kind"),
                      rs.getString("status"),
                      rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor"),
                      rs.getObject("decided_by", UUID.class),
                      rs.getObject("paid_at")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    var caseId = (UUID) benefitCase[0];
    var status = (String) benefitCase[3];
    var amountMinor = (Long) benefitCase[4];
    var decider = (UUID) benefitCase[5];

    if (benefitCase[6] != null) {
      throw ApiException.conflict("already_paid", "That benefit case has already been paid.");
    }
    if (!"approved".equals(status)) {
      throw ApiException.conflict(
          "not_approved", "Only an approved benefit case can be paid. This one is %s.".formatted(status));
    }
    if (amountMinor == null || amountMinor <= 0) {
      throw ApiException.conflict("no_amount", "That benefit case has no approved amount.");
    }
    if (session.userId().equals(decider)) {
      throw ApiException.conflict(
          "decider_is_payer",
          "You decided this benefit case. Someone else has to send the money — that is the whole point "
              + "of the check.");
    }

    // Ask the bank who this account belongs to, before sending anything to it.
    var accountName = payout.resolveAccountName(bankCode, accountNumber, ref);

    Payout.Transferred sent;
    try {
      sent =
          payout.transfer(
              new Payout.Account(bankCode, accountNumber, accountName),
              amountMinor,
              "CSP benefit " + ref,
              ref);
    } catch (ReplayLog.AlreadyDone e) {
      // The instruction is already out. Saying so is the only safe answer: the
      // alternative is a second transfer for the same case.
      throw ApiException.conflict(
          "already_instructed",
          "A payment for that benefit case has already been instructed. Check the replay log before "
              + "sending another.");
    }

    db.sql(
            """
            UPDATE benefit_cases
               SET status = 'paid',
                   payout_bank_code = :bank,
                   payout_account_number = :acct,
                   payout_account_name = :name,
                   payout_session_id = :session,
                   paid_at = now(),
                   paid_by = :by
             WHERE id = :id
            """)
        .param("bank", bankCode)
        .param("acct", accountNumber)
        .param("name", accountName)
        .param("session", sent.sessionId())
        .param("by", session.userId())
        .param("id", caseId)
        .update();

    stage(caseId, "paid", "done", session.userId().toString(), "Paid to " + accountName);
    notifyCaseUpdate(
        (UUID) benefitCase[1], ref, (String) benefitCase[2], "paid", sent.amountMinor());
    return new Paid(ref, "paid", sent.sessionId(), sent.amountMinor(), accountName);
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  /** BEN-2026-0091. Short enough to read down a phone line. */
  private String nextRef() {
    var year = LocalDate.now(ZoneOffset.UTC).getYear();
    var n =
        db.sql(
                """
                SELECT COALESCE(MAX(substring(case_ref from 10)::int), 0) + 1
                  FROM benefit_cases WHERE case_ref LIKE :prefix
                """)
            .param("prefix", "BEN-" + year + "-%")
            .query(Integer.class)
            .single();
    return "BEN-%d-%04d".formatted(year, n);
  }

  private void stage(UUID caseId, String key, String state, String actor, String note) {
    db.sql(
            """
            INSERT INTO benefit_case_stages (benefit_case_id, stage_key, state, actor, note)
            VALUES (:c, :k, :s, :a, :n)
            """)
        .param("c", caseId)
        .param("k", key)
        .param("s", state)
        .param("a", actor)
        .param("n", note)
        .update();
  }

  private void requireDocs(UUID caseId, List<String> keys) {
    for (var key : keys) {
      db.sql("INSERT INTO benefit_case_documents (benefit_case_id, doc_key, state) VALUES (:c, :k, 'required')")
          .param("c", caseId)
          .param("k", key)
          .update();
    }
  }
}
