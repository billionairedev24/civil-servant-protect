import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/auth'
import { ConsoleSignIn } from './SignIn'
import { Icon } from '../../components/Icon'
import { Mono } from '../../components/primitives'
import { initialsOf } from '../../api/format'
import { useSponsorBenefitCases, useSponsorDashboard } from '../../api/queries'
import { useLive } from '../../api/live'
import { BP, useMediaQuery } from '../../components/useMediaQuery'
import type { SponsorId } from '../../api/sponsor'
import { C } from '../../theme/tokens'
import {
  CONSOLE_GROUPS, CONSOLE_NAV, CONSOLE_SCREEN_NEEDS, CONSOLE_TABS, CONSOLE_URLS, consoleScreenForPath,
  firstAvailableScreen, type ConsoleScreen,
} from './nav'
import { ADMIN_URLS } from '../admin/nav'
import { ConsoleLoading, RoleNotAvailable } from './RoleGate'
import { ConsoleStateProvider, useConsole } from './state'
import { ConsoleDashboard } from './screens/Dashboard'
import { ConsoleSchedule } from './screens/Schedule'
import { ConsoleException, ConsoleRecon } from './screens/Recon'
import { ConsoleBenefitCases, ConsoleMembers, ConsoleRoster } from './screens/People'
import { ConsoleReviewQueue } from './screens/ReviewQueue'
import { ConsoleRemit } from './screens/Money'
import { ConsoleReports, ConsoleSettings } from './screens/Admin'
import { ConsoleAssessing } from './screens/Assessing'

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
}

/**
 * The sponsor console.
 *
 * Desktop-first — finance officers work on a monitor — but it collapses to a
 * bottom tab bar rather than degrading, because the HR officer in a state
 * secretariat is often on a handset and needs the same screens, not fewer.
 */
export function SponsorConsoleApp({
  sponsorId,
  demo,
}: {
  sponsorId: SponsorId
  demo: { late: boolean; offline: boolean; sun: boolean }
}) {
  // A finance officer forwards "the November exception on CSP-114-88214" to a
  // colleague by pasting the address bar, so the record id lives in the URL.
  const { pathname } = useLocation()
  const nav = useNavigate()
  const navigate = (to: ConsoleScreen) =>
    nav({ pathname: CONSOLE_URLS[to], search: window.location.search })

  // Live and signed out: the front door, not a dashboard full of empty panels.
  // On fixtures `signedIn` is always true, so the demo is unchanged.
  const { signedIn } = useAuth()
  if (!signedIn) return <ConsoleSignIn />

  return (
    <ConsoleStateProvider
      sponsorId={sponsorId}
      screen={consoleScreenForPath(pathname)}
      navigate={navigate}
      demo={demo}
    >
      <Shell />
    </ConsoleStateProvider>
  )
}

function Shell() {
  const { screen, go } = useConsole()
  const { session, loading, can } = useAuth()
  const nav = useNavigate()
  const Body = SCREENS[screen]
  const wide = useMediaQuery(BP.smallDesktop)

  /*
   * /console is the CSP Back-Office / Sponsor workspace. Any officer holding
   * SPONSOR_READ (either CSP back-office staff acting across MDAs or an
   * MDA-scoped officer) belongs here. Unscoped officers without SPONSOR_READ
   * (e.g. the Benefit Officer / assessor) are routed to /admin instead.
   */
  const scopeOk = session != null && (session.sponsorId != null || can('SPONSOR_READ'))
  const isConsoleOfficer =
    session != null && session.role !== 'member' && session.role !== 'next_of_kin'
  const needs = CONSOLE_SCREEN_NEEDS[screen]
  const allowed = scopeOk && (!needs || can(needs))
  const first = firstAvailableScreen(CONSOLE_NAV, can)

  useEffect(() => {
    if (loading || !session || scopeOk || !isConsoleOfficer) return
    nav({ pathname: ADMIN_URLS[screen] }, { replace: true })
  }, [loading, session, scopeOk, isConsoleOfficer, screen, nav])

  // The default landing redirects to the first screen the role may use,
  // rather than showing a refusal on arrival. A deep link to a screen the
  // role cannot use is refused below instead — the officer asked for that
  // screen by name, and silently landing them elsewhere would hide the fact
  // that their role cannot open it.
  useEffect(() => {
    if (loading || !session || !scopeOk || screen !== 'dash' || allowed || !first) return
    go(first)
  }, [loading, session, scopeOk, screen, allowed, first, go])

  // While the session loads, or while the redirect above is about to fire:
  // no nav, no screen, nothing that flashes into something else a beat later.
  if (loading || !session || (!scopeOk && isConsoleOfficer)) return <ConsoleLoading />

  const label = CONSOLE_NAV.find((n) => n.id === screen)?.label ?? 'This screen'

  // A member who opened a console URL: no console screen is theirs, and the
  // chrome would be an empty nav — the refusal on its own, with the way back.
  if (!scopeOk) {
    return (
      <div
        style={{
          minHeight: '100dvh', background: C.surface,
          padding: '26px clamp(20px, 2.5vw, 30px) 40px',
        }}
      >
        <RoleNotAvailable screenLabel={label} homeLabel="Member app" homeTo="/" />
      </div>
    )
  }

  const content = !allowed ? (
    <RoleNotAvailable screenLabel={label} homeLabel="Dashboard" homeTo="/console" />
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
          {content}
        </main>
        {!wide && <MobileTabs />}
      </div>
    </div>
  )
}

function SideNav() {
  const { screen, sponsor, activeSponsorId, sponsors, isBackOffice, selectSponsor, go } = useConsole()
  const { can } = useAuth()
  const officer = useOfficer()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: claims } = useLive(useSponsorBenefitCases(dash?.sponsor.id ?? ''))

  const badgeFor = (badge?: 'recon' | 'claims') => {
    const n = badge === 'recon' ? (dash?.exceptions.open ?? 0) : badge === 'claims' ? (claims?.open ?? 0) : 0
    return n > 0 ? String(n) : ''
  }

  return (
    <nav
      aria-label="Main"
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
              {isBackOffice ? 'Civil Servant Protect' : (sponsor?.org ?? 'Civil Servant Protect')}
            </div>
            <Mono size={9} color={C.g} style={{ letterSpacing: '.1em' }}>
              {isBackOffice ? 'CSP BACK OFFICE' : `${sponsor?.tag ?? ''} SPONSOR`}
            </Mono>
          </div>
        </div>
        {isBackOffice && sponsors.length > 0 && (
          <div style={{ marginTop: 11 }}>
            <label
              htmlFor="console-mda-select"
              style={{ display: 'block', fontSize: 9.5, fontWeight: 600, letterSpacing: '.1em', color: C.faint, marginBottom: 4 }}
            >
              WORKING MDA ({sponsors.length})
            </label>
            <select
              id="console-mda-select"
              aria-label="Select working MDA"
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
        {CONSOLE_GROUPS.map((group) => (
          <div key={group} style={{ marginBottom: 16 }}>
            <Mono size={9} color={C.faint} style={{ letterSpacing: '.12em', padding: '0 8px 6px', display: 'block' }}>
              {group}
            </Mono>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {CONSOLE_NAV.filter((n) => n.group === group && (!n.needs || can(n.needs))).map((it) => {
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

      {officer && <OfficerMenu officer={officer} variant="sidebar" />}
    </nav>
  )
}

function MobileHeader() {
  const { sponsor, activeSponsorId, sponsors, isBackOffice, selectSponsor } = useConsole()
  const officer = useOfficer()
  return (
    <header
      style={{
        flex: 'none', display: 'flex', flexDirection: 'column', gap: 8,
        padding: '10px 16px', background: C.white, borderBottom: `1px solid ${C.line}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
            {isBackOffice ? 'Civil Servant Protect' : (sponsor?.org ?? '')}
          </div>
          <Mono size={9} color={C.g} style={{ letterSpacing: '.1em' }}>
            {isBackOffice ? 'CSP BACK OFFICE' : `${sponsor?.tag ?? ''} SPONSOR`}
          </Mono>
        </div>
        {officer && <OfficerMenu officer={officer} variant="mobile" />}
      </div>
      {isBackOffice && sponsors.length > 0 && (
        <select
          aria-label="Select working MDA"
          value={activeSponsorId}
          onChange={(e) => selectSponsor(e.target.value)}
          style={{
            width: '100%', padding: '7px 10px', borderRadius: 8,
            border: `1px solid ${C.gBorder}`, background: C.gTint,
            fontSize: 12.5, fontWeight: 600, color: C.gd, fontFamily: 'inherit',
          }}
        >
          {sponsors.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.railCode})
            </option>
          ))}
        </select>
      )}
    </header>
  )
}

function MobileTabs() {
  const { screen, go } = useConsole()
  const { can } = useAuth()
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
      {CONSOLE_TABS.filter((tb) => !tb.needs || can(tb.needs)).map((tb) => {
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
 * The officer's account menu — the only way out of the console.
 *
 * Until now the sidebar showed the officer's name with a caret that did
 * nothing, and the mobile header showed only their initials: an officer
 * could not log out at all, on a shared office machine. The trigger keeps
 * the chrome it replaces (name + role in the sidebar, initials on mobile);
 * the menu names the person again and offers Sign out.
 *
 * Sign-out is the real thing, not a navigation: it calls the auth
 * `signOut()`, which clears the in-memory officer token, drops the
 * session flag, clears the stored joining and wipes the query cache — and
 * then ends the session at the authorization server too, revoking the
 * refresh token and driving the browser through the server's RP-initiated
 * logout. Clearing the local token alone was not a sign-out: the server
 * kept its session cookie and the next sign-in sailed straight back in
 * without a password. Now the auth gate in `SponsorConsoleApp` lands back
 * on the console sign-in screen, a refresh afterwards stays signed out,
 * because the console token is never written to sessionStorage or
 * localStorage (see `memoryTokenStore` and the console branch in
 * `provider.tsx`), and signing in again demands the password, because the
 * server session behind it is gone.
 */
export function OfficerMenu({
  officer,
  variant,
}: {
  officer: { name: string; role: string; initials: string }
  variant: 'sidebar' | 'mobile'
}) {
  const { signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // Outside click or Escape closes the menu; it also closes after sign-out.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const handleSignOut = () => {
    // The token goes first; closing the menu after it is housekeeping. The
    // auth gate re-renders to the sign-in screen once the token is gone.
    signOut()
    setOpen(false)
  }

  const sidebar = variant === 'sidebar'
  return (
    <div
      ref={rootRef}
      style={{
        position: 'relative',
        flex: sidebar ? 'none' : undefined,
        borderTop: sidebar ? `1px solid ${C.line}` : undefined,
      }}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account menu for ${officer.name}, ${officer.role}`}
        onClick={() => setOpen((o) => !o)}
        style={
          sidebar
            ? {
                display: 'flex', alignItems: 'center', gap: 9, width: '100%',
                padding: '12px 14px', border: 0, borderRadius: 0, background: 'transparent',
                color: C.ink, textAlign: 'left', cursor: 'pointer',
              }
            : {
                flex: 'none', width: 28, height: 28, padding: 0, border: 0,
                borderRadius: '50%', background: C.hover, color: C.mut,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 11, fontWeight: 700, cursor: 'pointer',
              }
        }
      >
        {sidebar ? (
          <>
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
          </>
        ) : (
          officer.initials
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Account"
          style={{
            position: 'absolute',
            // The sidebar footer sits at the bottom of a full-height nav, so
            // the menu opens upward over it; the mobile header sits at the
            // top, so it drops down below it.
            ...(sidebar
              ? { bottom: 'calc(100% + 8px)', left: 12, right: 12 }
              : { top: 'calc(100% + 8px)', right: 0, minWidth: 220 }),
            background: C.white, border: `1px solid ${C.line}`, borderRadius: 12,
            boxShadow: '0 8px 24px rgba(20, 24, 27, .14)', padding: 6, zIndex: 50,
          }}
        >
          <div style={{ padding: '8px 10px 10px' }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: C.ink }}>{officer.name}</div>
            <div style={{ fontSize: 11.5, color: C.faint, marginTop: 1 }}>{officer.role}</div>
          </div>
          <div style={{ borderTop: `1px solid ${C.line}` }} />
          <button
            type="button"
            role="menuitem"
            onClick={handleSignOut}
            style={{
              display: 'flex', alignItems: 'center', gap: 9, width: '100%',
              padding: '10px', border: 0, borderRadius: 8, background: 'transparent',
              color: C.clayInk, fontSize: 13.5, fontWeight: 600, textAlign: 'left', cursor: 'pointer',
            }}
          >
            <Icon name="ph ph-sign-out" size={16} color={C.clay} />
            Sign out
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * Whoever is actually signed in.
 *
 * The design bundle put "Amina Bello · Preparer" in the chrome of every screen,
 * which is fine for a picture and wrong for a console where what you may do
 * depends on who you are. Live, this is the name and role label the server
 * returned; on fixtures it stays Amina, so the demo reads as designed.
 */
function useOfficer() {
  const { session } = useAuth()
  // The name and role label the server returned — nothing when there is no
  // session, rather than a stand-in officer.
  if (!session) return null
  const name = session.name ?? ''
  return { name, role: session.roleLabel, initials: initialsOf(name) }
}
