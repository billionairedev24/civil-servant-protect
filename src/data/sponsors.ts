/**
 * The sponsor model. There is one sponsor type now: federal (§1 — federal
 * first; state and local return later as adapters, not as live rails).
 *
 *   Sponsor (federal MDA) → payroll collection → Member
 *
 * Identity, CSP-ID, membership and benefit cases are the same for every
 * member. The sponsor a member sits under is read from the member's source
 * record, never from a query string.
 */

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

export const SPONSORS: readonly Sponsor[] = [
  {
    id: 'federal',
    name: 'Federal',
    tag: 'FEDERAL',
    org: 'Fed. Min. of Education',
    short: 'IPPIS · Fed. Min. of Education',
    rail: 'IPPIS deduction code CSP-114 · OAGF approved',
    ledger: 'IPPIS',
    icon: 'ph ph-bank',
  },
]

export function sponsorById(id: SponsorId): Sponsor {
  return SPONSORS.find((s) => s.id === id) ?? SPONSORS[0]
}
