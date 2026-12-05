import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/auth'
import { ConsoleSignIn } from '../console/SignIn'
import { Icon } from '../../components/Icon'
import { Mono } from '../../components/primitives'
import { initialsOf } from '../../api/format'
import { useSponsorBenefitCases, useAttention, useSponsorDashboard } from '../../api/queries'
import { assessingBadgeCount } from '../console/attention'
import { useLive } from '../../api/live'
import { BP, useMediaQuery } from '../../components/useMediaQuery'
import { C } from '../../theme/tokens'
import { fill, useT, type Lang } from '../../i18n'
import {
  ADMIN_GROUPS, ADMIN_GROUP_KEYS, ADMIN_NAV, ADMIN_SCREEN_NEEDS, ADMIN_TABS, ADMIN_URLS, adminScreenForPath,
  type AdminLabelKey,
} from './nav'
import { firstAvailableScreen } from '../console/nav'
import { ConsoleLoading, RoleNotAvailable } from '../console/RoleGate'
import { OfficerMenu } from '../console/SponsorConsoleApp'
import type { ConsoleScreen } from '../console/nav'
import { ConsoleStateProvider, useConsole } from '../console/state'
import { ConsoleDashboard } from '../console/screens/Dashboard'
import { ConsoleSchedule } from '../console/screens/Schedule'
import { ConsoleException, ConsoleRecon } from '../console/screens/Recon'
import { ConsoleBenefitCases, ConsoleMembers, ConsoleRoster } from '../console/screens/People'
import { ConsoleReviewQueue } from '../console/screens/ReviewQueue'
import { ConsoleRemit } from '../console/screens/Money'
import { ConsoleReports, ConsoleSettings, ConsoleStuckCalls } from '../console/screens/Admin'
import { ConsoleAssessing } from '../console/screens/Assessing'

const SCREENS: Record<ConsoleScreen, () => JSX.Element> = {
  dash: ConsoleDashboard,
  upload: ConsoleSchedule,
  recon: ConsoleRecon,
  exception: ConsoleException,
  remit: ConsoleRemit,
  roster: ConsoleRoster,
  members: ConsoleMembers,
  reviews: ConsoleReviewQueue,
  claims: ConsoleBenefitCases,
  assessing: ConsoleAssessing,
  settings: ConsoleSettings,
  reports: ConsoleReports,
  stuck: ConsoleStuckCalls,
}

/**
 * The scheme admin console (§8.8).
 *
 * One scheme, all MDAs: tiers and scheme rules, batch and exception
 * oversight, deciding benefit cases, roles and the audit trail. The screens
 * are the console's screens reused — with a single federal MDA in the demo
 * the scheme-wide view reads the same data as the MDA view, and the
 * difference is the scope the session holds rather than a second set of
 * pages. The nav, the URLs and the permissions are what make it a different
 * console: an admin does not do assisted joining, and an HR officer's
 * account cannot reach /admin at all.
 */
export function SchemeAdminApp({
  demo,
  lang,
  setLang,
}: {
  demo: { late: boolean; offline: boolean; sun: boolean }
  /** Passed through to the officer menu, so admin chrome gets the same
      language switcher the console has (OfficerMenu renders it only when
      both are given). */
  lang: Lang
  setLang: (l: Lang) => void
}) {
  const { pathname } = useLocation()
  const nav = useNavigate()
  const navigate = (to: ConsoleScreen) =>
    nav({ pathname: ADMIN_URLS[to], search: window.location.search })

  // Live and signed out: straight to the sign-in page — the same direct
  // login as the console (see `ConsoleSignIn`): no landing card, a spinner
  // while the redirect or the code exchange is in flight. On fixtures
  // `signedIn` is always true, so the demo is unchanged.
  const { signedIn } = useAuth()
  if (!signedIn) return <ConsoleSignIn />

  return (
    <ConsoleStateProvider
      sponsorId="federal"
      screen={adminScreenForPath(pathname)}
      navigate={navigate}
      demo={demo}
    >
      <Shell lang={lang} setLang={setLang} />
    </ConsoleStateProvider>
  )
}

function Shell({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const { screen, go } = useConsole()
  const { session, loading, can } = useAuth()
  const t = useT()
  const Body = SCREENS[screen]
  const wide = useMediaQuery(BP.smallDesktop)

  /*
   * /admin has no scope rule of its own: the oversight screens are the same
   * sponsor reads under a different URL, so a sponsor officer may use the
   * ones their permissions allow — and Ibrahim's ROLES_MANAGE is only
   * usable here, on settings. What guards a screen is its permission: the
   * assessor holds no SPONSOR_READ, so every oversight screen and settings
   * refuse them before a single query fires, and Ops holds everything.
   */
  const needs = ADMIN_SCREEN_NEEDS[screen]
  const allowed = !needs || can(needs)
  const first = firstAvailableScreen(ADMIN_NAV, can)

  // The default landing redirects to the first screen the role may use: the
  // assessor lands on the benefit-case queue, not on a dashboard that 403s.
  // A deep link to a screen the role cannot use is refused below instead.
  useEffect(() => {
    if (loading || !session || screen !== 'dash' || allowed || !first) return
    go(first)
  }, [loading, session, screen, allowed, first, go])

  if (loading || !session) return <ConsoleLoading />

  const navItem = ADMIN_NAV.find((n) => n.id === screen)
  const label = navItem ? t[navItem.labelKey] : t.adm_screen_fallback
  const firstItem = first ? ADMIN_NAV.find((n) => n.id === first) : undefined
  const home = first
    ? {
        label: firstItem ? t[firstItem.labelKey] : t.adm_home_fallback_dashboard,
        to: ADMIN_URLS[first],
      }
    : { label: t.adm_home_fallback_console, to: '/console' }
  const content = !allowed ? (
    <RoleNotAvailable screenLabel={label} homeLabel={home.label} homeTo={home.to} />
  ) : (
    <Body />
  )

  return (
    <div
      style={{
        height: wide ? undefined : '100dvh',
        minHeight: wide ? '100dvh' : undefined,
        overflow: wide ? undefined : 'hidden',
        display: 'flex',
        background: C.surface,
      }}
    >
      {wide && <SideNav lang={lang} setLang={setLang} />}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {!wide && <MobileHeader lang={lang} setLang={setLang} />}
        <main
          style={{
            flex: 1, minWidth: 0,
            overflowY: wide ? undefined : 'auto',
            padding: wide ? '26px clamp(20px, 2.5vw, 30px) 40px' : '16px 16px 30px',
          }}
        >
          {content}
        </main>
        {!wide && <MobileTabs />}
      </div>
    </div>
  )
}

function SideNav({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const { screen, activeSponsorId, sponsors, isBackOffice, selectSponsor, go } = useConsole()
  const { can, session } = useAuth()
  const t = useT()
  const officer = useOfficer()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: claims } = useLive(useSponsorBenefitCases(dash?.sponsor.id ?? ''))
  const { data: attention } = useLive(useAttention())

  const badgeFor = (badge?: 'recon' | 'claims' | 'assessing') => {
    const n =
      badge === 'recon'
        ? (dash?.exceptions.open ?? 0)
        : badge === 'claims'
          ? (claims?.open ?? 0)
          : badge === 'assessing'
            ? assessingBadgeCount(attention, can)
            : 0
    return n > 0 ? String(n) : ''
  }

  return (
    <nav
      aria-label={t.adm_nav_main}
      style={{
        flex: 'none', width: 236, display: 'flex', flexDirection: 'column',
        background: C.white, borderRight: `1px solid ${C.line}`,
        position: 'sticky', top: 0, height: '100dvh',
      }}
    >
      <div style={{ padding: '16px 15px 14px', borderBottom: `1px solid ${C.line}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div
            style={{
              flex: 'none', width: 30, height: 30, borderRadius: 8, background: C.g,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <Icon name="ph-fill ph-shield-check" size={17} color={C.surface} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 13.5, fontWeight: 700, letterSpacing: '-.01em',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
              }}
            >
              Civil Servant Protect
            </div>
            <Mono size={9} color={C.g} style={{ letterSpacing: '.1em' }}>{t.adm_eyebrow}</Mono>
          </div>
        </div>
        {isBackOffice && sponsors.length > 0 && can('SPONSOR_READ') && (
          <div style={{ marginTop: 11 }}>
            <label
              htmlFor="admin-mda-select"
              style={{ display: 'block', fontSize: 9.5, fontWeight: 600, letterSpacing: '.1em', color: C.faint, marginBottom: 4 }}
            >
              {fill(t.adm_oversight_mda, { n: String(sponsors.length) })}
            </label>
            <select
              id="admin-mda-select"
              aria-label={t.adm_select_mda}
              value={activeSponsorId}
              onChange={(e) => selectSponsor(e.target.value)}
              style={{
                width: '100%', padding: '7px 9px', borderRadius: 8,
                border: `1px solid ${C.gBorder}`, background: C.gTint,
                fontSize: 12.5, fontWeight: 600, color: C.gd, fontFamily: 'inherit', cursor: 'pointer',
              }}
            >
              {sponsors.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.railCode})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 10px' }}>
        {ADMIN_GROUPS.map((group) => (
          <div key={group} style={{ marginBottom: 16 }}>
            <Mono size={9} color={C.faint} style={{ letterSpacing: '.12em', padding: '0 8px 6px', display: 'block' }}>
              {t[ADMIN_GROUP_KEYS[group]]}
            </Mono>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {ADMIN_NAV.filter((n) => n.group === group && (!n.needs || can(n.needs)) && (!n.role || session?.role === n.role)).map((it) => {
                const on = screen === it.id
                const badge = badgeFor(it.badge)
                return (
                  <button
                    key={it.id}
                    type="button"
                    aria-current={on ? 'page' : undefined}
                    onClick={() => go(it.id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 9, textAlign: 'left',
                      minHeight: 40, padding: '8px 9px', border: 0, borderRadius: 8,
                      background: on ? C.gTint : 'transparent',
                      color: on ? C.gd : C.mut,
                      fontSize: 13, fontWeight: on ? 600 : 500, cursor: 'pointer',
                    }}
                  >
                    <Icon name={it.icon} size={16} color={on ? C.g : C.faint} />
                    <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {t[it.labelKey]}
                    </span>
                    {badge && (
                      <Mono
                        size={10}
                        weight={500}
                        color={C.clay}
                        style={{ flex: 'none', background: C.clayBg, borderRadius: 99, padding: '2px 7px' }}
                      >
                        {badge}
                      </Mono>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {officer && <OfficerMenu officer={officer} variant="sidebar" lang={lang} setLang={setLang} />}
    </nav>
  )
}

function MobileHeader({ lang, setLang }: { lang: Lang; setLang: (l: Lang) => void }) {
  const officer = useOfficer()
  const t = useT()
  return (
    <header
      style={{
        flex: 'none', display: 'flex', alignItems: 'center', gap: 10,
        padding: '12px 16px', background: C.white, borderBottom: `1px solid ${C.line}`,
      }}
    >
      <div
        style={{
          flex: 'none', width: 28, height: 28, borderRadius: 8, background: C.g,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Icon name="ph-fill ph-shield-check" size={16} color={C.surface} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          Civil Servant Protect
        </div>
        <Mono size={9} color={C.g} style={{ letterSpacing: '.1em' }}>{t.adm_eyebrow}</Mono>
      </div>
      {officer && <OfficerMenu officer={officer} variant="mobile" lang={lang} setLang={setLang} />}
    </header>
  )
}

/**
 * The tabs a handset gets, with "More" as a menu rather than a screen — the
 * same change as the HR console (change 22): the tabs cannot reach Schedule
 * oversight, the Joining review or Settings, so More lists them (plus Reports,
 * which More used to open directly). An item is only listed when the session
 * may open that screen, read from the same map as the route guard.
 */
const ADMIN_MORE_ITEMS: readonly { id: ConsoleScreen; labelKey: AdminLabelKey; icon: string; role?: string }[] = [
  { id: 'upload', labelKey: 'adm_nav_schedule', icon: 'ph ph-upload-simple' },
  { id: 'reviews', labelKey: 'adm_more_joining', icon: 'ph ph-user-check' },
  { id: 'settings', labelKey: 'adm_nav_settings', icon: 'ph ph-sliders-horizontal' },
  { id: 'reports', labelKey: 'adm_nav_reports', icon: 'ph ph-chart-bar' },
  { id: 'stuck', labelKey: 'adm_nav_stuck', icon: 'ph ph-plug', role: 'csp_admin' },
]

function MobileTabs() {
  const { screen, go } = useConsole()
  const { can, session } = useAuth()
  const t = useT()
  const [moreOpen, setMoreOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // Outside click or Escape closes the menu; it also closes after a choice.
  useEffect(() => {
    if (!moreOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMoreOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [moreOpen])

  const moreItems = ADMIN_MORE_ITEMS.filter((it) => {
    const needs = ADMIN_SCREEN_NEEDS[it.id]
    return (!needs || can(needs)) && (!it.role || session?.role === it.role)
  })
  const moreOn = ADMIN_MORE_ITEMS.some((it) => it.id === screen)

  return (
    <nav
      aria-label={t.adm_nav_main}
      style={{
        flex: 'none', display: 'flex', justifyContent: 'space-around', gap: 2,
        padding: '9px 10px calc(9px + env(safe-area-inset-bottom, 15px))',
        background: 'rgba(247,246,242,.96)', backdropFilter: 'blur(12px)',
        borderTop: `1px solid ${C.line}`,
      }}
    >
      {ADMIN_TABS.filter((tb) => tb.labelKey !== 'adm_tab_more' && (!tb.needs || can(tb.needs))).map((tb) => {
        const on = screen === tb.to
        return (
          <button
            key={tb.to}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => go(tb.to)}
            style={{
              flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
              minHeight: 44, padding: '5px 2px', border: 0, background: 'transparent', cursor: 'pointer',
            }}
          >
            <Icon name={`${on ? 'ph-fill ph-' : 'ph ph-'}${tb.icon}`} size={22} color={on ? C.g : C.faint} />
            <span style={{ fontSize: 10.5, fontWeight: on ? 600 : 500, color: on ? C.g : C.faint }}>{t[tb.labelKey]}</span>
          </button>
        )
      })}
      {moreItems.length > 0 && (
        <div ref={rootRef} style={{ flex: 1, position: 'relative', display: 'flex' }}>
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            aria-current={moreOn ? 'page' : undefined}
            onClick={() => setMoreOpen((o) => !o)}
            style={{
              flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
              minHeight: 44, padding: '5px 2px', border: 0, background: 'transparent', cursor: 'pointer',
            }}
          >
            <Icon name={`${moreOn ? 'ph-fill ph-' : 'ph ph-'}dots-three-circle`} size={22} color={moreOn ? C.g : C.faint} />
            <span style={{ fontSize: 10.5, fontWeight: moreOn ? 600 : 500, color: moreOn ? C.g : C.faint }}>{t.adm_tab_more}</span>
          </button>
          {moreOpen && (
            <div
              role="menu"
              aria-label={t.adm_more_screens}
              style={{
                position: 'absolute', bottom: 'calc(100% + 8px)', left: 2, right: 2,
                background: C.white, border: `1px solid ${C.line}`, borderRadius: 12,
                boxShadow: '0 8px 24px rgba(20, 24, 27, .14)', padding: 6, zIndex: 50,
              }}
            >
              {moreItems.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  role="menuitem"
                  aria-current={screen === it.id ? 'page' : undefined}
                  onClick={() => {
                    setMoreOpen(false)
                    go(it.id)
                  }}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                    minHeight: 44, padding: '10px', border: 0, borderRadius: 8, background: 'transparent',
                    color: screen === it.id ? C.gd : C.ink, fontSize: 13.5,
                    fontWeight: screen === it.id ? 600 : 500, textAlign: 'left', cursor: 'pointer',
                  }}
                >
                  <Icon name={it.icon} size={16} color={screen === it.id ? C.g : C.faint} />
                  {t[it.labelKey]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </nav>
  )
}

/**
 * Whoever is actually signed in — same rule as the HR console: live, the
 * name and role label the server returned; on fixtures it stays Amina, so
 * the demo reads as designed.
 */
function useOfficer() {
  const { session } = useAuth()
  // The name and role label the server returned — nothing when there is no
  // session, rather than a stand-in officer.
  if (!session) return null
  const name = session.name ?? ''
  return { name, role: session.roleLabel, initials: initialsOf(name) }
}
