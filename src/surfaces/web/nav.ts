import type { StrKey } from '../../i18n/strings'

export type WebScreen =
  | 'signin' | 'kin'
  | 'home' | 'benefits' | 'card' | 'family'
  | 'contrib' | 'benes'
  | 'claim' | 'track'
  | 'profile'

/** Nav-group heading, resolved through useT() where it renders. */
export type WebNavGroup =
  | 'mw_group_access' | 'mw_group_scheme' | 'mw_group_money' | 'mw_group_people'
  | 'mw_group_benefits' | 'mw_group_admin'

export interface WebNavItem {
  id: WebScreen
  /** String-table key, resolved through useT() where it renders — never raw English. */
  labelKey: StrKey
  group: WebNavGroup
  icon: string
}

export const WNAV: readonly WebNavItem[] = [
  { id: 'signin', labelKey: 'mw_nav_join', group: 'mw_group_access', icon: 'ph ph-sign-in' },
  { id: 'kin', labelKey: 'mw_nav_kin', group: 'mw_group_access', icon: 'ph ph-hand-heart' },
  { id: 'home', labelKey: 'mw_nav_dashboard', group: 'mw_group_scheme', icon: 'ph ph-squares-four' },
  { id: 'benefits', labelKey: 'mw_nav_benefits', group: 'mw_group_scheme', icon: 'ph ph-shield-check' },
  { id: 'card', labelKey: 'mw_nav_card', group: 'mw_group_scheme', icon: 'ph ph-identification-card' },
  { id: 'family', labelKey: 'fam_title', group: 'mw_group_scheme', icon: 'ph ph-house-line' },
  { id: 'contrib', labelKey: 'mw_nav_contrib', group: 'mw_group_money', icon: 'ph ph-receipt' },
  { id: 'benes', labelKey: 'mw_nav_benes', group: 'mw_group_people', icon: 'ph ph-users-three' },
  { id: 'claim', labelKey: 'make_claim', group: 'mw_group_benefits', icon: 'ph ph-first-aid-kit' },
  { id: 'track', labelKey: 'mw_nav_track', group: 'mw_group_benefits', icon: 'ph ph-git-commit' },
  { id: 'profile', labelKey: 'mw_nav_profile', group: 'mw_group_admin', icon: 'ph ph-user-gear' },
]

/** Screens that render inside the signed-in app shell. The rest are public
    pages with their own split-panel chrome and no session. */
export const APP_SCREENS: readonly WebScreen[] = [
  'home', 'benefits', 'card', 'family', 'contrib', 'benes', 'claim', 'track', 'profile',
]

export const APP_GROUPS: readonly WebNavGroup[] = [
  'mw_group_scheme', 'mw_group_money', 'mw_group_people', 'mw_group_benefits', 'mw_group_admin',
]

/** The route each screen owns. */
export const URLS: Record<WebScreen, string> = {
  signin: '/sign-in',
  kin: '/next-of-kin',
  home: '/dashboard',
  benefits: '/cover',
  card: '/card',
  family: '/family',
  contrib: '/contributions',
  benes: '/beneficiaries',
  claim: '/benefit-cases/new',
  track: '/benefit-cases/BEN-2026-0091',
  profile: '/settings',
}

/**
 * Pages reachable without a session — which is joining, and nothing else.
 *
 * A member joins here: identify by NIN or service number, confirm the record,
 * verify the code, consent, enrol — and the same identify → resolve → verify
 * opens a fresh short-lived session for a member who is already enrolled.
 * There is no sign-in, because a member never has an account.
 *
 * The next-of-kin door is public for a different reason: the person using it
 * never had an account and the member who could have given them one has died.
 */

/**
 * What a next of kin may reach once they are in.
 *
 * Reporting the death and following it, and nothing else. This is a second
 * fence rather than the fence — the row-level scope is what actually stops
 * them reading the ledger or the other beneficiaries' shares, and it would
 * stop them if this list were wrong. This exists so the app does not offer a
 * screen whose every request would come back empty.
 */
export const KIN_SCREENS: readonly WebScreen[] = ['claim', 'track']
export const PUBLIC_WEB_SCREENS: readonly WebScreen[] = ['signin', 'kin']

/**
 * Which screen a URL resolves to. Exact first, then the two paths that carry a
 * record id — a case reference is part of the address, so `/benefit-cases/<anything>`
 * has to land on the tracker rather than 404 onto the dashboard.
 */
export function webScreenForPath(pathname: string): WebScreen {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const exact = (Object.keys(URLS) as WebScreen[]).find((id) => URLS[id] === path)
  if (exact) return exact
  if (path.startsWith('/benefit-cases/')) return 'track'
  return 'home'
}

