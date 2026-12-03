import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/auth'
import { PageSub, PageTitle } from '../../components/surface'

/** While the session is still loading: no nav, no screen, nothing that
    flashes into something else a beat later. The session is one fast read
    and is usually cached, so this is brief. */
export function ConsoleLoading() {
  return (
    <div
      style={{
        minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#F7F6F2', padding: 24,
      }}
    >
      <div style={{ fontSize: 13.5, color: '#6B7280' }}>Loading…</div>
    </div>
  )
}

/**
 * The state for a route the signed-in role cannot use.
 *
 * A route guard, not an error page: the screen is refused before any of its
 * queries fire, so there is no wall of "not live" panels behind this — and
 * the officer is told who they are signed in as, which is usually the
 * explanation (the wrong account, or the wrong console). `homeTo` is the
 * screen that role should be on instead.
 */
export function RoleNotAvailable({
  screenLabel,
  homeLabel,
  homeTo,
}: {
  screenLabel: string
  homeLabel: string
  homeTo: string
}) {
  const { session } = useAuth()
  const nav = useNavigate()
  return (
    <>
      <PageTitle>Not available for your role</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 620 }}>
        {screenLabel} is not something your role can open
        {session
          ? ` — you are signed in as ${session.name ?? 'this account'} (${session.roleLabel}).`
          : '.'}{' '}
        Nothing was loaded for it, so there is no half-filled screen behind this message.
      </PageSub>
      <button
        type="button"
        className="btn btn-md btn-primary"
        style={{ height: 46, padding: '0 20px', marginTop: 18, gap: 8 }}
        onClick={() => nav(homeTo)}
      >
        {homeLabel}
      </button>
    </>
  )
}
