import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { Spinner } from '../../components/Spinner'
import { useAuth } from '../../api/auth'
import { friendly } from '../../api/problems'
import { useApi } from '../../api/provider'
import { beginSignIn, completeSignIn, configFromEnv } from '../../api/oidc'
import { useT } from '../../i18n'
import { C } from '../../theme/tokens'
import { ConsoleLoading } from './RoleGate'

/**
 * The console's front door — which is the authorization server's sign-in
 * page, not a card in this app.
 *
 * There used to be a card here with a "Continue to sign in" button: an
 * intermediate screen before the actual sign-in form, which the officer
 * then saw again after signing in, while the code exchange ran. Both
 * sightings are gone. When nobody is signed in, this component sends the
 * browser straight to the sign-in page — the server-rendered /login with
 * the username and password fields — and while that redirect is in flight,
 * or while the code exchange runs on the way back, the officer sees a
 * spinner, never a card. A spinner is the correct intermediate state; the
 * card was not a step in signing in, only a door in front of the door.
 *
 * What the card carried that still matters lives on the sign-in page
 * itself now: the member-direction note and the session-timeout note are
 * small print on the server's /login (see AuthServerLoginController), and
 * "Forgot password?" is a link on that page back here with ?forgot=1.
 *
 * The authorization server, not a form in this app, holds the console
 * accounts and their roles. The sign-in itself is unchanged: OIDC
 * authorization code with PKCE, `prompt=login` on every attempt, and the
 * server-side PromptLoginReauthenticationFilter behind it.
 */
export function ConsoleSignIn() {
  const t = useT()
  const { live } = useApi()
  const { adoptConsoleToken } = useAuth()
  const nav = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  /*
   * The forgot-password form lives here, not on the authorization server's
   * own sign-in page: the server's page is plain HTML with no session and no
   * API client, while this component already has both — and it is the same
   * form for the console and the scheme admin console, so one form covers
   * both sign-ins. The server's page links here with ?forgot=1, which is
   * also what an officer lands on when they follow that link.
   */
  const [forgot, setForgot] = useState(() => searchParams.get('forgot') === '1')
  const showSignIn = () => {
    setForgot(false)
    const next = new URLSearchParams(searchParams)
    next.delete('forgot')
    setSearchParams(next, { replace: true })
  }
  // Memoised: configFromEnv() builds a fresh object every call, and an object
  // in a dependency array is a new dependency every render.
  const config = useMemo(configFromEnv, [])

  // The redirect back from the authorization server carries a code (or an
  // error). Anything else — including a plain visit to /console/signed-in
  // with no code — is not a callback, and falls through to a fresh sign-in
  // below rather than stranding the officer.
  const isCallback =
    searchParams.get('code') !== null || searchParams.get('error') !== null

  /*
   * Handle the redirect back from the authorization server, if this is one.
   *
   * Exactly once. The exchange consumes the PKCE verifier and the server honours
   * an authorization code a single time, so a second run finds neither and
   * reports a failed sign-in to someone who signed in perfectly well. React's
   * StrictMode double-invokes effects in development precisely to surface this.
   *
   * While the exchange runs the officer sees a spinner, not the old card:
   * the card flashing up here, after a successful password login, is the
   * "shows this page again before showing the backend" the officers
   * reported.
   */
  const exchanged = useRef(false)
  useEffect(() => {
    if (!config || !isCallback || exchanged.current) return
    exchanged.current = true
    completeSignIn(config)
      .then((result) => {
        if (!result) {
          // No code to exchange after all: start a fresh sign-in.
          void start()
          return
        }
        adoptConsoleToken(result)
        // Off the callback URL. Leaving an officer on /console/signed-in means
        // a reload sends them back through a sign-in they already completed,
        // and the address bar names a step rather than a place.
        nav('/console', { replace: true })
      })
      .catch((e: unknown) =>
        setError(friendly(e, t.con_signin_err_complete)))
  }, [config, isCallback, adoptConsoleToken, nav])

  /*
   * Straight to the sign-in page. No card, no button: the officer asked for
   * the console, and the sign-in form is the next thing they should see.
   * Runs once per arrival — including the return from the forgot form, which
   * is why the guard is keyed to the forgot/callback state rather than a
   * bare once-per-mount flag.
   */
  const lastStartKey = useRef('')
  useEffect(() => {
    if (!config || !live || forgot || isCallback) return
    const key = `${forgot}:${isCallback}`
    if (lastStartKey.current === key) return
    lastStartKey.current = key
    void start()
    // `start` is defined below; the effect only ever calls it, and the
    // exhaustive-deps rule would otherwise demand it in the array and
    // re-fire on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, live, forgot, isCallback])

  const start = async () => {
    if (!config) {
      /*
       * A deployment mistake, not something this officer did.
       *
       * This used to read "VITE_OIDC_ISSUER is unset — see SETUP.md", which
       * names a build variable and a file in a repository, tells somebody in a
       * secretariat nothing they can act on, and describes our deployment to
       * whoever is standing behind them. The detail belongs in the console log,
       * where the person who can fix it will look.
       */
      // eslint-disable-next-line no-console
      console.error('[csp] console sign-in is unconfigured: VITE_OIDC_ISSUER is unset')
      setError(t.con_signin_err_unavailable)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await beginSignIn(config)
    } catch (e) {
      setError(friendly(e, t.con_signin_err_start))
      setBusy(false)
    }
  }

  if (!live) return null

  if (forgot) return <ForgotPasswordForm onBack={showSignIn} />

  if (error) {
    return (
      <div
        style={{
          minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: C.paper, padding: 24,
        }}
      >
        <div
          style={{
            width: '100%', maxWidth: 420, background: C.white, borderRadius: 16,
            border: `1px solid ${C.line}`, padding: 32, textAlign: 'center',
          }}
        >
          <div
            role="alert"
            style={{
              display: 'flex', gap: 9, alignItems: 'flex-start', textAlign: 'left',
              padding: '12px 13px', border: `1px solid ${C.clayBorder2}`,
              borderRadius: 10, background: C.clayBg,
            }}
          >
            <Icon name="ph-fill ph-warning-circle" size={17} color={C.clay} />
            <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>{error}</span>
          </div>
          <button
            type="button"
            className="btn btn-lg btn-primary"
            style={{ width: '100%', marginTop: 22 }}
            disabled={busy}
            onClick={() => void start()}
          >
            {busy && <Spinner size={16} color={C.surface} />}
            {t.con_signin_retry}
          </button>
        </div>
      </div>
    )
  }

  // Taking the officer to the sign-in page, or back from it with a code:
  // a spinner, not a card. The label says where they are going, so a slow
  // redirect reads as a slow redirect rather than a dead page.
  return <ConsoleLoading label={t.con_signin_taking} />
}

/**
 * Forgot password, for console officers only.
 *
 * Two steps, mirroring the member OTP: the officer enters their username and
 * a time-limited, single-use code is sent to their scheme email — in the demo
 * that means the demo outbox, which the officer opens in a second tab — then
 * they enter the code with a new password. Members have no passwords and no
 * door here: the endpoint only knows console accounts, and the answer is the
 * same for an unknown username, so this cannot be used to ask whether a name
 * is an account.
 */
function ForgotPasswordForm({ onBack }: { onBack: () => void }) {
  const t = useT()
  const { api } = useApi()
  const [step, setStep] = useState<'ask' | 'code' | 'done'>('ask')
  const [username, setUsername] = useState('')
  const [challengeId, setChallengeId] = useState('')
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const request = async () => {
    const name = username.trim()
    if (!name || !api) return
    setBusy(true)
    setError(null)
    try {
      const issued = await api.requestOfficerPasswordReset(name)
      setChallengeId(issued.challengeId)
      setStep('code')
    } catch (e: unknown) {
      setError(friendly(e, t.con_pwd_err_send))
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    if (!api) return
    if (pw.length < 8) {
      setError(t.con_pwd_min)
      return
    }
    if (pw !== pw2) {
      setError(t.con_pwd_mismatch)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.resetOfficerPassword(challengeId, code.trim(), pw)
      setStep('done')
    } catch (e: unknown) {
      setError(friendly(e, t.con_pwd_err_reset))
    } finally {
      setBusy(false)
    }
  }

  const label = {
    display: 'block', fontSize: 12, fontWeight: 600, color: C.mut,
    margin: '14px 0 6px', textTransform: 'uppercase', letterSpacing: '.05em',
  } as const
  const input = {
    width: '100%', boxSizing: 'border-box', padding: '11px 12px',
    border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 15,
  } as const

  return (
    <div
      style={{
        minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: C.paper, padding: 24,
      }}
    >
      <div
        style={{
          width: '100%', maxWidth: 420, background: C.white, borderRadius: 16,
          border: `1px solid ${C.line}`, padding: 32,
        }}
      >
        <div
          style={{
            width: 42, height: 42, borderRadius: 12, background: C.g,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Icon name="ph-fill ph-key" size={23} color={C.surface} />
        </div>

        <h1 style={{ fontSize: 23, fontWeight: 700, letterSpacing: '-.02em', margin: '20px 0 6px' }}>
          {step === 'done' ? t.con_pwd_done_title : t.con_pwd_title}
        </h1>
        <p style={{ fontSize: 14, lineHeight: 1.55, color: C.mut, margin: 0 }}>
          {step === 'ask' ? t.con_pwd_sub : step === 'code' ? t.con_pwd_code_sub : t.con_pwd_done_body}
        </p>

        {error && (
          <div
            role="alert"
            style={{
              display: 'flex', gap: 9, alignItems: 'flex-start', marginTop: 18, padding: '12px 13px',
              border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
            }}
          >
            <Icon name="ph-fill ph-warning-circle" size={17} color={C.clay} />
            <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>{error}</span>
          </div>
        )}

        {step === 'ask' && (
          <>
            <label htmlFor="pwd-username" style={label}>{t.con_pwd_username}</label>
            <input
              id="pwd-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={input}
            />
            <button
              type="button"
              className="btn btn-lg btn-primary"
              style={{ width: '100%', marginTop: 22 }}
              disabled={busy || !username.trim()}
              onClick={() => void request()}
            >
              {busy && <Spinner size={16} color={C.surface} />}
              {busy ? t.con_pwd_sending : t.con_pwd_send_code}
            </button>
          </>
        )}

        {step === 'code' && (
          <>
            <label htmlFor="pwd-code" style={label}>{t.con_pwd_code}</label>
            <input
              id="pwd-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              style={input}
            />
            <label htmlFor="pwd-new" style={label}>{t.con_pwd_new}</label>
            <input
              id="pwd-new"
              type="password"
              autoComplete="new-password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              style={input}
            />
            <p style={{ fontSize: 12.5, color: C.faint, margin: '6px 0 0' }}>{t.con_pwd_min}</p>
            <label htmlFor="pwd-confirm" style={label}>{t.con_pwd_confirm}</label>
            <input
              id="pwd-confirm"
              type="password"
              autoComplete="new-password"
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              style={input}
            />
            <button
              type="button"
              className="btn btn-lg btn-primary"
              style={{ width: '100%', marginTop: 22 }}
              disabled={busy || code.length !== 6 || !pw || !pw2}
              onClick={() => void reset()}
            >
              {busy && <Spinner size={16} color={C.surface} />}
              {t.con_pwd_set}
            </button>
            <a
              href="/demo/outbox"
              target="_blank"
              rel="noreferrer"
              style={{
                display: 'block', marginTop: 14, fontSize: 13.5, fontWeight: 600,
                color: C.g, textAlign: 'center', textDecoration: 'none',
              }}
            >
              {t.con_pwd_outbox}
            </a>
          </>
        )}

        {step === 'done' && (
          <button
            type="button"
            className="btn btn-lg btn-primary"
            style={{ width: '100%', marginTop: 22 }}
            onClick={onBack}
          >
            {t.con_pwd_back}
          </button>
        )}

        {step !== 'done' && (
          <button
            type="button"
            onClick={onBack}
            style={{
              display: 'block', width: '100%', marginTop: 14, padding: 0,
              background: 'none', border: 0, cursor: 'pointer',
              fontSize: 13.5, fontWeight: 600, color: C.g, textAlign: 'center',
            }}
          >
            {t.con_pwd_back}
          </button>
        )}
      </div>
    </div>
  )
}
