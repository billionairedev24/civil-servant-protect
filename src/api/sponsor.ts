/**
 * The sponsor view-model, derived from the API — never hard-coded.
 *
 * There is one sponsor type now: federal (§1 — federal first; state and
 * local return later as adapters, not as live rails). The sponsor a member
 * sits under is read from the member's source record, never from a query
 * string, and the console's sponsor comes from its dashboard.
 *
 * `Sponsor` keeps the shape the screens already render (org, short, tag,
 * rail, ledger, icon) so the derivation is the only thing that changes:
 * `org` and `short` come from the API's name/shortName, `rail` from the
 * rail code, `ledger` from the collection method, and the icon is a static
 * glyph. The member summary carries no tag, so its tag is the rail type
 * in capitals — FEDERAL today.
 */
import type { MemberSummary, SponsorDashboard } from './types'

export type SponsorId = 'federal'

export interface Sponsor {
  id: SponsorId
  /** Short label for chips and pickers. */
  name: string
  /** Mono badge, e.g. on the protection card. */
  tag: string
  /** The sponsoring organisation as a member would name it. */
  org: string
  /** How collection reads on the member's card. */
  short: string
  /** The actual rail reference — the IPPIS deduction code. */
  rail: string
  /** What the contributions ledger cites as the source of a cleared month. */
  ledger: string
  icon: string
}

const ICON = 'ph ph-bank'

export function sponsorFromDashboard(s: SponsorDashboard['sponsor']): Sponsor {
  return {
    id: s.id as SponsorId,
    name: s.name,
    tag: s.tag,
    org: s.name,
    short: s.shortName,
    rail: s.railCode,
    ledger: s.method === 'payroll' ? 'IPPIS' : s.method,
    icon: ICON,
  }
}

export function sponsorFromSummary(s: MemberSummary['sponsor']): Sponsor {
  return {
    id: s.id as SponsorId,
    name: s.name,
    tag: s.type.toUpperCase(),
    org: s.name,
    short: s.shortName,
    rail: s.rail,
    ledger: s.method === 'payroll' ? 'IPPIS' : s.method,
    icon: ICON,
  }
}
