import type { ConsoleScreen } from '../console/nav'

/**
 * The scheme admin console (§8.8): running the scheme across all MDAs —
 * tiers and scheme rules, batch and exception oversight, deciding benefit
 * cases, roles and the audit trail.
 *
 * The screens themselves are the console's screens, reused: with one federal
 * MDA in the demo the scheme-wide view and the MDA view read the same data,
 * and the difference is the scope the session holds (scheme admin, all MDAs)
 * rather than a second set of pages. What differs here is the nav — an admin
 * does not do assisted joining or chase their own MDA's return file — and the
 * URLs, which live under /admin so the two consoles can be deployed and
 * permissioned separately.
 */
export interface AdminNavItem {
  id: ConsoleScreen
  label: string
  group: 'OVERSIGHT' | 'BENEFIT CASES' | 'SCHEME'
  icon: string
  /** Which live count, if any, rides on this item. */
  badge?: 'recon' | 'claims'
  /** A permission the session must hold for this item to appear at all. */
  needs?: string
}

export const ADMIN_NAV: readonly AdminNavItem[] = [
  { id: 'dash', label: 'Dashboard', group: 'OVERSIGHT', icon: 'ph ph-squares-four' },
  { id: 'upload', label: 'Schedule oversight', group: 'OVERSIGHT', icon: 'ph ph-upload-simple' },
  { id: 'recon', label: 'Reconciliation oversight', group: 'OVERSIGHT', icon: 'ph ph-git-diff', badge: 'recon' },
  { id: 'remit', label: 'Remittances', group: 'OVERSIGHT', icon: 'ph ph-receipt' },
  /*
   * Deciding benefit cases is the scheme admin's queue, not an HR officer's:
   * every MDA's cases, the evidence itself, and the decision. The nav only
   * offers it to an account that holds BENEFIT_CASE_READ_ANY.
   */
  { id: 'assessing', label: 'Decide benefit cases', group: 'BENEFIT CASES', icon: 'ph ph-gavel', needs: 'BENEFIT_CASE_READ_ANY' },
  { id: 'settings', label: 'Tiers, rules and roles', group: 'SCHEME', icon: 'ph ph-sliders-horizontal' },
  { id: 'reports', label: 'Reports', group: 'SCHEME', icon: 'ph ph-chart-bar' },
]

export const ADMIN_GROUPS = ['OVERSIGHT', 'BENEFIT CASES', 'SCHEME'] as const

/** A scheme admin is usually at a desk, but the same screens reflow to a phone frame. */
export const ADMIN_TABS: readonly { label: string; to: ConsoleScreen; icon: string }[] = [
  { label: 'Home', to: 'dash', icon: 'squares-four' },
  { label: 'Collect', to: 'recon', icon: 'git-diff' },
  { label: 'Cases', to: 'assessing', icon: 'gavel' },
  { label: 'More', to: 'settings', icon: 'dots-three-circle' },
]

/** The route each screen owns under /admin. Screens the nav does not list are
    still reachable by the screens that link to them (an exception from the
    reconciliation queue, a member from the dashboard). */
export const ADMIN_URLS: Record<ConsoleScreen, string> = {
  dash: '/admin',
  upload: '/admin/schedule',
  recon: '/admin/reconciliation',
  exception: '/admin/reconciliation/exceptions/CSP-114-88214',
  remit: '/admin/remittances',
  roster: '/admin/members',
  members: '/admin/members/add',
  claims: '/admin/claims',
  assessing: '/admin/assessing',
  settings: '/admin/settings',
  reports: '/admin/reports',
}

/** Longest match wins, so /admin/members/add does not resolve to the roster. */
export function adminScreenForPath(pathname: string): ConsoleScreen {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const ids = (Object.keys(ADMIN_URLS) as ConsoleScreen[])
    .sort((a, b) => ADMIN_URLS[b].length - ADMIN_URLS[a].length)
  const hit = ids.find((id) => path === ADMIN_URLS[id] || path.startsWith(`${ADMIN_URLS[id]}/`))
  return hit ?? 'dash'
}
