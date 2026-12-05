import type { Attention, AttentionItem } from '../../api/types'
import { monthName, naira } from '../../api/live'
import { fill, type Strings } from '../../i18n'

/**
 * The counts and copy for the attention system (workflow proposal, changes
 * 1–2, D15, D16, D20).
 *
 * One place, so the home-screen card and the navigation badges cannot drift
 * apart: both read the same attention read, and both count the same items.
 * Every count here is scheme-wide — never the working MDA — because the
 * point of the card is that pending work in another ministry is still yours.
 *
 * Copy comes from the string table (`t`), passed in by the caller: the
 * counts need ICU-style one/many forms, so plurals are separate keys
 * (con_att_*_one / *_many) rather than a hand-rolled English plural.
 */

/** Batches waiting for this officer, for the "Monthly schedule" badge. */
export function scheduleBadgeCount(
  attention: Attention | undefined,
  can: (permission: string) => boolean,
): number {
  if (!attention) return 0
  // The approver's badge counts drafts awaiting authorisation; the
  // preparer's counts her own drafts waiting for an approver and her
  // authorised batches waiting to be sent. An approver also holds the build
  // permission, but a batch waiting for authorisation is the decision that
  // is his — a batch he built waits for somebody else.
  const kinds = can('BATCH_AUTHORISE')
    ? ['batch_authorisation']
    : can('BATCH_BUILD')
      ? ['batch_waiting_approver', 'batch_waiting_send']
      : []
  return attention.items
    .filter((item) => kinds.includes(item.kind))
    .reduce((total, item) => total + Math.max(1, item.count), 0)
}

/** Joining attempts waiting in the review queue, for the "Review queue" badge (D15). */
export function reviewsBadgeCount(attention: Attention | undefined): number {
  if (!attention) return 0
  return attention.items
    .filter((item) => item.kind === 'review_case')
    .reduce((total, item) => total + Math.max(1, item.count), 0)
}

/**
 * Benefit cases waiting on the "Decide benefit cases" badge: cases waiting
 * for a decision for the assessor, cases approved and waiting to be paid
 * for operations (D16). One badge, two halves of the same queue — the
 * permission decides which half the officer sees.
 */
export function assessingBadgeCount(
  attention: Attention | undefined,
  can: (permission: string) => boolean,
): number {
  if (!attention) return 0
  const kind = can('BENEFIT_CASE_DECIDE')
    ? 'benefit_decision'
    : can('BENEFIT_CASE_PAY')
      ? 'benefit_payment'
      : null
  if (!kind) return 0
  return attention.items
    .filter((item) => item.kind === kind)
    .reduce((total, item) => total + Math.max(1, item.count), 0)
}

export interface AttentionCardItem {
  title: string
  sub: string
  /** The button's label, or null for a read-only item — no button at all. */
  action: string | null
}

/**
 * One attention item, in plain words: what is waiting, for which ministry
 * and month, for how much, and who built or proposed it. A batch or a case
 * is one item; exceptions and review cases arrive grouped, with the count.
 */
export function attentionCardItem(item: AttentionItem, t: Strings): AttentionCardItem {
  const month = item.payrollMonth ? monthName(item.payrollMonth) : null
  const where = [month, item.sponsorName].filter(Boolean).join(' · ')
  const amount = item.amountMinor != null ? naira(item.amountMinor) : null
  switch (item.kind) {
    case 'batch_authorisation':
      return {
        title: fill(t.con_att_batch_auth, {count: String(item.count), noun: item.count === 1 ? t.con_att_noun_batch_one : t.con_att_noun_batch_many}),
        sub: [where, amount, item.actorName ? fill(t.con_att_built_by, {name: item.actorName}) : null]
          .filter(Boolean).join(' · '),
        action: t.con_att_review_auth,
      }
    case 'batch_waiting_approver':
      return {
        title: t.con_att_draft_approver,
        sub: [where, amount, t.con_att_built_by_you].filter(Boolean).join(' · '),
        action: t.con_att_open_batch,
      }
    case 'batch_waiting_send':
      return {
        title: t.con_att_auth_send,
        sub: [where, amount, item.actorName ? fill(t.con_att_authorised_by, {name: item.actorName}) : null]
          .filter(Boolean).join(' · '),
        action: t.con_att_open_batch,
      }
    case 'batch_waiting_return':
      return {
        title: t.con_att_sent_return,
        sub: [where, amount].filter(Boolean).join(' · '),
        action: t.con_att_open_remit,
      }
    case 'exception_decision':
      return {
        title: fill(t.con_att_exc_decide, {count: String(item.count), noun: item.count === 1 ? t.con_att_noun_exception_one : t.con_att_noun_exception_many}),
        sub: [where, item.actorName ? fill(t.con_att_proposed_by, {name: item.actorName}) : null]
          .filter(Boolean).join(' · '),
        action: t.con_att_open_recon,
      }
    case 'exception_propose':
      return {
        title: item.count === 1 ? fill(t.con_att_exc_propose_one, {count: String(item.count)}) : fill(t.con_att_exc_propose_many, {count: String(item.count)}),
        sub: where,
        action: t.con_att_open_recon,
      }
    case 'cycle_close':
      return {
        title: fill(t.con_att_cycle_close, {month: month ?? t.con_att_this_month}),
        sub: [item.sponsorName, item.count === 1 ? fill(t.con_att_members_sched_one, {count: String(item.count)}) : fill(t.con_att_members_sched_many, {count: String(item.count)}), amount]
          .filter(Boolean).join(' · '),
        action: t.con_att_open_recon,
      }
    case 'review_case':
      return {
        title: fill(t.con_att_review, {count: String(item.count), noun: item.count === 1 ? t.con_att_noun_attempt_one : t.con_att_noun_attempt_many}),
        sub: item.sponsorName ?? '',
        action: t.con_att_open_reviews,
      }
    case 'benefit_decision':
      return {
        title: fill(t.con_att_benefit_decide, {ref: item.ref ?? ''}),
        sub: [item.memberName, item.sponsorName].filter(Boolean).join(' · '),
        action: t.con_att_open_case,
      }
    case 'benefit_payment':
      return {
        title: fill(t.con_att_benefit_pay, {ref: item.ref ?? ''}),
        sub: [amount, item.memberName, item.sponsorName].filter(Boolean).join(' · '),
        action: t.con_att_open_case,
      }
    case 'waiting_summary':
      return {
        title: item.label ?? t.con_att_something,
        sub: [
          where,
          amount,
          item.actorName ? fill(t.con_att_built_by, {name: item.actorName}) : null,
          item.waitingOn ? fill(t.con_att_waiting_on, {name: item.waitingOn}) : null,
        ]
          .filter(Boolean)
          .join(' · '),
        action: null,
      }
  }
}
