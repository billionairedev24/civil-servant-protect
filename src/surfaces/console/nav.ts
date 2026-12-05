import type { Strings } from '../../i18n/strings'

export type ConsoleScreen =
  | 'dash' | 'upload' | 'recon' | 'exception' | 'remit'
  | 'roster' | 'members' | 'reviews' | 'claims' | 'assessing'
  | 'settings' | 'reports' | 'stuck'

export interface ConsoleNavItem {
  id: ConsoleScreen
  /**
   * The strings-table key for the label — resolved with useT() at the render
   * site (see navLabel), never rendered raw. Keeps one source of truth for
   * the label in every locale.
   */
  label: string
  group: 'COLLECT' | 'PEOPLE' | 'ADMIN'
  icon: string
  /** Which live count, if any, rides on this item. */
  badge?: 'recon' | 'claims' | 'schedule' | 'reviews'
  /** A permission the session must hold for this item to appear at all. */
  needs?: string
}

/** Resolve a nav item's label key against the active locale's strings. */
export function navLabel(t: Strings, item: { label: string }): string {
  const v = t[item.label as keyof Strings]
  return typeof v === 'string' ? v : item.label
}

/**
 * The HR console (§8.7): one MDA's own work — the deduction cycle, the
 * roster, assisted joining, and the benefit cases on its own members.
 *
 * The scheme admin console (§8.8) lives under /admin with its own nav:
 * deciding benefit cases across MDAs, tiers and scheme rules, roles and the
 * audit trail. Those screens are not offered here, and their URLs do not
 * resolve under /console.
 */
export const CONSOLE_NAV: readonly ConsoleNavItem[] = [
  { id: 'dash', label: 'con_nav_dashboard', group: 'COLLECT', icon: 'ph ph-squares-four', needs: 'SPONSOR_READ' },
  { id: 'upload', label: 'con_nav_schedule', group: 'COLLECT', icon: 'ph ph-upload-simple', badge: 'schedule', needs: 'SPONSOR_READ' },
  { id: 'recon', label: 'con_nav_recon', group: 'COLLECT', icon: 'ph ph-git-diff', badge: 'recon', needs: 'SPONSOR_READ' },
  { id: 'remit', label: 'con_nav_remit', group: 'COLLECT', icon: 'ph ph-receipt', needs: 'SPONSOR_READ' },
  { id: 'roster', label: 'con_nav_members', group: 'PEOPLE', icon: 'ph ph-users-three', needs: 'SPONSOR_READ' },
  { id: 'members', label: 'con_nav_add_remove', group: 'PEOPLE', icon: 'ph ph-user-plus', needs: 'MEMBERS_MANAGE' },
  { id: 'reviews', label: 'con_nav_reviews', group: 'PEOPLE', icon: 'ph ph-user-check', badge: 'reviews', needs: 'MEMBERS_MANAGE' },
  { id: 'claims', label: 'con_nav_claims', group: 'PEOPLE', icon: 'ph ph-first-aid-kit', badge: 'claims', needs: 'SPONSOR_READ' },
  { id: 'reports', label: 'con_nav_reports', group: 'ADMIN', icon: 'ph ph-chart-bar', needs: 'SPONSOR_READ' },
  { id: 'settings', label: 'con_nav_settings', group: 'ADMIN', icon: 'ph ph-sliders-horizontal', needs: 'SPONSOR_READ' },
]

/**
 * The permission a screen needs before it may open at all — the route guard's
 * half of the same rule the nav filter applies. A screen with no `needs` here
 * (null) needs only the console's own scope: a sponsor-side session for
 * /console, any console session for /admin. The map is keyed by screen rather
 * than by nav item so screens reached by a link rather than the nav — the
 * exception detail, the members screen — are guarded the same way.
 */
export const CONSOLE_SCREEN_NEEDS: Record<ConsoleScreen, string | null> = {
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
  settings: 'SPONSOR_READ',
  reports: 'SPONSOR_READ',
  stuck: 'ROLES_MANAGE',
}

/**
 * The first nav item the session may use, for landing a role on its own home
 * screen rather than on a screen that refuses it: the assessor lands on the
 * benefit-case queue, not on a dashboard that 403s.
 */
export function firstAvailableScreen(
  items: readonly { id: ConsoleScreen; needs?: string | null }[],
  can: (permission: string) => boolean,
): ConsoleScreen | null {
  const hit = items.find((n) => !n.needs || can(n.needs))
  return hit?.id ?? null
}

export const CONSOLE_GROUPS = ['COLLECT', 'PEOPLE', 'ADMIN'] as const

/** Strings-table key for each nav group heading. */
export const CONSOLE_GROUP_KEYS: Record<(typeof CONSOLE_GROUPS)[number], keyof Strings> = {
  COLLECT: 'con_nav_group_collect',
  PEOPLE: 'con_nav_group_people',
  ADMIN: 'con_nav_group_admin',
}

/** An HR officer in a state secretariat is often on a handset, so the same
    screens reflow into a phone frame rather than getting a cut-down app. */
export const CONSOLE_TABS: readonly { label: string; to: ConsoleScreen; icon: string; needs?: string }[] = [
  { label: 'con_nav_tab_home', to: 'dash', icon: 'squares-four', needs: 'SPONSOR_READ' },
  { label: 'con_nav_tab_collect', to: 'recon', icon: 'git-diff', needs: 'SPONSOR_READ' },
  { label: 'con_nav_members', to: 'roster', icon: 'users-three', needs: 'SPONSOR_READ' },
  { label: 'con_nav_tab_more', to: 'reports', icon: 'dots-three-circle', needs: 'SPONSOR_READ' },
]

/** The route each console screen owns. The console lives under /console so it
    can be deployed beside the member app on one origin. */
export const CONSOLE_URLS: Record<ConsoleScreen, string> = {
  dash: '/console',
  upload: '/console/schedule',
  recon: '/console/reconciliation',
  exception: '/console/reconciliation/exceptions/CSP-114-88214',
  remit: '/console/remittances',
  roster: '/console/members',
  members: '/console/members/add',
  reviews: '/console/reviews',
  claims: '/console/claims',
  assessing: '/admin/assessing',
  settings: '/admin/settings',
  reports: '/console/reports',
  stuck: '/console/operations/stuck-calls',
}

/** Longest match wins, so /console/members/add does not resolve to the roster. */
export function consoleScreenForPath(pathname: string): ConsoleScreen {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const ids = (Object.keys(CONSOLE_URLS) as ConsoleScreen[])
    .sort((a, b) => CONSOLE_URLS[b].length - CONSOLE_URLS[a].length)
  const hit = ids.find((id) => path === CONSOLE_URLS[id] || path.startsWith(`${CONSOLE_URLS[id]}/`))
  return hit ?? 'dash'
}

