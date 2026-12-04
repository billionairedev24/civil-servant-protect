import type { Strings } from '../../i18n'

export type PhoneScreen =
  | 'splash' | 'auth' | 'resolve' | 'otp' | 'consent' | 'enrolled'
  | 'home' | 'pay' | 'contrib' | 'id' | 'benefits' | 'benes' | 'family' | 'more'
  | 'beneconf'
  | 'claim' | 'track'

/** Keys of the string table whose value is a single string (not a list). */
export type StringKey = {
  [K in keyof Strings]: Strings[K] extends string ? K : never
}[keyof Strings]

export interface PhoneNavItem {
  id: PhoneScreen
  /** Key into the string table, resolved with useT() where it renders. */
  label: StringKey
  /** Group key into the string table. */
  group: 'ph_nav_group_auth' | 'ph_nav_group_app' | 'ph_nav_group_benefit'
}

/**
 * Left-rail index. Order and grouping are the design's. Labels and groups are
 * keys into the string table, not English text — resolve them with
 * `phoneNavText(t, item)` where they render.
 */
export const NAV: readonly PhoneNavItem[] = [
  { id: 'splash', label: 'ph_nav_splash', group: 'ph_nav_group_auth' },
  { id: 'auth', label: 'ph_join_find_title', group: 'ph_nav_group_auth' },
  { id: 'resolve', label: 'ph_nav_resolve', group: 'ph_nav_group_auth' },
  { id: 'otp', label: 'ph_nav_otp', group: 'ph_nav_group_auth' },
  { id: 'consent', label: 'ph_nav_consent', group: 'ph_nav_group_auth' },
  { id: 'enrolled', label: 'ph_nav_enrolled', group: 'ph_nav_group_auth' },
  { id: 'home', label: 'ph_nav_home', group: 'ph_nav_group_app' },
  { id: 'pay', label: 'pay_title', group: 'ph_nav_group_app' },
  { id: 'contrib', label: 'ph_nav_contrib', group: 'ph_nav_group_app' },
  { id: 'id', label: 'ph_nav_id', group: 'ph_nav_group_app' },
  { id: 'benefits', label: 'ph_nav_benefits', group: 'ph_nav_group_app' },
  { id: 'benes', label: 'benes_title', group: 'ph_nav_group_app' },
  { id: 'claim', label: 'make_claim', group: 'ph_nav_group_benefit' },
  { id: 'track', label: 'ph_nav_track', group: 'ph_nav_group_benefit' },
  { id: 'family', label: 'fam_title', group: 'ph_nav_group_app' },
  { id: 'more', label: 'ph_nav_more', group: 'ph_nav_group_app' },
  { id: 'beneconf', label: 'ph_nav_beneconf', group: 'ph_nav_group_app' },
]

/** Resolve one entry's label and group through the active language. */
export function phoneNavText(t: Strings, item: PhoneNavItem): { label: string; group: string } {
  return { label: t[item.label], group: t[item.group] }
}

/**
 * Screens reachable without a session: joining, and nothing else.
 *
 * A member joins here now: identify by NIN or service number, confirm the
 * record, verify the code, consent, enrol. There is no sign-in screen any
 * more — a member never has an account — and no screen that asks for a phone
 * number to sign in with: the code goes to the number already on the payroll
 * record, never to one somebody typed. Everything else needs a member behind
 * it, and on a live build asking for one of those while signed out sends you
 * here rather than to a screen whose every request would 401.
 */
export const PUBLIC_SCREENS: readonly PhoneScreen[] = [
  'splash', 'auth', 'resolve', 'otp', 'consent', 'enrolled',
]

/** Screens that keep the bottom tab bar. Wizards and auth deliberately do not. */
export const TABBED: readonly PhoneScreen[] = [
  'home', 'id', 'benefits', 'benes', 'track', 'contrib', 'family', 'more', 'pay',
  'beneconf',
]

export const TAB_TARGETS: readonly PhoneScreen[] = ['home', 'track', 'id', 'family', 'more']
export const TAB_ICONS = ['house', 'file-text', 'identification-card', 'users-three', 'dots-three-circle'] as const

/** Profile list. `more_i` from i18n, with `more_pay` spliced in at index 1. */
/*
 * `more_i[4]` is "Switch to HR officer view" and is not offered. It was a
 * control for reviewing the design — a preview of the sponsor console inside
 * the member app — and it is the reason somebody looking at this could not tell
 * the two apps apart. The console is its own application at /console, behind
 * its own sign-in.
 */
export const MORE_ICONS = [
  'ph ph-receipt', 'ph ph-credit-card', 'ph ph-users-three',
  'ph ph-identification-card', 'ph ph-house-line', 'ph ph-sign-out',
] as const
export const MORE_TARGETS: readonly PhoneScreen[] = [
  'contrib', 'pay', 'benes', 'id', 'family', 'auth',
]


