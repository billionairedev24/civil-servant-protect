package ng.csp.api.attention.impl;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import ng.csp.api.attention.api.AttentionService;
import ng.csp.api.identity.Permission;
import ng.csp.api.identity.SessionUser;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * Implementation of {@link AttentionService}.
 *
 * <p>Read-only, and deliberately boring: one query per kind of waiting work,
 * each gated on the permission that makes it the caller's job. Nothing here
 * changes a permission, a lifecycle, or a balance — it only lists what is
 * already waiting, so an officer's home screen can find them instead of the
 * other way round.
 *
 * <p>Maker–checker is respected in the reads, not just in the actions: an
 * approver is never shown a batch they built (they cannot authorise it), and
 * never shown an exception they proposed (they cannot resolve it).
 */
@Service
public class AttentionServiceImpl implements AttentionService {

  private final JdbcClient db;

  public AttentionServiceImpl(JdbcClient db) {
    this.db = db;
  }

  @Override
  public Attention attention(SessionUser session) {
    var me = session.userId();
    var scoped = session.sponsorId();
    var role = session.role();

    var canAuthorise = role.can(Permission.BATCH_AUTHORISE);
    var canBuild = role.can(Permission.BATCH_BUILD);
    var canResolve = role.can(Permission.EXCEPTION_RESOLVE);
    var canPropose = role.can(Permission.EXCEPTION_PROPOSE);
    var canClose = role.can(Permission.CYCLE_CLOSE);
    var canManageMembers = role.can(Permission.MEMBERS_MANAGE);
    var canDecide = role.can(Permission.BENEFIT_CASE_DECIDE);
    var canPay = role.can(Permission.BENEFIT_CASE_PAY);

    var readOnly =
        !canAuthorise && !canBuild && !canResolve && !canPropose && !canClose
            && !canManageMembers && !canDecide && !canPay;

    var items = new ArrayList<Item>();

    if (readOnly) {
      // A viewer takes no action, by design. What they get is the same
      // waiting work, stated as who it is waiting on — no buttons.
      items.addAll(
          batches(scoped, "draft", MakerFilter.ANY, null, "batch_authorisation", "upload", null)
              .stream()
              .map(b -> summary(b, "the approver", "batch waiting for authorisation"))
              .toList());
      items.addAll(
          exceptionGroups(scoped, true, null).stream()
              .map(g -> summary(g, "the approver", "exceptions waiting for a decision"))
              .toList());
      items.addAll(
          exceptionGroups(scoped, false, null).stream()
              .map(g -> summary(g, "a preparer", "exceptions still needing a fix proposed"))
              .toList());
      items.addAll(benefitDecisionCount());
      return new Attention(true, items);
    }

    if (canAuthorise) {
      // Drafts built by somebody else: the maker cannot be the checker.
      items.addAll(
          batches(scoped, "draft", MakerFilter.EXCLUDE, me, "batch_authorisation", "upload", null));
    }
    if (canResolve) {
      items.addAll(exceptionGroups(scoped, true, me));
    }
    if (canClose) {
      items.addAll(cyclesReadyToClose(scoped));
    }
    if (canBuild && !canAuthorise) {
      // The preparer's own batches, through their life: waiting for an
      // approver, authorised and waiting to be sent, submitted and waiting
      // for the return file. Another preparer's batches are not hers to act
      // on, so they are not hers to be told about.
      items.addAll(
          batches(scoped, "draft", MakerFilter.ONLY, me, "batch_waiting_approver", "upload", null));
      items.addAll(
          batches(
              scoped, "authorised", MakerFilter.ONLY, me, "batch_waiting_send", "upload",
              "authorised_by"));
      items.addAll(
          batches(scoped, "submitted", MakerFilter.ONLY, me, "batch_waiting_return", "remit", null));
    }
    if (canPropose && !canResolve) {
      // Exceptions with no proposal yet. An approver also holds the propose
      // permission, but proposing is the preparer's half — and an approver
      // who proposed could not resolve it afterwards.
      items.addAll(exceptionGroups(scoped, false, null));
    }
    if (canManageMembers) {
      items.addAll(reviewGroups(scoped));
    }
    if (canDecide) {
      // Papers complete, waiting for a decision. No amount: the assessor
      // decides without ever being shown it.
      items.addAll(benefitCases("verifying", "benefit_decision", "assessing", false));
    }
    if (canPay) {
      items.addAll(benefitCases("approved", "benefit_payment", "assessing", true));
    }

    return new Attention(false, items);
  }

  /** A read-only restatement of an actionable item: same facts, no target, no button. */
  private Item summary(Item item, String waitingOn, String label) {
    return new Item(
        "waiting_summary", item.sponsorId(), item.sponsorName(), item.payrollMonth(),
        item.amountMinor(), item.actorName(), null, waitingOn, item.count(), null, null, label);
  }

  /** Which batches, relative to the caller, a batch query returns. */
  private enum MakerFilter {
    /** Every maker's batches. */
    ANY,
    /** Every maker's batches except the caller's own — maker–checker. */
    EXCLUDE,
    /** Only the caller's own batches. */
    ONLY
  }

  /**
   * Deduction batches in one lifecycle status.
   *
   * @param actorColumn which officer the item names: null names the maker
   *     ({@code created_by}), {@code "authorised_by"} names the authoriser —
   *     the person an authorised batch is waiting on is the maker who must
   *     send it, and the actor worth naming is the one who authorised it
   */
  private List<Item> batches(
      UUID scoped, String status, MakerFilter maker, UUID me, String kind, String target,
      String actorColumn) {
    var actorJoin =
        "authorised_by".equals(actorColumn)
            ? "LEFT JOIN users au ON au.id = pb.authorised_by"
            : "LEFT JOIN users au ON au.id = pb.created_by";
    var makerClause =
        switch (maker) {
          case ANY -> "";
          case EXCLUDE -> " AND (pb.created_by IS NULL OR pb.created_by <> :me)\n";
          case ONLY -> " AND pb.created_by = :me\n";
        };
    var sql =
        """
        SELECT pb.payroll_month, pb.total_amount_minor,
               s.id AS sponsor_id, s.name AS sponsor_name, au.full_name AS actor_name
          FROM payroll_batches pb
          JOIN collection_cycles cc ON cc.id = pb.cycle_id
          JOIN sponsors s ON s.id = cc.sponsor_id
        """
            + actorJoin
            + """
                 WHERE pb.batch_type = 'deduction' AND pb.status = :status
              """
            + makerClause
            + scopeClause(scoped, "s")
            + " ORDER BY pb.payroll_month DESC, s.name";
    var query = db.sql(sql).param("status", status);
    if (maker != MakerFilter.ANY) {
      query = query.param("me", me);
    }
    if (scoped != null) {
      query = query.param("scoped", scoped);
    }
    return query
        .query(
            (rs, n) ->
                new Item(
                    kind,
                    rs.getObject("sponsor_id", UUID.class).toString(),
                    rs.getString("sponsor_name"),
                    rs.getObject("payroll_month", java.time.LocalDate.class).toString(),
                    rs.getLong("total_amount_minor"),
                    rs.getString("actor_name"),
                    null, null, 1, target, null, null))
        .list();
  }

  /**
   * Open exceptions, grouped by cycle: one item per month per ministry, with
   * the count. Proposed ones wait for the approver's decision; unproposed
   * ones still need a fix proposed.
   *
   * @param proposed true for exceptions with a proposal awaiting a decision,
   *     false for ones with no proposal yet
   * @param excludeProposer when non-null, proposals made by that officer are
   *     left out — the proposer cannot resolve their own proposal
   */
  private List<Item> exceptionGroups(UUID scoped, boolean proposed, UUID excludeProposer) {
    var sql =
        """
        SELECT s.id AS sponsor_id, s.name AS sponsor_name, cc.period,
               count(*)::int AS n,
               (SELECT u2.full_name
                  FROM reconciliation_exceptions e2
                  LEFT JOIN users u2 ON u2.id = e2.proposed_by
                 WHERE e2.cycle_id = cc.id AND e2.resolved_action IS NULL
                   AND e2.proposed_action IS NOT NULL
                 ORDER BY e2.proposed_at DESC NULLS LAST LIMIT 1) AS proposer
          FROM reconciliation_exceptions e
          JOIN collection_cycles cc ON cc.id = e.cycle_id
          JOIN sponsors s ON s.id = cc.sponsor_id
         WHERE e.resolved_action IS NULL
           AND e.proposed_action IS
        """
            + (proposed ? "NOT NULL\n" : "NULL\n")
            + (excludeProposer != null ? " AND (e.proposed_by IS NULL OR e.proposed_by <> :me)\n" : "")
            + scopeClause(scoped, "s")
            + " GROUP BY s.id, s.name, cc.id, cc.period ORDER BY cc.period DESC, s.name";
    var query = db.sql(sql);
    if (excludeProposer != null) {
      query = query.param("me", excludeProposer);
    }
    if (scoped != null) {
      query = query.param("scoped", scoped);
    }
    var kind = proposed ? "exception_decision" : "exception_propose";
    return query
        .query(
            (rs, n) ->
                new Item(
                    kind,
                    rs.getObject("sponsor_id", UUID.class).toString(),
                    rs.getString("sponsor_name"),
                    rs.getObject("period", java.time.LocalDate.class).toString(),
                    null,
                    rs.getString("proposer"),
                    null, null, rs.getInt("n"), "recon", null, null))
        .list();
  }

  /**
   * Months ready to be finished and closed: the return file arrived, the
   * batch reconciled, and no exception is still open. The close itself is
   * another worker's gate — this only names the months that satisfy it.
   */
  private List<Item> cyclesReadyToClose(UUID scoped) {
    var sql =
        """
        SELECT s.id AS sponsor_id, s.name AS sponsor_name, cc.period,
               cc.scheduled_count, cc.scheduled_minor
          FROM collection_cycles cc
          JOIN sponsors s ON s.id = cc.sponsor_id
         WHERE cc.state <> 'closed'
           AND EXISTS (
                 SELECT 1 FROM payroll_batches pb
                  WHERE pb.cycle_id = cc.id AND pb.batch_type = 'deduction'
                    AND pb.status = 'reconciled')
           AND NOT EXISTS (
                 SELECT 1 FROM reconciliation_exceptions e
                  WHERE e.cycle_id = cc.id AND e.resolved_action IS NULL)
        """
            + scopeClause(scoped, "s")
            + " ORDER BY cc.period DESC, s.name";
    var query = db.sql(sql);
    if (scoped != null) {
      query = query.param("scoped", scoped);
    }
    return query
        .query(
            (rs, n) ->
                new Item(
                    "cycle_close",
                    rs.getObject("sponsor_id", UUID.class).toString(),
                    rs.getString("sponsor_name"),
                    rs.getObject("period", java.time.LocalDate.class).toString(),
                    rs.getLong("scheduled_minor"),
                    null, null, null, rs.getInt("scheduled_count"), "recon", null, null))
        .list();
  }

  /** Joining attempts waiting in the manual-review queue, grouped by ministry. */
  private List<Item> reviewGroups(UUID scoped) {
    var sql =
        """
        SELECT sp.id AS sponsor_id, sp.name AS sponsor_name, count(*)::int AS n
          FROM source_profiles p
          JOIN sponsors sp ON sp.name = p.mda
         WHERE p.review_status = 'pending_review'
        """
            + scopeClause(scoped, "sp")
            + " GROUP BY sp.id, sp.name ORDER BY sp.name";
    var query = db.sql(sql);
    if (scoped != null) {
      query = query.param("scoped", scoped);
    }
    return query
        .query(
            (rs, n) ->
                new Item(
                    "review_case",
                    rs.getObject("sponsor_id", UUID.class).toString(),
                    rs.getString("sponsor_name"),
                    null, null, null, null, null, rs.getInt("n"), "reviews", null, null))
        .list();
  }

  /** Benefit cases waiting for a decision ('verifying') or for payment ('approved'). */
  private List<Item> benefitCases(String status, String kind, String target, boolean withAmount) {
    return db.sql(
            """
            SELECT b.case_ref, b.amount_minor, m.full_name, m.mda
              FROM benefit_cases b
              JOIN members m ON m.id = b.member_id
             WHERE b.status = CAST(:s AS benefit_case_status)
             ORDER BY b.created_at
            """)
        .param("s", status)
        .query(
            (rs, n) ->
                new Item(
                    kind,
                    null,
                    rs.getString("mda"),
                    null,
                    withAmount ? rs.getLong("amount_minor") : null,
                    null,
                    rs.getString("full_name"),
                    null, 1, target, rs.getString("case_ref"), null))
        .list();
  }

  /** Viewer-only: benefit cases waiting for a decision, as one scheme-wide count. */
  private List<Item> benefitDecisionCount() {
    var n =
        db.sql(
                """
                SELECT count(*)::int FROM benefit_cases
                 WHERE status = CAST('verifying' AS benefit_case_status)
                """)
            .query(Integer.class)
            .single();
    if (n == 0) {
      return List.of();
    }
    return List.of(
        new Item(
            "waiting_summary", null, null, null, null, null, null,
            "the benefit officer", n, null, null, "benefit cases waiting for a decision"));
  }

  /** A sponsor-scoped session sees only its own sponsor; back-office staff see all. */
  private String scopeClause(UUID scoped, String alias) {
    return scoped == null ? "" : " AND %s.id = :scoped\n".formatted(alias);
  }
}
