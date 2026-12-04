package ng.csp.api.benefit.impl;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import ng.csp.api.benefit.api.BenefitCaseService;
import ng.csp.api.identity.Permission;
import ng.csp.api.identity.Role;
import ng.csp.api.identity.SessionUser;
import ng.csp.api.domain.BenefitCases;
import ng.csp.api.domain.Pricing;
import ng.csp.api.evidence.Evidence;
import ng.csp.api.integration.Payout;
import ng.csp.api.integration.ReplayLog;
import ng.csp.api.web.ApiException;
import ng.csp.api.util.Rows;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

/** Implementation of {@link BenefitCaseService}. */
@Service
public class BenefitCaseServiceImpl implements BenefitCaseService {

  private final JdbcClient db;
  private final ObjectMapper json;
  private final Payout payout;
  private final Evidence evidence;

  public BenefitCaseServiceImpl(JdbcClient db, ObjectMapper json, Payout payout, Evidence evidence) {
    this.db = db;
    this.json = json;
    this.payout = payout;
    this.evidence = evidence;
  }

  @Override
  @Transactional
  public Opened open(SessionUser session, String reporterRelation, UUID beneficiaryId, Object answers) {
    var memberId = session.memberId();
    if (memberId == null) {
      throw ApiException.forbidden("A benefit case is opened against a member record.");
    }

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
                  (case_ref, member_id, beneficiary_id, status, reporter_relation, reporter_user_id, answers)
                VALUES (:ref, :m, :b, 'reported', :rel, :u, CAST(:a AS jsonb))
                RETURNING id
                """)
            .param("ref", ref)
            .param("m", memberId)
            .param("b", beneficiaryId)
            .param("rel", reporterRelation)
            .param("u", reporterUserId(session))
            .param("a", json.writeValueAsString(answers))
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
    requireDocs(caseId, BenefitCases.requiredDocs());

    return new Opened(ref, BenefitCases.requiredDocs());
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
                SELECT b.id, b.case_ref, b.member_id,
                       b.status::text AS status, b.amount_minor, u.full_name AS officer_name
                  FROM benefit_cases b LEFT JOIN users u ON u.id = b.decided_by
                 WHERE b.case_ref = :ref
                """)
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class),
                      rs.getString("case_ref"),
                      rs.getObject("member_id", UUID.class),
                      rs.getString("status"),
                      rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor"),
                      rs.getString("officer_name")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    var caseId = (UUID) row[0];
    var memberId = (UUID) row[2];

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

    var officerName = (String) row[5];
    return new CaseDetail(
        (String) row[1], (String) row[3], (Long) row[4],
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
    return db.sql("SELECT display_name, csp_id FROM members WHERE id = :id")
        .param("id", memberId)
        .query((rs, n) -> new Subject(rs.getString("display_name"), rs.getString("csp_id")))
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
            SELECT case_ref, status::text AS status, amount_minor, created_at
              FROM benefit_cases
             WHERE member_id = :m
             ORDER BY created_at DESC
             LIMIT 50
            """)
        .param("m", session.memberId())
        .query(
            (rs, n) ->
                new MyCase(
                    rs.getString("case_ref"),
                    rs.getString("status"),
                    rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor"),
                    Rows.instant(rs, "created_at")))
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
                       m.display_name, m.csp_id
                  FROM sponsor_benefit_case_view v JOIN members m ON m.id = v.member_id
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
                        rs.getString("state"),
                        Rows.instant(rs, "created_at"),
                        rs.getString("display_name"),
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
            SELECT b.case_ref, b.status::text AS status, b.created_at,
                   m.display_name, m.csp_id, m.mda,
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
                    rs.getString("status"),
                    Rows.instant(rs, "created_at"),
                    rs.getString("display_name"),
                    rs.getString("csp_id"),
                    rs.getInt("outstanding"),
                    rs.getString("mda")))
        .list();
  }

  @Override
  @Transactional
  public String decide(SessionUser session, String ref, String decision, String note, Long amountMinor) {
    var row =
        db.sql(
                """
                SELECT b.id, b.status::text AS status, m.tier
                  FROM benefit_cases b JOIN members m ON m.id = b.member_id
                 WHERE b.case_ref = :ref
                """)
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class),
                      rs.getString("status"),
                      rs.getString("tier")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    var caseId = (UUID) row[0];
    var status = (String) row[1];
    if ("paid".equals(status) || "declined".equals(status)) {
      throw ApiException.conflict(
          "already_decided", "That benefit case is already %s.".formatted(status));
    }

    long tierAmount = Pricing.benefitAmountFor((String) row[2]);
    Long approvedAmount = null;
    if ("approve".equals(decision)) {
      if (tierAmount <= 0) {
        throw ApiException.conflict(
            "no_benefit_amount", "That member's tier has no benefit amount in the schedule.");
      }
      if (amountMinor != null && amountMinor.longValue() != tierAmount) {
        throw ApiException.badRequest(
            "The benefit amount comes from the tier rules: %d minor for this member's tier."
                .formatted(tierAmount));
      }
      approvedAmount = tierAmount;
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
                   amount_minor = COALESCE(:amt, amount_minor)
             WHERE id = :id
            """)
        .param("s", nextStatus)
        .param("d", decision)
        .param("n", note)
        .param("u", session.userId())
        .param("amt", approvedAmount)
        .param("id", caseId)
        .update();

    stage(caseId, "request_more".equals(decision) ? "more_needed" : nextStatus, "done",
        session.userId().toString(), note);
    return nextStatus;
  }

  @Override
  @Transactional
  public Paid pay(SessionUser session, String ref, String bankCode, String accountNumber) {
    var benefitCase =
        db.sql(
                """
                SELECT id, status::text AS status, amount_minor, decided_by, paid_at
                  FROM benefit_cases WHERE case_ref = :ref
                """)
            .param("ref", ref)
            .query(
                (rs, n) ->
                    new Object[] {
                      rs.getObject("id", UUID.class),
                      rs.getString("status"),
                      rs.getObject("amount_minor") == null ? null : rs.getLong("amount_minor"),
                      rs.getObject("decided_by", UUID.class),
                      rs.getObject("paid_at")
                    })
            .optional()
            .orElseThrow(() -> ApiException.notFound("No benefit case with that reference."));

    var caseId = (UUID) benefitCase[0];
    var status = (String) benefitCase[1];
    var amountMinor = (Long) benefitCase[2];
    var decider = (UUID) benefitCase[3];

    if (benefitCase[4] != null) {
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
