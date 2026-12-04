import { useCallback, useEffect, useMemo } from 'react'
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
 * The member's language, kept across loads.
 *
 * The `?lang=` query parameter still wins when it is present — a link in a
 * language is a choice — but a bare `/` load used to reset to English. The
 * last language is now also kept in localStorage, so a reload, a new tab or
 * a return visit keeps it; the parameter is written back to storage whenever
 * it changes the language, so a shared `?lang=ha` link sticks too.
 */
const LANG_STORAGE_KEY = 'csp-lang'

function readStoredLang(): Lang | null {
  try {
    const stored = localStorage.getItem(LANG_STORAGE_KEY)
    return stored !== null && (LANGS as readonly string[]).includes(stored) ? (stored as Lang) : null
  } catch {
    // Private mode and blocked storage are not a reason to fail the load.
    return null
  }
}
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
 * string (`/?lang=ha`) with localStorage as the fallback for a bare load,
 * rather than a session.
 */
export function App() {
  const [params, setParams] = useSearchParams()

  const lang = (LANGS.includes(params.get('lang') as Lang)
    ? params.get('lang')
    : (readStoredLang() ?? 'en')) as Lang

  useEffect(() => {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang)
    } catch {
      // See readStoredLang.
    }
  }, [lang])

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
          <Route path="/console/*" element={<SponsorConsoleApp sponsorId={SPONSOR_ID} demo={demo} lang={lang} setLang={setLang} />} />
          <Route path="/admin/*" element={<SchemeAdminApp demo={demo} lang={lang} setLang={setLang} />} />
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
