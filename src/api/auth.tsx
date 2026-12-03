import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ApiError } from './client'
import { clearStoredJoining } from './joiningStore'
import { beginSignOut, configFromEnv, revokeRefreshToken, type OidcResult } from './oidc'
import { useApi } from './provider'
import { keys } from './queries'
import type {
  Consented, ConsentPreview, Enrolled, JoiningChallenge, JoiningResolved, Session, Tier,
} from './types'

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
 * API-only: with no API configured every step below fails visibly instead of
 * pretending to succeed, because a joining flow that pretends to enrol a
 * member is worse than one that refuses to start.
 */

interface AuthState {
  /** True once a session token is held. */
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
  /** Console: hand over the tokens the authorization server issued. */
  adoptConsoleToken: (result: OidcResult) => void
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
   * Session permissions only: with no session nothing is permitted, so a
   * console that offers a button the API then refuses cannot happen.
   */
  can: (permission: string) => boolean
}

const Ctx = createContext<(AuthState & AuthActions) | null>(null)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { api, live, expiries } = useApi()
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  // Seeded from the client rather than false, so a member who reloaded lands
  // back in the app on a session that is still alive. The member token is
  // kept in this tab's sessionStorage, so after a reload this is true and
  // the session query re-validates it with the server; an expired token is
  // cleared on the server's 401 and the member signs in again. On the
  // console the store is memory, so this is false after a reload and the
  // officer signs in again — which is the intent.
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
      if (!api) { setError('No API configured. The service is not reachable.'); throw new Error('No API configured. The service is not reachable.') }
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
    (result: OidcResult) => {
      // The whole set: the access token for API calls, the refresh token
      // sign-out revokes, and the ID token sign-out hands back as the logout
      // hint. Until this change only the access token was kept, and the
      // refresh token was dropped on the floor — nothing retained could
      // resurrect the session, but nothing could end the server session
      // either, because the ID token was gone with it.
      api?.adopt(result)
      setHasToken(true)
      void queryClient.invalidateQueries()
    },
    [api, queryClient],
  )

  const signOut = useCallback(() => {
    // The tokens go first: the console half below reads the ID token and the
    // refresh token out of the store before they are gone.
    const held = api?.heldTokens() ?? null
    api?.signOut()
    setHasToken(false)
    // A stored joining is a resume for the person who just left. On a shared
    // machine the next person must not pick up somebody else's enrolment.
    clearStoredJoining()
    // Nothing cached survives. On a shared office machine the next person must
    // not see the last one's roster.
    queryClient.clear()
    // A console session holds an ID token; a member verification session
    // never does (the member store drops everything but the access token),
    // so this branch is console-only and the member sign-out above is
    // already complete at this point.
    if (held?.idToken) {
      const { idToken, refreshToken } = held
      void endConsoleSession({ idToken, refreshToken })
    }
  }, [api, queryClient])

  const can = useCallback(
    (permission: string) => session?.permissions.includes(permission) ?? false,
    [live, session],
  )

  const value = useMemo<AuthState & AuthActions>(
    () => ({
      signedIn: hasToken,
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
 * End a console session at the authorization server, after the local tokens
 * are already gone.
 *
 * Signing out locally was never enough: the authorization server keeps its
 * own session in a cookie, and the next authorize request was approved
 * without a password — signing in again logged straight back in. So this
 * revokes the refresh token first (the server's logout ends the session but
 * does not revoke tokens, and a live refresh token could mint a new access
 * token after the session ended), then drives the browser through the
 * server's RP-initiated logout, which invalidates the server session and
 * sends the browser back to /console. The next sign-in is a fresh authorize
 * request with no server session behind it, and the password is demanded
 * again.
 *
 * Best effort throughout, and local-first: a revocation or logout that fails
 * is logged, never thrown — the officer is already signed out locally, and a
 * failed server logout must not sign them back in. When the server cannot be
 * reached at all, its session lives until it expires on its own.
 */
async function endConsoleSession(held: { idToken: string; refreshToken?: string }): Promise<void> {
  const config = configFromEnv()
  if (!config) {
    // eslint-disable-next-line no-console
    console.error(
      '[csp] console sign-out could not reach the sign-in service: no issuer configured; signed out locally only',
    )
    return
  }
  if (held.refreshToken) {
    const revoked = await revokeRefreshToken(config, held.refreshToken)
    if (!revoked) {
      // eslint-disable-next-line no-console
      console.error(
        '[csp] console sign-out could not revoke the refresh token; it was dropped locally and expires on its own',
      )
    }
  }
  const navigated = await beginSignOut(config, held.idToken)
  if (!navigated) {
    // eslint-disable-next-line no-console
    console.error(
      '[csp] console sign-out could not reach the sign-in service; signed out locally only — the server session may still be live until it expires',
    )
  }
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

