import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../api/auth'
import { PageSub, PageTitle } from '../../components/surface'
import { Spinner } from '../../components/Spinner'
import { fill, useT } from '../../i18n'

/** While the session is still loading: no nav, no screen, nothing that
    flashes into something else a beat later. The session is one fast read
    and is usually cached, so this is brief. The spinner is the shared one —
    see `components/Spinner.tsx` — not a second loader invented here. */
export function ConsoleLoading({ label }: { label?: string }) {
  const t = useT()
  return (
    <div
      role="status"
      style={{
        minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#F7F6F2', padding: 24,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, color: '#6B7280' }}>
        <Spinner size={17} color="#6B7280" />
        {label ?? t.loading}
      </div>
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
  const t = useT()
  const nav = useNavigate()
  return (
    <>
      <PageTitle>{t.con_rolegate_title}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 620 }}>
        {session
          ? fill(t.con_rolegate_body, {
              screen: screenLabel,
              name: session.name ?? t.con_rolegate_this_account,
              role: session.roleLabel,
            })
          : fill(t.con_rolegate_body_anon, { screen: screenLabel })}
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
