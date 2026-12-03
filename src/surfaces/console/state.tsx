import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useSponsorDashboard } from '../../api/queries'
import { sponsorFromDashboard, type Sponsor, type SponsorId } from '../../api/sponsor'
import { CONSOLE_PROFILE, type ConsoleProfile } from './data'
import type { ConsoleScreen } from './nav'

interface ConsoleStateShape {
  /** Harness: the payroll return file has not arrived. */
  late: boolean
  format: number
  tier: number
  /** Reconciliation filter chip. */
  filter: number
  /** Roster filter chip. */
  rfilter: number
  period: number
}

const INITIAL: ConsoleStateShape = {
  late: false,
  format: 0,
  tier: 1,
  filter: 0,
  rfilter: 0,
  period: 1,
}

export interface ConsoleCtx extends ConsoleStateShape {
  /** Owned by the router. */
  screen: ConsoleScreen
  /** Null until the dashboard loads — the sponsor comes from the API. */
  sponsor: Sponsor | null
  profile: ConsoleProfile
  set: (patch: Partial<ConsoleStateShape>) => void
  go: (screen: ConsoleScreen) => void
}

const Ctx = createContext<ConsoleCtx | null>(null)

export function useConsole(): ConsoleCtx {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useConsole must be used inside <ConsoleStateProvider>')
  return ctx
}

export function ConsoleStateProvider({
  sponsorId,
  screen,
  navigate,
  demo,
  children,
}: {
  sponsorId: SponsorId
  screen: ConsoleScreen
  navigate: (screen: ConsoleScreen) => void
  /** Scenario flags from `?demo=`; there is no in-product toggle for these. */
  demo?: { late: boolean; offline: boolean; sun: boolean }
  children: React.ReactNode
}) {
  const [state, setState] = useState<ConsoleStateShape>({ ...INITIAL, late: demo?.late ?? false })
  const { data: dash } = useSponsorDashboard()

  const set = useCallback((patch: Partial<ConsoleStateShape>) => setState((s) => ({ ...s, ...patch })), [])
  const go = navigate

  const value = useMemo<ConsoleCtx>(() => {
    return {
      ...state,
      screen,
      sponsor: dash ? sponsorFromDashboard(dash.sponsor) : null,
      profile: CONSOLE_PROFILE[sponsorId],
      set,
      go,
    }
  }, [state, screen, sponsorId, dash, set, go])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
