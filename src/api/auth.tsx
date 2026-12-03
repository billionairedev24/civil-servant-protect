import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ApiError } from './client'
import { useApi } from './provider'
import { keys } from './queries'
import type {
  Consented, ConsentPreview, Enrolled, JoiningChallenge, JoiningResolved, Session, Tier,
} from './types'
import { MEMBER_STATE, SOURCE_PROFILE, TIER_CODES, TIER_NAMES } from '../data/member'

/**
 * Verification, not sign-in.
 *
 * A member never has an account. They identify (NIN or service number),
 * confirm the record the source returns, verify a code sent to the phone on
 * that record, and hold a short-lived session — minutes, bound to that one
 * member, no refresh token (Appendix B.1). The same three steps open a fresh
 * session for a member who is already enrolled; the consent and enrolment
 * steps are the joining-only part.
 *
 * A finance officer is a different kind of person and signs in a different
 * way, through the authorization server — see SecurityConfig on the server,
 * which splits the same way. Forcing either through the other's mechanism
 * makes it worse for them.
 *
 * On fixtures (`VITE_API_URL` unset) none of this runs: `signedIn` is true, the
 * screens render their fixtures, and the demo needs no backend. That is what
 * keeps the design reviewable and the phase-4 tests runnable without Postgres.
 */

interface AuthState {
  /** Fixtures count as signed in — there is nothing to sign in to. */
  signedIn: boolean
  session: Session | null
  loading: boolean
  /** Set after a wrong code or a refused step; cleared on the next try. */
  error: string | null
}

interface AuthActions {
  /** Steps 1 and 2: identify and resolve. Returns the matched record. */
  identify: (identifier: string) => Promise<JoiningResolved>
  /** Step 3, first half: ask for a code. Returns the challenge to hold on to. */
  sendJoiningCode: (joiningId: string) => Promise<JoiningChallenge>
  /** Step 3, second half. Resolves true when the code was right. */
  verifyJoiningCode: (joiningId: string, challengeId: string, code: string) => Promise<boolean>
  /** Step 4, read: tiers, take-home, the record. */
  fetchConsentPreview: (joiningId: string) => Promise<ConsentPreview>
  /** Step 4, write: confirming it writes the NDPA consent record. */
  consent: (joiningId: string, tierId: Tier) => Promise<Consented>
  /** Step 5: enrol, on the back of the consent record just made. */
  enrolJoining: (joiningId: string, tierId: Tier, consentRecordId: string) => Promise<Enrolled>
  /** Decline the invitation. Recorded, not chased. */
  declineJoining: (joiningId: string) => Promise<boolean>
  /** The same two steps for a relative claiming on a member who has died. */
  requestKinCode: (cspId: string, msisdn: string) => Promise<{ challengeId: string; devCode?: string }>
  submitKinCode: (challengeId: string, code: string) => Promise<boolean>
  /** Console: hand over the token the authorization server issued. */
  adoptConsoleToken: (accessToken: string) => void
  signOut: () => void
  clearError: () => void
  /**
   * Whether this role may do something.
   *
   * Names a capability, never a role — `can('EXCEPTION_RESOLVE')`, not
   * `role === 'approver'`. The server's @PreAuthorize rules are written the same
   * way against the same strings, so the two cannot drift into a console that
   * offers a button the API then refuses.
   *
   * On fixtures everything is permitted: the demo has no session to ask, and a
   * design review should see every screen in its working state.
   */
  can: (permission: string) => boolean
}

const Ctx = createContext<(AuthState & AuthActions) | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { api, live, expiries } = useApi()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  // Seeded from the client rather than false, so a member who reloaded lands
  // back in the app on a session that is still in memory. A verification
  // session is not persisted anywhere, so after a reload this is false and
  // the member identifies again — which is the design, not a session lost by
  // accident. On the console the store is memory, so this is false after a
  // reload and the officer signs in again — which is the intent.
  const [hasToken, setHasToken] = useState(() => api?.hasSession() ?? false)

  // The client clears its own tokens when a session ends. Without this the
  // shell would keep rendering an app whose every request 401s.
  useEffect(() => {
    if (expiries > 0) setHasToken(false)
  }, [expiries])

  /**
   * Who the caller is, according to the server.
   *
   * Only asked once there is a token — otherwise it is a guaranteed 401 on every
   * cold load, which fills the console with noise and teaches people to ignore
   * it.
   */
  const { data: session, isLoading } = useQuery({
    queryKey: keys.session(),
    queryFn: () => api!.session(),
    enabled: live && hasToken,
    staleTime: 5 * 60_000,
    retry: false,
  })

  const identify = useCallback(
    async (identifier: string) => {
      setError(null)
      if (!api) return fixtureResolved()
      try {
        return await api.identify(identifier)
      } catch (e) {
        setError(messageFor(e))
        throw e
      }
    },
    [api],
  )

  const sendJoiningCode = useCallback(
    async (joiningId: string) => {
      setError(null)
      if (!api) return { challengeId: 'fixture', expiresIn: 300, devCode: '000000' }
      try {
        return await api.sendJoiningCode(joiningId)
      } catch (e) {
        setError(messageFor(e))
        throw e
      }
    },
    [api],
  )

  const verifyJoiningCode = useCallback(
    async (joiningId: string, challengeId: string, code: string) => {
      setError(null)
      if (!api) {
        setHasToken(true)
        return true
      }
      try {
        await api.verifyJoiningCode(joiningId, challengeId, code)
        setHasToken(true)
        // The session query is enabled by hasToken, so it runs on the next
        // render; everything else waits for a token that now exists.
        await queryClient.invalidateQueries()
        return true
      } catch (e) {
        setError(messageFor(e))
        return false
      }
    },
    [api, queryClient],
  )

  const fetchConsentPreview = useCallback(
    async (joiningId: string) => {
      setError(null)
      if (!api) return fixturePreview()
      try {
        return await api.consentPreview(joiningId)
      } catch (e) {
        setError(messageFor(e))
        throw e
      }
    },
    [api],
  )

  const consent = useCallback(
    async (joiningId: string, tierId: Tier) => {
      setError(null)
      if (!api) return fixtureConsented(tierId)
      try {
        return await api.consent(joiningId, tierId)
      } catch (e) {
        setError(messageFor(e))
        throw e
      }
    },
    [api],
  )

  const enrolJoining = useCallback(
    async (joiningId: string, tierId: Tier, consentRecordId: string) => {
      setError(null)
      if (!api) return fixtureEnrolled(tierId)
      try {
        return await api.enrolJoining(joiningId, tierId, consentRecordId)
      } catch (e) {
        setError(messageFor(e))
        throw e
      }
    },
    [api],
  )

  const declineJoining = useCallback(
    async (joiningId: string) => {
      setError(null)
      if (!api) return true
      try {
        await api.declineJoining(joiningId)
        return true
      } catch (e) {
        setError(messageFor(e))
        return false
      }
    },
    [api],
  )

  /**
   * The same two steps for a relative, against the other pair of endpoints.
   *
   * Written out rather than folded into the member flow with a flag, because
   * they authenticate different people against different facts and end in
   * sessions that see different things. A branch inside one function is how the
   * wrong session gets issued.
   */
  const requestKinCode = useCallback(
    async (cspId: string, msisdn: string) => {
      setError(null)
      if (!api) return { challengeId: 'fixture' }
      try {
        const challenge = await api.requestKinOtp(cspId, msisdn)
        return { challengeId: challenge.challengeId, devCode: challenge.devCode }
      } catch (e) {
        setError(messageFor(e))
        throw e
      }
    },
    [api],
  )

  const submitKinCode = useCallback(
    async (challengeId: string, code: string) => {
      setError(null)
      if (!api) return true
      try {
        await api.verifyKinOtp(challengeId, code)
        setHasToken(true)
        await queryClient.invalidateQueries()
        return true
      } catch (e) {
        setError(messageFor(e))
        return false
      }
    },
    [api, queryClient],
  )

  const adoptConsoleToken = useCallback(
    (accessToken: string) => {
      api?.adopt(accessToken)
      setHasToken(true)
      void queryClient.invalidateQueries()
    },
    [api, queryClient],
  )

  const signOut = useCallback(() => {
    api?.signOut()
    setHasToken(false)
    // Nothing cached survives. On a shared office machine the next person must
    // not see the last one's roster.
    queryClient.clear()
  }, [api, queryClient])

  const can = useCallback(
    (permission: string) => !live || (session?.permissions.includes(permission) ?? false),
    [live, session],
  )

  const value = useMemo<AuthState & AuthActions>(
    () => ({
      signedIn: !live || hasToken,
      session: session ?? null,
      loading: live && hasToken && isLoading,
      error,
      identify,
      sendJoiningCode,
      verifyJoiningCode,
      fetchConsentPreview,
      consent,
      enrolJoining,
      declineJoining,
      requestKinCode,
      submitKinCode,
      adoptConsoleToken,
      signOut,
      clearError: () => setError(null),
      can,
    }),
    [
      live, hasToken, session, isLoading, error, identify, sendJoiningCode,
      verifyJoiningCode, fetchConsentPreview, consent, enrolJoining, declineJoining,
      requestKinCode, submitKinCode, adoptConsoleToken, signOut, can,
    ],
  )

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthState & AuthActions {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}

/**
 * The server's message, not a generic one.
 *
 * "Wrong code. 2 attempt(s) left" tells someone what to do next; "Request failed"
 * tells them to give up. The server writes these deliberately — see ApiException.
 */
function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message.includes('fetch')) {
    return 'We could not reach the service. Check your connection and try again.'
  }
  return 'Something went wrong. Try again.'
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

/** The seeded member, invited — so the demo walks the whole joining flow. */
function fixtureResolved(): JoiningResolved {
  return {
    joiningId: 'fixture',
    memberId: 'fixture-member',
    fullName: SOURCE_PROFILE.fullName,
    mda: SOURCE_PROFILE.ministry,
    grade: SOURCE_PROFILE.grade,
    maskedPhone: SOURCE_PROFILE.phoneMasked,
    needsReview: false,
    reviewReason: null,
    status: 'invited',
    cspId: null,
  }
}

/**
 * The four tiers, in the seeded figures — the same numbers the tiers table
 * holds. Gross pay is the fixture's ₦318,400, so take-home is gross less the
 * contribution; the recommended tier is Standard, as the server recommends
 * for GL 12.
 */
function fixturePreview(): ConsentPreview {
  const gross = 31_840_000
  const contributions = [150_000, 250_000, 400_000, 600_000]
  const benefits = [200_000_000, 500_000_000, 1_000_000_000, 2_000_000_000]
  return {
    fullName: SOURCE_PROFILE.fullName,
    mda: SOURCE_PROFILE.ministry,
    grade: SOURCE_PROFILE.grade,
    grossPayMonthlyMinor: gross,
    source: 'IPPIS',
    recommendedTierId: 'standard',
    tiers: TIER_CODES.map((tierId, i) => ({
      tierId,
      name: TIER_NAMES[i],
      contributionMinor: contributions[i],
      benefitMinor: benefits[i],
      takeHomeMinor: gross - contributions[i],
      recommended: tierId === 'standard',
    })),
  }
}

function fixtureConsented(tierId: Tier): Consented {
  const i = TIER_CODES.indexOf(tierId)
  return {
    consentRecordId: 'fixture-consent',
    tierId,
    contributionMinor: [150_000, 250_000, 400_000, 600_000][i],
    benefitMinor: [200_000_000, 500_000_000, 1_000_000_000, 2_000_000_000][i],
  }
}

function fixtureEnrolled(tierId: Tier): Enrolled {
  const i = TIER_CODES.indexOf(tierId)
  return {
    memberId: 'fixture-member',
    cspId: MEMBER_STATE.cspId,
    tier: tierId,
    contributionMinor: [150_000, 250_000, 400_000, 600_000][i],
    memberSince: '2026-12-01',
    mandateId: 'fixture-mandate',
    beneficiariesNamed: false,
  }
}
