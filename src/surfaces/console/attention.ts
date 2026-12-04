import type { Attention, AttentionItem } from '../../api/types'
import { monthName, naira } from '../../api/live'

/**
 * The counts and copy for the attention system (workflow proposal, changes
 * 1–2, D15, D16, D20).
 *
 * One place, so the home-screen card and the navigation badges cannot drift
 * apart: both read the same attention read, and both count the same items.
 * Every count here is scheme-wide — never the working MDA — because the
 * point of the card is that pending work in another ministry is still yours.
 */

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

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
export function attentionCardItem(item: AttentionItem): AttentionCardItem {
  const month = item.payrollMonth ? monthName(item.payrollMonth) : null
  const where = [month, item.sponsorName].filter(Boolean).join(' · ')
  const amount = item.amountMinor != null ? naira(item.amountMinor) : null
  switch (item.kind) {
    case 'batch_authorisation':
      return {
        title: `${item.count} ${plural(item.count, 'batch', 'batches')} waiting for authorisation`,
        sub: [where, amount, item.actorName ? `built by ${item.actorName}` : null]
          .filter(Boolean).join(' · '),
        action: 'Review and authorise',
      }
    case 'batch_waiting_approver':
      return {
        title: 'Draft batch waiting for an approver',
        sub: [where, amount, 'built by you'].filter(Boolean).join(' · '),
        action: 'Open the batch panel',
      }
    case 'batch_waiting_send':
      return {
        title: 'Authorised batch waiting to be sent',
        sub: [where, amount, item.actorName ? `authorised by ${item.actorName}` : null]
          .filter(Boolean).join(' · '),
        action: 'Open the batch panel',
      }
    case 'batch_waiting_return':
      return {
        title: 'Sent to IPPIS — waiting for the return file',
        sub: [where, amount].filter(Boolean).join(' · '),
        action: 'Open Remittances',
      }
    case 'exception_decision':
      return {
        title: `${item.count} ${plural(item.count, 'exception', 'exceptions')} waiting for your decision`,
        sub: [where, item.actorName ? `proposed by ${item.actorName}` : null]
          .filter(Boolean).join(' · '),
        action: 'Open reconciliation',
      }
    case 'exception_propose':
      return {
        title: `${item.count} ${plural(item.count, 'exception', 'exceptions')} still need a fix proposed`,
        sub: where,
        action: 'Open reconciliation',
      }
    case 'cycle_close':
      return {
        title: `${month ?? 'This month'} is ready to finish and close`,
        sub: [item.sponsorName, `${item.count} members scheduled`, amount]
          .filter(Boolean).join(' · '),
        action: 'Open reconciliation',
      }
    case 'review_case':
      return {
        title: `${item.count} joining ${plural(item.count, 'attempt', 'attempts')} waiting for your decision`,
        sub: item.sponsorName ?? '',
        action: 'Open the review queue',
      }
    case 'benefit_decision':
      return {
        title: `Benefit case ${item.ref ?? ''} waiting for a decision`,
        sub: [item.memberName, item.sponsorName].filter(Boolean).join(' · '),
        action: 'Open the case',
      }
    case 'benefit_payment':
      return {
        title: `Benefit case ${item.ref ?? ''} approved — waiting to be paid`,
        sub: [amount, item.memberName, item.sponsorName].filter(Boolean).join(' · '),
        action: 'Open the case',
      }
    case 'waiting_summary':
      return {
        title: item.label ?? 'Something is waiting',
        sub: [
          where,
          amount,
          item.actorName ? `built by ${item.actorName}` : null,
          item.waitingOn ? `Waiting on ${item.waitingOn}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        action: null,
      }
  }
}
