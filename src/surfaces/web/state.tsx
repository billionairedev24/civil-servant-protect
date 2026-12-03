import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import type { Lang, Strings } from '../../i18n'
import { useT } from '../../i18n'
import { useAuth } from '../../api/auth'
import { useSummary } from '../../api/queries'
import { sponsorFromSummary, type Sponsor, type SponsorId } from '../../api/sponsor'
import type { WebScreen } from './nav'

interface WebStateShape {
  tier: number
  clStep: number
  cl: number[]
  /** Contributions ledger filter chip. */
  filter: number
  late: boolean
}

const INITIAL: WebStateShape = {
  tier: 1,
  clStep: 0,
  cl: [0, 0],
  filter: 0,
  late: false,
}

export interface WebCtx extends WebStateShape {
  /** Owned by the router. */
  screen: WebScreen
  t: Strings
  lang: Lang
  setLang: (l: Lang) => void
  /** Null until the member summary loads — the sponsor comes from the API. */
  sponsor: Sponsor | null
  set: (patch: Partial<WebStateShape>) => void
  go: (screen: WebScreen) => void
}

const Ctx = createContext<WebCtx | null>(null)

export function useWeb(): WebCtx {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useWeb must be used inside <WebStateProvider>')
  return ctx
}

export function WebStateProvider({
  lang,
  setLang,
  screen,
  navigate,
  demo,
  children,
}: {
  lang: Lang
  setLang: (l: Lang) => void
  /** The fixed sponsor this surface serves; the sponsor object itself now comes from the summary. */
  sponsorId: SponsorId
  screen: WebScreen
  navigate: (screen: WebScreen) => void
  /** Scenario flags from `?demo=`; there is no in-product toggle for these. */
  demo?: { late: boolean; offline: boolean; sun: boolean }
  children: React.ReactNode
}) {
  const [state, setState] = useState<WebStateShape>({ ...INITIAL, late: demo?.late ?? false })
  const t = useT()
  // This provider wraps every screen, including the public sign-in page, so
  // the summary must wait for a session: fetching it signed out is a
  // no-token request that 401s, and before the client fix that 401 cleared
  // a token written while the request was in flight. On fixtures `signedIn`
  // is always true, so a design review still opens any page directly.
  const { signedIn } = useAuth()
  const { data: summary } = useSummary(signedIn)

  const set = useCallback((patch: Partial<WebStateShape>) => setState((s) => ({ ...s, ...patch })), [])
  const go = navigate

  const value = useMemo<WebCtx>(
    () => ({
      ...state,
      screen,
      t,
      lang,
      setLang,
      sponsor: summary ? sponsorFromSummary(summary.sponsor) : null,
      set,
      go,
    }),
    [state, screen, t, lang, setLang, summary, set, go],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
