package ng.csp.api.attention.api;

import java.util.List;
import ng.csp.api.identity.SessionUser;

/**
 * Scheme-wide pending work for one officer — the data behind the console's
 * "Needs your decision" card and the navigation badges (workflow proposal,
 * changes 1–2, decisions D15, D16, D20).
 *
 * <p>One read, per role: the service decides what the caller may see from the
 * permissions their role holds, so a screen never loads — or is never shown —
 * work belonging to another role. A viewer holds no action permission and gets
 * read-only summaries instead of items: what is waiting, and on whom.
 *
 * <p>Everything is scheme-wide: a back-office officer works across all MDAs,
 * so nothing here is scoped to the working MDA. A sponsor-scoped session still
 * sees only its own sponsor — the queries carry that filter explicitly,
 * because {@code payroll_batches} has no row-level policy to do it for them.
 */
public interface AttentionService {

  Attention attention(SessionUser session);

  record Attention(boolean readOnly, List<Item> items) {}

  record Item(
      /** What is waiting. One of the kinds the console renders. */
      String kind,
      /** The sponsor the item belongs to, null for scheme-wide items. */
      String sponsorId,
      String sponsorName,
      /** First day of the payroll month, yyyy-MM-dd, null when not a monthly item. */
      String payrollMonth,
      /** Amount in kobo, null when the item carries no amount (or must not show one). */
      Long amountMinor,
      /** Who built the batch or proposed the fix, null when nobody did. */
      String actorName,
      /** The member the item is about — a benefit case — null otherwise. */
      String memberName,
      /** Plain words for a read-only item: who the work is waiting on. */
      String waitingOn,
      /** How many things this item stands for: 1 for a batch or a case, more for a group. */
      int count,
      /** The console screen the item opens, null for a read-only item. */
      String target,
      /** The benefit-case reference, for items that open one case. */
      String ref,
      /** The plain-words subject, for read-only items whose kind alone does not say what waits. */
      String label) {}
}
