import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../api/auth'
import { useSponsorDashboard, useSponsors } from '../../api/queries'
import { sponsorFromDashboard, type Sponsor, type SponsorId } from '../../api/sponsor'
import type { SponsorSummary } from '../../api/types'
import { fill, useT } from '../../i18n'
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
  /** Active MDA UUID in the workspace. Empty string until loaded. */
  activeSponsorId: string
  /** Participating MDAs this officer may work on. */
  sponsors: SponsorSummary[]
  /** True when the signed-in user is CSP back-office staff operating across MDAs. */
  isBackOffice: boolean
  selectSponsor: (sponsorId: string) => void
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The working ministry, remembered across sign-out (workflow proposal,
 * change 3).
 *
 * The choice used to live only in memory and in the `?mda=` address, and
 * signing out wiped both — so an officer always landed back on the first
 * ministry alphabetically, whatever they were working on. The address still
 * wins when it names a ministry (a pasted link must open what it points
 * at); otherwise the last ministry picked is read back from local storage.
 * Only the ministry choice is stored here — officer tokens stay in memory,
 * and sign-out still ends the session.
 */
const WORKING_MDA_KEY = 'csp.console.workingMda'

function initialMdaParam(): string | null {
  if (typeof window === 'undefined') return null
  const param = new URLSearchParams(window.location.search).get('mda')
  if (param && UUID_RE.test(param)) return param
  try {
    const stored = window.localStorage.getItem(WORKING_MDA_KEY)
    return stored && UUID_RE.test(stored) ? stored : null
  } catch {
    // Private mode, or storage refused: the pick just does not survive.
    return null
  }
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
  const { session, can } = useAuth()
  const t = useT()
  const [state, setState] = useState<ConsoleStateShape>({ ...INITIAL, late: demo?.late ?? false })
  const [pickedSponsorId, setPickedSponsorId] = useState<string | null>(initialMdaParam)

  const { data: sponsorList } = useSponsors()
  const sponsors = sponsorList?.sponsors ?? []
  const isBackOffice = session != null && session.sponsorId == null && can('SPONSOR_READ')

  // Remember the pick, so the next sign-in lands where the work was.
  useEffect(() => {
    if (!pickedSponsorId) return
    try {
      window.localStorage.setItem(WORKING_MDA_KEY, pickedSponsorId)
    } catch {
      // Private mode, or storage refused: the pick just does not survive.
    }
  }, [pickedSponsorId])

  const activeSponsorId = useMemo(() => {
    if (session?.sponsorId) return session.sponsorId
    if (pickedSponsorId && sponsors.some((s) => s.id === pickedSponsorId)) return pickedSponsorId
    return sponsors[0]?.id ?? ''
  }, [session?.sponsorId, pickedSponsorId, sponsors])

  const { data: dash } = useSponsorDashboard(activeSponsorId || undefined)

  const selectSponsor = useCallback(
    (nextId: string) => {
      if (session?.sponsorId) return
      setPickedSponsorId(nextId)
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href)
        url.searchParams.set('mda', nextId)
        window.history.replaceState({}, '', url.pathname + url.search)
      }
    },
    [session?.sponsorId],
  )

  const set = useCallback((patch: Partial<ConsoleStateShape>) => setState((s) => ({ ...s, ...patch })), [])
  const go = navigate

  const value = useMemo<ConsoleCtx>(() => {
    const baseProfile = CONSOLE_PROFILE[sponsorId]
    const resolvedSponsor = dash ? sponsorFromDashboard(dash.sponsor) : null
    const profile: ConsoleProfile = resolvedSponsor
      ? {
          ...baseProfile,
          code: resolvedSponsor.rail,
          codeNote: fill(t.con_data_codenote, { code: resolvedSponsor.rail, org: resolvedSponsor.org }),
          note: t.con_data_profile_note,
          chase: t.con_data_profile_chase,
        }
      : {
          ...baseProfile,
          codeNote: t.con_data_codenote_generic,
          note: t.con_data_profile_note,
          chase: t.con_data_profile_chase,
        }
    return {
      ...state,
      screen,
      sponsor: resolvedSponsor,
      activeSponsorId: activeSponsorId || dash?.sponsor.id || '',
      sponsors,
      isBackOffice,
      selectSponsor,
      profile,
      set,
      go,
    }
  }, [state, screen, sponsorId, dash, activeSponsorId, sponsors, isBackOffice, selectSponsor, set, go, t])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
