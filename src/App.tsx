import { useCallback, useMemo } from 'react'
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import { AuthProvider } from './api/auth'
import { ApiProvider } from './api/provider'
import { LangProvider, type Lang } from './i18n'
import type { SponsorId } from './api/sponsor'
import { MemberMobileApp } from './surfaces/phone/MemberMobileApp'
import { MemberWebApp } from './surfaces/web/MemberWebApp'
import { SponsorConsoleApp } from './surfaces/console/SponsorConsoleApp'
import { DemoOutboxPage } from './surfaces/console/screens/Outbox'
import { SchemeAdminApp } from './surfaces/admin/SchemeAdminApp'

const LANGS: Lang[] = ['en', 'ha', 'yo', 'ig', 'pcm']
/**
 * The sponsor is fixed: federal, from the member's source record (§1 —
 * federal first). There is no rail switcher and no rail query parameter; the
 * demo used to switch sponsors that way, which let any screen pretend to be
 * a different MDA.
 */
const SPONSOR_ID: SponsorId = 'federal'

/**
 * Four applications, four route trees.
 *
 *   /         member web — a desk browser, responsive down to 360
 *   /m        member app — mobile-first; the native Android build's web twin
 *   /console  HR console (§8.7) — one MDA's own work, desktop-first
 *   /admin    scheme admin console (§8.8) — the whole scheme, all MDAs
 *
 * Until there is a backend, the member's language comes from the query
 * string rather than a session: `/?lang=ha`.
 */
export function App() {
  const [params, setParams] = useSearchParams()

  const lang = (LANGS.includes(params.get('lang') as Lang) ? params.get('lang') : 'en') as Lang

  const setParam = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(params)
      next.set(key, value)
      setParams(next, { replace: true })
    },
    [params, setParams],
  )

  const setLang = useCallback((l: Lang) => setParam('lang', l), [setParam])

  /** Scenario flags the screens read, e.g. `?demo=late,offline`. */
  const demo = useMemo(() => {
    const flags = new Set((params.get('demo') ?? '').split(',').filter(Boolean))
    return { late: flags.has('late'), offline: flags.has('offline'), sun: flags.has('sun') }
  }, [params])

  const shared = { lang, setLang, sponsorId: SPONSOR_ID, demo }

  return (
    <LangProvider lang={lang}>
      <ApiProvider>
        <AuthProvider>
          <Routes>
          <Route path="/m" element={<MemberMobileApp {...shared} />} />
          <Route path="/m/:screen" element={<MemberMobileApp {...shared} />} />
          <Route path="/console/*" element={<SponsorConsoleApp sponsorId={SPONSOR_ID} demo={demo} />} />
          <Route path="/admin/*" element={<SchemeAdminApp demo={demo} />} />
          {/*
           * The designed demo outbox (§4.6): a separate demo route, opened in a
           * second tab so the demoer can keep it on the side while driving the
           * console. It takes no session — console tokens live in memory in
           * their own tab — and the endpoint behind it is double-gated
           * server-side, so where the gates are closed this page says so.
           */}
          <Route path="/demo/outbox" element={<DemoOutboxPage />} />
          <Route path="/*" element={<MemberWebApp {...shared} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </AuthProvider>
      </ApiProvider>
    </LangProvider>
  )
}
