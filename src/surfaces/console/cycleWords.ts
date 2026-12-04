import { titleCase } from '../../api/live'
import type { Strings } from '../../i18n/strings'

/**
 * The cycle's state, in plain words — one shared map, used by the Schedule,
 * Reconciliation and SchemeDashboard screens (it used to be copied in all
 * three) and by the Dashboard's badge variant below.
 *
 * Unknown states fall back to the wire value, title-cased, exactly as the
 * old copies did — a state the client does not know yet still reads as
 * something rather than nothing.
 */
export function cycleStateWords(state: string | null | undefined, t: Strings): string {
  switch (state) {
    case 'draft':
      return t.con_cycle_batch_built
    case 'sent':
      return t.con_cycle_sent_waiting
    case 'awaiting_return':
      return t.con_cycle_awaiting
    case 'reconciling':
      return t.con_cycle_returned
    case 'closed':
      return t.con_status_closed
    default:
      return state ? titleCase(state) : t.con_cycle_none
  }
}

/**
 * The Dashboard badge's variant: shorter words for the same states, plus
 * the draft/reconciling states the cycle map never shows.
 */
export function dashboardCycleState(state: string | null | undefined, t: Strings): string {
  switch (state) {
    case 'draft':
      return t.con_status_draft
    case 'sent':
      return t.con_cycle_sent
    case 'awaiting_return':
      return t.con_cycle_awaiting
    case 'reconciling':
      return t.con_cycle_reconciling
    case 'closed':
      return t.con_status_closed
    default:
      return state ? titleCase(state) : t.con_cycle_none
  }
}

/**
 * An exception's kind, as officers read it — the closed set of kind codes,
 * mapped to translated labels. Unknown codes fall back to the code with
 * underscores as spaces, exactly as the old tables did.
 */
export function exceptionKindLabel(kind: string | null | undefined, t: Strings): string {
  switch (kind) {
    case 'unmatched':
      return t.con_kind_unmatched
    case 'no_deduction':
      return t.con_kind_no_deduction
    case 'wrong_amount':
      return t.con_kind_wrong_amount
    case 'left_service':
      return t.con_kind_left_service
    case 'no_funds':
      return t.con_kind_no_funds
    case 'mandate_revoked':
      return t.con_kind_mandate_revoked
    default:
      return kind ? kind.replace(/_/g, ' ') : t.con_kind_unknown
  }
}
/** A payroll batch's own status, as officers read it — the closed set of
    batch states, mapped to translated labels. Line statuses and the server's
    reason strings are not mapped: they come from the server verbatim. */
export function batchStatusLabel(status: string | null | undefined, t: Strings): string {
  switch (status) {
    case 'draft':
      return t.con_status_draft
    case 'authorised':
      return t.con_status_authorised
    case 'submitted':
      return t.con_status_submitted
    case 'remitted':
      return t.con_status_remitted
    case 'reconciled':
      return t.con_status_reconciled
    default:
      return status ? titleCase(status) : t.con_cycle_none
  }
}
