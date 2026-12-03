import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/auth'
import { ConsoleSignIn } from '../console/SignIn'
import { Icon } from '../../components/Icon'
import { Mono } from '../../components/primitives'
import { initialsOf } from '../../api/format'
import { useSponsorBenefitCases, useSponsorDashboard } from '../../api/queries'
import { useLive } from '../../api/live'
import { BP, useMediaQuery } from '../../components/useMediaQuery'
import { C } from '../../theme/tokens'
import {
  ADMIN_GROUPS, ADMIN_NAV, ADMIN_TABS, ADMIN_URLS, adminScreenForPath,
} from './nav'
import type { ConsoleScreen } from '../console/nav'
import { ConsoleStateProvider, useConsole } from '../console/state'
import { ConsoleDashboard } from '../console/screens/Dashboard'
import { ConsoleSchedule } from '../console/screens/Schedule'
import { ConsoleException, ConsoleRecon } from '../console/screens/Recon'
import { ConsoleBenefitCases, ConsoleMembers, ConsoleRoster } from '../console/screens/People'
import { ConsoleRemit } from '../console/screens/Money'
import { ConsoleReports, ConsoleSettings } from '../console/screens/Admin'
import { ConsoleAssessing } from '../console/screens/Assessing'

const SCREENS: Record<ConsoleScreen, () => JSX.Element> = {
  dash: ConsoleDashboard,
  upload: ConsoleSchedule,
  recon: ConsoleRecon,
  exception: ConsoleException,
  remit: ConsoleRemit,
  roster: ConsoleRoster,
  members: ConsoleMembers,
  claims: ConsoleBenefitCases,
  assessing: ConsoleAssessing,
  settings: ConsoleSettings,
  reports: ConsoleReports,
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
}: {
  demo: { late: boolean; offline: boolean; sun: boolean }
}) {
  const { pathname } = useLocation()
  const nav = useNavigate()
  const navigate = (to: ConsoleScreen) =>
    nav({ pathname: ADMIN_URLS[to], search: window.location.search })

  // Live and signed out: the front door, not a dashboard full of empty panels.
  // On fixtures `signedIn` is always true, so the demo is unchanged.
  const { signedIn } = useAuth()
  if (!signedIn) return <ConsoleSignIn />

  return (
    <ConsoleStateProvider
      sponsorId="federal"
      screen={adminScreenForPath(pathname)}
      navigate={navigate}
      demo={demo}
    >
      <Shell />
    </ConsoleStateProvider>
  )
}

function Shell() {
  const { screen } = useConsole()
  const Body = SCREENS[screen]
  const wide = useMediaQuery(BP.smallDesktop)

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
      {wide && <SideNav />}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {!wide && <MobileHeader />}
        <main
          style={{
            flex: 1, minWidth: 0,
            overflowY: wide ? undefined : 'auto',
            padding: wide ? '26px clamp(20px, 2.5vw, 30px) 40px' : '16px 16px 30px',
          }}
        >
          <Body />
        </main>
        {!wide && <MobileTabs />}
      </div>
    </div>
  )
}

function SideNav() {
  const { screen, go } = useConsole()
  /* An item the session may not use is not shown at all, rather than shown and
     refused. A scheme admin who cannot decide benefit cases has no business
     knowing there is a benefit officer's queue. */
  const { can } = useAuth()
  const officer = useOfficer()
  /* The queue counts, from the same reads the screens use — a sidebar that
     says 57 next to a screen that says 3 is worse than no badge, because it
     is the number an officer glances at rather than reads. */
  const { data: dash } = useLive(useSponsorDashboard())
  const { data: claims } = useLive(useSponsorBenefitCases(dash?.sponsor.id ?? ''))

  const badgeFor = (badge?: 'recon' | 'claims') => {
    const n = badge === 'recon' ? (dash?.exceptions.open ?? 0) : badge === 'claims' ? (claims?.open ?? 0) : 0
    return n > 0 ? String(n) : ''
  }

  return (
    <nav
      aria-label="Main"
      style={{
        flex: 'none', width: 224, display: 'flex', flexDirection: 'column',
        background: C.white, borderRight: `1px solid ${C.line}`,
        position: 'sticky', top: 0, height: '100dvh',
      }}
    >
      <div style={{ padding: '17px 16px 15px', borderBottom: `1px solid ${C.line}` }}>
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
            <Mono size={9} color={C.g} style={{ letterSpacing: '.1em' }}>SCHEME ADMIN</Mono>
          </div>
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 10px' }}>
        {ADMIN_GROUPS.map((group) => (
          <div key={group} style={{ marginBottom: 16 }}>
            <Mono size={9} color={C.faint} style={{ letterSpacing: '.12em', padding: '0 8px 6px', display: 'block' }}>
              {group}
            </Mono>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {ADMIN_NAV.filter((n) => n.group === group && (!n.needs || can(n.needs))).map((it) => {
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
                      {it.label}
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

      {officer && (
        <div
          style={{
            flex: 'none', padding: '12px 14px', borderTop: `1px solid ${C.line}`,
            display: 'flex', alignItems: 'center', gap: 9,
          }}
        >
          <div
            style={{
              flex: 'none', width: 28, height: 28, borderRadius: '50%', background: C.hover,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 11.5, fontWeight: 700, color: C.mut,
            }}
          >
            {officer.initials}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {officer.name}
            </div>
            <div style={{ fontSize: 11, color: C.faint }}>{officer.role}</div>
          </div>
          <Icon name="ph ph-caret-up-down" size={13} color={C.ghost2} />
        </div>
      )}
    </nav>
  )
}

function MobileHeader() {
  const officer = useOfficer()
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
        <Mono size={9} color={C.g} style={{ letterSpacing: '.1em' }}>SCHEME ADMIN</Mono>
      </div>
      {officer && (
        <div
          style={{
            flex: 'none', width: 28, height: 28, borderRadius: '50%', background: C.hover,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 11, fontWeight: 700, color: C.mut,
          }}
          title={`${officer.name} · ${officer.role}`}
        >
          {officer.initials}
        </div>
      )}
    </header>
  )
}

function MobileTabs() {
  const { screen, go } = useConsole()
  return (
    <nav
      aria-label="Main"
      style={{
        flex: 'none', display: 'flex', justifyContent: 'space-around', gap: 2,
        padding: '9px 10px calc(9px + env(safe-area-inset-bottom, 15px))',
        background: 'rgba(247,246,242,.96)', backdropFilter: 'blur(12px)',
        borderTop: `1px solid ${C.line}`,
      }}
    >
      {ADMIN_TABS.map((tb) => {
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
            <span style={{ fontSize: 10.5, fontWeight: on ? 600 : 500, color: on ? C.g : C.faint }}>{tb.label}</span>
          </button>
        )
      })}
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
