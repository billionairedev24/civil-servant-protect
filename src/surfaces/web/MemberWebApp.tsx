import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { Kicker, Mono } from '../../components/primitives'
import { BP, useMediaQuery } from '../../components/useMediaQuery'
import { LANGS, type Lang } from '../../i18n'
import type { SponsorId } from '../../api/sponsor'
import { C } from '../../theme/tokens'
import {
  APP_GROUPS, APP_SCREENS, KIN_SCREENS, PUBLIC_WEB_SCREENS, URLS, WNAV, webScreenForPath,
  type WebScreen,
} from './nav'
import { useAuth } from '../../api/auth'
import { useLive } from '../../api/live'
import { useSummary } from '../../api/queries'
import { initialsOf } from '../../api/format'
import { WebStateProvider, useWeb } from './state'
import { WebNextOfKin, WebSignIn } from './screens/Public'
import { WebBenefits, WebCard, WebDashboard, WebFamily } from './screens/Cover'
import { WebBeneficiaries, WebContributions } from './screens/Money'
import { WebBenefitCase, WebBenefitCaseTrack } from './screens/Claims'
import { WebProfile } from './screens/Profile'

const SCREENS: Record<WebScreen, () => JSX.Element> = {
  signin: WebSignIn,
  kin: WebNextOfKin,
  home: WebDashboard,
  benefits: WebBenefits,
  card: WebCard,
  family: WebFamily,
  contrib: WebContributions,
  benes: WebBeneficiaries,
  claim: WebBenefitCase,
  track: WebBenefitCaseTrack,
  profile: WebProfile,
}

/**
 * The member web app.
 *
 * Designed at ≥1024 and required to survive a 360-wide phone browser. The nav
 * rail becomes a scrolling tab row below 1024; content is capped at 830 rather
 * than stretched, because these are reading-and-checking screens, not a
 * dashboard wall.
 */
export function MemberWebApp({
  lang,
  setLang,
  sponsorId,
  demo,
}: {
  lang: Lang
  setLang: (l: Lang) => void
  sponsorId: SponsorId
  demo: { late: boolean; offline: boolean; sun: boolean }
}) {
  // Every page is a real address — /dashboard, /contributions, /benefit-cases/new —
  // so a member can bookmark one, and the browser's Back button means what it
  // says. The demo's language rides along in the query string.
  const { pathname } = useLocation()
  const nav = useNavigate()
  const navigate = (to: WebScreen) => nav({ pathname: URLS[to], search: window.location.search })
  const asked = webScreenForPath(pathname)

  /* Live and signed out, a bookmarked page goes to the front door rather than
     rendering a dashboard whose every request would 401. On fixtures `signedIn`
     is always true, so a design review still opens any page directly. */
  const { signedIn, session } = useAuth()
  if (!signedIn && !PUBLIC_WEB_SCREENS.includes(asked)) {
    return <Navigate to={{ pathname: URLS.signin, search: window.location.search }} replace />
  }

  /*
   * A relative reached this app to report a death, and that is all it offers
   * them.
   *
   * Asking for the dashboard with a kin session would render a screen whose
   * every request comes back empty — the row-level scope reaches the case and
   * nothing else — so it goes to the case instead of showing somebody a page
   * of dashes on the worst day of their life.
   */
  const asKin = session?.role === 'next_of_kin'
  if (asKin && !KIN_SCREENS.includes(asked) && !PUBLIC_WEB_SCREENS.includes(asked)) {
    return <Navigate to={{ pathname: URLS.claim, search: window.location.search }} replace />
  }

  /*
   * A path that is not one of ours gets corrected in the address bar.
   *
   * Without this, a bookmark to a screen that no longer exists — /enrol/cover,
   * which was the self-service enrolment flow — renders the dashboard while the
   * browser still shows the old address. Somebody re-bookmarks it, or sends it
   * to a colleague, and a deleted page keeps being circulated.
   */
  if (URLS[asked] !== (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname)
      && !pathname.startsWith('/benefit-cases/')) {
    return <Navigate to={{ pathname: URLS[asked], search: window.location.search }} replace />
  }

  return (
    <WebStateProvider
      lang={lang}
      setLang={setLang}
      sponsorId={sponsorId}
      screen={asked}
      navigate={navigate}
      demo={demo}
    >
      <Shell />
    </WebStateProvider>
  )
}

function Shell() {
  const { screen } = useWeb()
  const inApp = APP_SCREENS.includes(screen)
  return inApp ? <SignedIn /> : <PublicPage />
}

/** Public pages: the green panel is the page's own left half, not a mockup. */
function PublicPage() {
  const { t, screen } = useWeb()
  const Body = SCREENS[screen]
  const wide = useMediaQuery(BP.smallDesktop)

  /*
   * Nothing here names an employer, and nothing here is about one member.
   *
   * This panel used to read "Collected by IPPIS · Fed. Min. of Education".
   * Before anybody has signed in the
   * app does not know who is looking at it — it has a browser and no session —
   * so naming a ministry was both unknowable and, on a page every sponsor's
   * staff reach, wrong for almost everyone who read it. Which rail collects
   * your contribution is on the dashboard, after sign-in, where it is a fact
   * about you.
   */
  const points = [
    { icon: 'ph ph-buildings', text: 'Your contribution is deducted by whoever pays your salary. This app never asks you to pay twice.' },
    { icon: 'ph ph-printer', text: 'Print your protection card, statements and benefit-request papers at A4.' },
    { icon: 'ph ph-timer', text: 'Sessions last one hour. Verify again with a code when yours ends.' },
  ]

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: wide ? 'row' : 'column', background: C.surface }}>
      <aside
        style={{
          flex: wide ? '0 0 clamp(360px, 32vw, 454px)' : 'none',
          background: C.g,
          color: C.gTint,
          padding: wide ? '44px 40px' : '28px 20px',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div
          style={{
            width: 46, height: 46, borderRadius: 13, background: 'rgba(255,255,255,.14)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Icon name="ph-fill ph-shield-check" size={25} />
        </div>
        {/* Which of the two applications this is.
            The console says "Sponsor console" on its own front door; this said
            nothing, and the two were told apart only by the address bar. */}
        <Mono size={10} color="rgba(241,246,243,.8)" style={{ display: 'block', marginTop: 24, letterSpacing: '.14em' }}>
          MEMBER ACCESS
        </Mono>
        <h1
          style={{
            margin: 0, marginTop: 8, fontSize: wide ? 34 : 26, lineHeight: 1.14,
            fontWeight: 700, letterSpacing: '-.03em',
          }}
        >
          Civil Servant Protect Plan
        </h1>
        <p style={{ fontSize: 16, lineHeight: 1.55, color: 'rgba(241,246,243,.82)', marginTop: 12 }}>{t.tagline}</p>

        {wide && (
          <>
            <div style={{ flex: 1 }} />
            <div
              style={{
                display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 22,
                borderTop: '1px solid rgba(255,255,255,.18)',
              }}
            >
              {points.map((p) => (
                <div key={p.text} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <Icon name={p.icon} size={17} color="rgba(241,246,243,.75)" style={{ marginTop: 2 }} />
                  <span style={{ fontSize: 13.5, lineHeight: 1.5, color: 'rgba(241,246,243,.9)' }}>{p.text}</span>
                </div>
              ))}
            </div>
            {/* .75 of the tint on the green measures 4.19:1 at this size; .88
                clears 4.5. It is a phone number a member may need to read in a
                hurry, so it does not get to be decorative. */}
            <Mono size={10.5} color="rgba(241,246,243,.88)" style={{ display: 'block', marginTop: 18, lineHeight: 1.6 }}>
              {t.ussd_note}
            </Mono>
          </>
        )}
      </aside>

      <main
        style={{
          flex: 1, minWidth: 0, background: C.surface,
          padding: wide ? '44px clamp(24px, 4vw, 52px)' : '28px 16px 40px',
        }}
      >
        <Body />
      </main>
    </div>
  )
}

function SignedIn() {
  const { screen } = useWeb()
  const Body = SCREENS[screen]
  const wide = useMediaQuery(BP.smallDesktop)

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', background: C.surface }}>
      <TopBar />
      {!wide && <TabRail />}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {wide && <SideNav />}
        <main
          style={{
            flex: 1, minWidth: 0,
            padding: wide ? '26px clamp(20px, 3vw, 30px) 40px' : '20px 16px 40px',
          }}
        >
          {/* The page's width is a rule in CSS, not a number here — see .page
              in tokens.css. It was 830px, which left half of a secretariat
              monitor empty and the content squeezed into a column. */}
          <div className="page">
            <Body />
          </div>
        </main>
      </div>
    </div>
  )
}

function TopBar() {
  const { screen, sponsor, lang, setLang, go } = useWeb()
  const { data: summary } = useLive(useSummary())
  const { signOut } = useAuth()
  const title = WNAV.find((n) => n.id === screen)?.label ?? ''
  const wide = useMediaQuery(BP.smallDesktop)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  // The menu closes on an outside click or Escape. Listeners only exist while
  // it is open, so a closed menu costs nothing.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // Dropping the tokens has to happen before the navigation, or the auth gate
  // lets the app stay open behind the sign-in screen. The same signOut() the
  // Profile button calls — one behaviour, no divergence.
  const handleSignOut = () => {
    setMenuOpen(false)
    signOut()
    go('signin')
  }

  return (
    <header
      style={{
        flex: 'none', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
        padding: '0 clamp(14px, 2vw, 22px)', minHeight: 54,
        background: C.white, borderBottom: `1px solid ${C.line}`,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
        <div
          style={{
            width: 26, height: 26, borderRadius: 7, background: C.g,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Icon name="ph-fill ph-shield-check" size={15} color={C.surface} />
        </div>
        <span style={{ fontSize: 14.5, fontWeight: 700, letterSpacing: '-.01em' }}>Civil Servant Protect</span>
      </div>

      {wide && (
        <>
          <div style={{ width: 1, height: 22, background: C.line }} />
          <span style={{ fontSize: 13, color: C.mut }}>{title}</span>
        </>
      )}

      <div style={{ flex: 1, minWidth: 0 }} />

      {sponsor && (
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 6, padding: '5px 11px', borderRadius: 99,
            background: C.gTint, border: '1px solid #D8E6DE',
          }}
        >
          <Icon name={sponsor.icon} size={13} color={C.g} />
          <span style={{ fontSize: 12, fontWeight: 600, color: C.gd }}>{sponsor.org}</span>
        </div>
      )}

      {/* Language is a real account setting, so it belongs in the product. */}
      <label style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
        <Icon name="ph ph-translate" size={16} color={C.mut} />
        <span className="sr-only">Language</span>
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
          style={{
            minHeight: 32, border: `1px solid ${C.line3}`, borderRadius: 8, background: C.white,
            color: C.ink, fontSize: 12.5, fontWeight: 600, padding: '4px 8px', cursor: 'pointer',
          }}
        >
          {LANGS.map(([code, name]) => (
            <option key={code} value={code}>{name}</option>
          ))}
        </select>
      </label>

      {/* The signed-in member. A button, not a label: it opens a menu with who
          is signed in and a working Sign out. The look is unchanged — initials
          circle, name and CSP-ID — only the interaction is new. */}
      <div ref={menuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', paddingLeft: 12, borderLeft: `1px solid ${C.line}` }}>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="Account menu"
          onClick={() => setMenuOpen((o) => !o)}
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: 4, border: 0,
            borderRadius: 8, background: 'transparent', cursor: 'pointer',
          }}
        >
          <div
            style={{
              width: 28, height: 28, borderRadius: '50%', background: C.hover,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 12, fontWeight: 600, color: C.mut,
            }}
          >
            {summary ? initialsOf(summary.member.fullName) : ''}
          </div>
          {wide && (
            <div style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, lineHeight: 1.2 }}>{summary?.member.fullName ?? ''}</span>
              <Mono size={9.5} color={C.faint}>{summary?.member.cspId ?? ''}</Mono>
            </div>
          )}
        </button>
        {menuOpen && (
          <div
            role="menu"
            style={{
              position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 50,
              minWidth: 220, padding: 6, background: C.white,
              border: `1px solid ${C.line}`, borderRadius: 10,
              boxShadow: '0 8px 24px rgba(0,0,0,.12)',
            }}
          >
            <div style={{ padding: '8px 10px', borderBottom: `1px solid ${C.line}` }}>
              <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3 }}>{summary?.member.fullName ?? ''}</div>
              <Mono size={10} color={C.faint}>{summary?.member.cspId ?? ''}</Mono>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={handleSignOut}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, width: '100%',
                minHeight: 40, padding: '8px 10px', border: 0, borderRadius: 8,
                background: 'transparent', color: C.clay,
                fontSize: 13.5, fontWeight: 600, cursor: 'pointer', textAlign: 'left',
              }}
            >
              <Icon name="ph ph-sign-out" size={16} />
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  )
}

/** Below 1024 the rail becomes a scrolling row of labelled tabs. */
function TabRail() {
  const { screen, go } = useWeb()
  const items = WNAV.filter((n) => APP_SCREENS.includes(n.id))

  return (
    <nav
      aria-label="Sections"
      style={{
        flex: 'none', display: 'flex', gap: 4, overflowX: 'auto',
        padding: '8px 12px', background: C.white, borderBottom: `1px solid ${C.line}`,
      }}
    >
      {items.map((it) => {
        const on = screen === it.id
        return (
          <button
            key={it.id}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => go(it.id)}
            style={{
              flex: 'none', display: 'flex', alignItems: 'center', gap: 7, minHeight: 44,
              padding: '0 13px', border: 0, borderRadius: 99, cursor: 'pointer',
              background: on ? C.gTint : 'transparent',
              color: on ? C.gd : C.mut,
              fontSize: 13.5, fontWeight: on ? 600 : 500, whiteSpace: 'nowrap',
            }}
          >
            <Icon name={it.icon} size={16} color={on ? C.g : C.faint} />
            {it.label}
          </button>
        )
      })}
    </nav>
  )
}

function SideNav() {
  const { screen, go } = useWeb()

  return (
    <nav
      aria-label="Main"
      style={{
        flex: 'none', width: 218, background: C.white, borderRight: `1px solid ${C.line}`,
        display: 'flex', flexDirection: 'column', padding: '14px 12px', gap: 11,
      }}
    >
      {APP_GROUPS.map((group) => (
        <div key={group} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Mono size={9} color={C.faint} style={{ letterSpacing: '.12em', padding: '0 10px 4px', display: 'block' }}>
            {group}
          </Mono>
          {WNAV.filter((n) => n.group === group).map((it) => {
            const on = screen === it.id
            return (
              <button
                key={it.id}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => go(it.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left',
                  minHeight: 40, padding: '8px 10px', border: 0, borderRadius: 8,
                  background: on ? C.gTint : 'transparent',
                  color: on ? C.gd : C.mut,
                  fontSize: 13.5, fontWeight: on ? 600 : 500, cursor: 'pointer',
                }}
              >
                <Icon name={it.icon} size={16} color={on ? C.g : C.faint} />
                <span style={{ flex: 1, minWidth: 0 }}>{it.label}</span>
                {it.id === 'benes' && <Mono size={9} color={C.clay} weight={600}>1</Mono>}
              </button>
            )
          })}
        </div>
      ))}

      <div style={{ flex: 1 }} />
      <div style={{ padding: 11, borderRadius: 9, background: C.gTint, border: '1px solid #D8E6DE' }}>
        <Kicker size={9} color={C.g}>SESSION</Kicker>
        <div style={{ fontSize: 11.5, lineHeight: 1.5, color: C.gd, marginTop: 4 }}>
          Your session ends after one hour. Built for shared machines.
        </div>
      </div>
    </nav>
  )
}
