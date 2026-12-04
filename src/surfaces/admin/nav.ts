import type { Strings } from '../../i18n'
import type { ConsoleScreen } from '../console/nav'

/**
 * A key into the string table — admin nav items carry keys, not display
 * text, so the admin console renders in the active locale (i18n round,
 * Dec 2026). The component resolves the key through useT(). Every adm_
 * key is a plain string, so resolving one always yields a string.
 */
export type AdminLabelKey = Extract<keyof Strings, `adm_${string}`>

/** The three nav groups, as ids — the headings are adm_group_* keys. */
export type AdminGroupId = 'oversight' | 'benefit' | 'scheme'

/** The string-table key for each nav group heading. */
export const ADMIN_GROUP_KEYS: Record<AdminGroupId, AdminLabelKey> = {
  oversight: 'adm_group_oversight',
  benefit: 'adm_group_benefit_cases',
  scheme: 'adm_group_scheme',
}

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
  labelKey: AdminLabelKey
  group: AdminGroupId
  icon: string
  /** Which live count, if any, rides on this item. */
  badge?: 'recon' | 'claims' | 'assessing'
  /** A permission the session must hold for this item to appear at all. */
  needs?: string
  /**
   * A role the session must hold for this item to appear — for a screen one
   * role alone may open. The stuck-calls list is Ops-only: Ibrahim also
   * holds ROLES_MANAGE, so the permission alone would offer it to him.
   */
  role?: string
}

export const ADMIN_NAV: readonly AdminNavItem[] = [
  { id: 'dash', labelKey: 'adm_nav_dashboard', group: 'oversight', icon: 'ph ph-squares-four', needs: 'SPONSOR_READ' },
  { id: 'upload', labelKey: 'adm_nav_schedule', group: 'oversight', icon: 'ph ph-upload-simple', needs: 'SPONSOR_READ' },
  { id: 'recon', labelKey: 'adm_nav_recon', group: 'oversight', icon: 'ph ph-git-diff', badge: 'recon', needs: 'SPONSOR_READ' },
  { id: 'remit', labelKey: 'adm_nav_remit', group: 'oversight', icon: 'ph ph-receipt', needs: 'SPONSOR_READ' },
  { id: 'stuck', labelKey: 'adm_nav_stuck', group: 'oversight', icon: 'ph ph-plug', needs: 'ROLES_MANAGE', role: 'csp_admin' },
  /*
   * Deciding benefit cases is the scheme admin's queue, not an HR officer's:
   * every MDA's cases, the evidence itself, and the decision. The nav only
   * offers it to an account that holds BENEFIT_CASE_READ_ANY.
   */
  { id: 'assessing', labelKey: 'adm_nav_assessing', group: 'benefit', icon: 'ph ph-gavel', badge: 'assessing', needs: 'BENEFIT_CASE_READ_ANY' },
  { id: 'settings', labelKey: 'adm_nav_settings', group: 'scheme', icon: 'ph ph-sliders-horizontal', needs: 'ROLES_MANAGE' },
  { id: 'reports', labelKey: 'adm_nav_reports', group: 'scheme', icon: 'ph ph-chart-bar', needs: 'SPONSOR_READ' },
]

/**
 * The permission a screen needs before it may open at all under /admin — the
 * route guard's half of the same rule the nav filter applies. The oversight
 * screens need SPONSOR_READ, which the assessor does not hold: offered them,
 * every one starts from the sponsor dashboard and 403s. Settings needs
 * ROLES_MANAGE for the same reason — the assessor's calls to the console-user
 * list and the audit trail are both refused. See CONSOLE_SCREEN_NEEDS for the
 * /console half of this map.
 */
export const ADMIN_SCREEN_NEEDS: Record<ConsoleScreen, string | null> = {
  dash: 'SPONSOR_READ',
  upload: 'SPONSOR_READ',
  recon: 'SPONSOR_READ',
  exception: 'SPONSOR_READ',
  remit: 'SPONSOR_READ',
  roster: 'SPONSOR_READ',
  members: 'MEMBERS_MANAGE',
  reviews: 'MEMBERS_MANAGE',
  claims: 'SPONSOR_READ',
  assessing: 'BENEFIT_CASE_READ_ANY',
  settings: 'ROLES_MANAGE',
  reports: 'SPONSOR_READ',
  stuck: 'ROLES_MANAGE',
}

export const ADMIN_GROUPS: readonly AdminGroupId[] = ['oversight', 'benefit', 'scheme']

/** A scheme admin is usually at a desk, but the same screens reflow to a phone frame. */
export const ADMIN_TABS: readonly { labelKey: AdminLabelKey; to: ConsoleScreen; icon: string; needs?: string }[] = [
  { labelKey: 'adm_tab_home', to: 'dash', icon: 'squares-four', needs: 'SPONSOR_READ' },
  { labelKey: 'adm_tab_collect', to: 'recon', icon: 'git-diff', needs: 'SPONSOR_READ' },
  { labelKey: 'adm_tab_cases', to: 'assessing', icon: 'gavel', needs: 'BENEFIT_CASE_READ_ANY' },
  { labelKey: 'adm_tab_more', to: 'settings', icon: 'dots-three-circle', needs: 'ROLES_MANAGE' },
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
  reviews: '/admin/reviews',
  claims: '/admin/claims',
  assessing: '/admin/assessing',
  settings: '/admin/settings',
  reports: '/admin/reports',
  stuck: '/admin/operations/stuck-calls',
}

/** Longest match wins, so /admin/members/add does not resolve to the roster. */
export function adminScreenForPath(pathname: string): ConsoleScreen {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const ids = (Object.keys(ADMIN_URLS) as ConsoleScreen[])
    .sort((a, b) => ADMIN_URLS[b].length - ADMIN_URLS[a].length)
  const hit = ids.find((id) => path === ADMIN_URLS[id] || path.startsWith(`${ADMIN_URLS[id]}/`))
  return hit ?? 'dash'
}
