import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { useAuth } from '../../../api/auth'
import { useApi } from '../../../api/provider'
import { otpCodeFromOutbox, useDemoOutbox } from '../../../api/queries'
import {
  applyJoiningStatus, clearStoredJoining, isResumableJoiningStatus, loadStoredJoining,
  saveStoredJoining,
} from '../../../api/joiningStore'
import { dayFirst, naira, titleCase } from '../../../api/format'
import type { Tier } from '../../../api/types'
import { Kicker, Mono } from '../../../components/primitives'
import { EN_ONLY, LANGS, type Lang } from '../../../i18n'
import { C, MONO } from '../../../theme/tokens'
import { Screen, BackButton } from '../Screen'
import { usePhone } from '../state'

/**
 * Joining, on the phone (§4.2).
 *
 * Five steps, five screens: find your record, confirm it, verify the code,
 * choose a plan and consent, enrolled. A member never signs in and never has
 * an account — the code goes to the phone number already on the payroll
 * record, never to one somebody typed — and the same identify → resolve →
 * verify opens a fresh session for a member who is already enrolled, who
 * goes straight in and never sees the consent screen.
 *
 * The copy here is English literals, not i18n keys: Phase 4 owns the language
 * rewrite, and these screens did not exist when the table was written.
 */

export function SplashScreen() {
  const { t, lang, setLang, go } = usePhone()
  return (
    <Screen pad="0 24px 28px">
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 18 }}>
        <div
          style={{
            width: 54, height: 54, borderRadius: 15, background: C.g,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Icon name="ph-fill ph-shield-check" size={29} color={C.surface} />
        </div>
        <div>
          <div style={{ fontSize: 32, lineHeight: 1.12, fontWeight: 700, letterSpacing: '-.03em' }}>
            Civil Servant
            <br />
            Protect Plan
          </div>
          <div style={{ fontSize: 15.5, lineHeight: 1.5, color: C.mut, marginTop: 9 }}>{t.tagline}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 2 }}>
          <Kicker style={{ letterSpacing: '.13em' }}>CHOOSE YOUR LANGUAGE</Kicker>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {LANGS.map(([code, name]) => {
              const on = lang === code
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLang(code as Lang)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 9, padding: '15px 13px',
                    border: `1.5px solid ${on ? C.g : C.line3}`, borderRadius: 10,
                    background: on ? C.gTint : C.white, color: on ? C.gd : C.ink,
                    fontSize: 15.5, fontWeight: on ? 600 : 500, cursor: 'pointer', textAlign: 'left',
                  }}
                >
                  <Icon
                    name={on ? 'ph-fill ph-check-circle' : 'ph ph-circle'}
                    size={17}
                    color={on ? C.g : C.ghost2}
                  />
                  {name}
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={() => go('auth')}>
        {t.continue}
      </button>
      <div style={{ textAlign: 'center', marginTop: 12, fontSize: 12.5, color: C.faint }}>{t.size_note}</div>
    </Screen>
  )
}

/**
 * Steps 1 and 2: identify, then resolve.
 *
 * A NIN (eleven digits, or a sixteen-character vNIN token) or a service
 * number. Nothing is created here — the scheme looks the worker up in the
 * source and shows the matched record on the next screen.
 */
export function IdentifyScreen() {
  const { t, go, set } = usePhone()
  const { identify, error, clearError } = useAuth()
  const { api } = useApi()
  const [identifier, setIdentifier] = useState('')
  const [busy, setBusy] = useState(false)
  const [resuming, setResuming] = useState(false)

  /* Resume, on reload mid-flow.
   *
   * A reload drops the in-memory state but not the tab: the joining id and the
   * matched record are held in sessionStorage, and the status read says where
   * the member left off — invited, enrolled, declined, or still with HR — so
   * the flow picks up at the record screen instead of starting again. A
   * joining that cannot resume is cleared and the member starts again.
   */
  useEffect(() => {
    const stored = loadStoredJoining()
    if (!stored || !api) return
    let cancelled = false
    setResuming(true)
    void (async () => {
      try {
        const status = await api.joiningStatus(stored.joiningId)
        if (cancelled) return
        if (isResumableJoiningStatus(status.status)) {
          set({ joiningId: stored.joiningId, resolved: applyJoiningStatus(stored, status), preview: null, enrolled: null })
          go('resolve')
        } else {
          clearStoredJoining()
        }
      } catch {
        // A joining that no longer reads is not a failure to show — it is a
        // flow that ended, and the member starts again.
        if (!cancelled) clearStoredJoining()
      } finally {
        if (!cancelled) setResuming(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const find = async () => {
    const value = identifier.trim()
    if (!value || busy) return
    setBusy(true)
    try {
      const resolved = await identify(value)
      // Held across reloads, for the resume above — and for the consent
      // read-back on the profile screen, which is looked up by this joining.
      saveStoredJoining(resolved.joiningId, resolved)
      set({ joiningId: resolved.joiningId, resolved, preview: null, enrolled: null })
      go('resolve')
    } catch {
      // The message is already on the auth context; staying put lets them fix
      // what they typed rather than landing on a record screen that cannot work.
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen pad="8px 24px 26px">
      <div style={{ marginTop: 22, fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>
        Find your record
      </div>
      <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
        You join with the record your employer already holds. No account, no password — a code goes
        to the phone number on that record.
      </div>

      <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Kicker>NIN OR SERVICE NUMBER</Kicker>
        <input
          type="text"
          inputMode="text"
          autoComplete="off"
          aria-label="NIN or service number"
          placeholder="NIN or service number"
          value={identifier}
          onChange={(e) => {
            setIdentifier(e.target.value)
            clearError()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void find()
          }}
          style={{
            width: '100%', boxSizing: 'border-box', padding: '17px 16px',
            border: `1.5px solid ${C.g}`, borderRadius: 10, background: C.white,
            fontFamily: MONO, fontSize: 19, fontWeight: 500, color: C.ink, outline: 'none',
          }}
        />
        <span style={{ fontSize: 12.5, lineHeight: 1.45, color: C.faint }}>
          11-digit NIN, 16-character vNIN token, or your service (IPPIS) number. We look you up on
          the payroll record — nothing is created yet.
        </span>
      </div>

      {error && <JoinError message={error} />}

      {resuming && (
        <div style={{ fontSize: 12.5, lineHeight: 1.45, color: C.faint, textAlign: 'center', marginTop: 12 }}>
          Picking up where you left off…
        </div>
      )}

      <div style={{ flex: 1 }} />
      <button
        type="button"
        className="btn btn-xl btn-primary"
        style={{ width: '100%' }}
        disabled={busy || resuming || identifier.trim() === ''}
        onClick={() => void find()}
      >
        {busy ? '…' : 'Find my record'}
      </button>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, textAlign: 'center', marginTop: 12 }}>
        {t.ussd_note}
      </div>
    </Screen>
  )
}

/** What the review queue means, in the worker's terms rather than the server's. */
function reviewReasonText(reason: string | null): string {
  switch (reason) {
    case 'nin_not_found':
      return 'The NIN was not found.'
    case 'dob_mismatch':
      return 'The date of birth does not match the payroll record.'
    case 'name_mismatch':
      return 'The name does not match the payroll record closely enough.'
    case 'no_match_service_no':
      return 'That service number matches nobody, or more than one person.'
    case 'vnin_unavailable':
      return 'The vNIN check is unavailable at the moment.'
    default:
      return 'Something about the record does not line up.'
  }
}

/**
 * The matched record, for the worker to confirm.
 *
 * This is the step that makes the scheme safe to join by phone: the worker sees
 * the name, ministry and grade the source holds before any code is sent, so a
 * mistyped number fails here, in front of them, rather than as a code to a
 * stranger's phone.
 */
export function ResolveScreen() {
  const { resolved, joiningId, set, go } = usePhone()
  const { sendJoiningCode, error, clearError } = useAuth()
  const [busy, setBusy] = useState(false)

  if (!resolved || !joiningId) {
    return (
      <Screen pad="8px 24px 26px">
        <div style={{ marginTop: 22, fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>
          Start again
        </div>
        <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
          There is no record open on this phone. Find your record to begin.
        </div>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={() => go('auth')}>
          Find my record
        </button>
      </Screen>
    )
  }

  const send = async () => {
    if (busy) return
    setBusy(true)
    try {
      const challenge = await sendJoiningCode(joiningId)
      /* The echoed code is the first path — it fills the code boxes and the
         screen verifies it, as if the member had typed it. Without it the
         code screen polls the demo outbox instead; the time below is when to
         read codes from. */
      set({
        challengeId: challenge.challengeId,
        otp: challenge.devCode ?? '',
        devCode: challenge.devCode ?? null,
        challengeIssuedAt: new Date(Date.now() - 60_000).toISOString(),
      })
      go('otp')
    } catch {
      // The message is on the auth context; staying put lets them read it
      // rather than landing on a code screen that cannot work.
    } finally {
      setBusy(false)
    }
  }

  const startAgain = () => {
    clearError()
    clearStoredJoining()
    set({ joiningId: null, resolved: null, challengeId: null, devCode: null, challengeIssuedAt: null })
    go('auth')
  }

  return (
    <Screen pad="8px 24px 26px">
      <BackButton to="auth" />
      <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: '-.025em', marginTop: 12 }}>
        Is this you?
      </div>

      {resolved.needsReview ? (
        <>
          <div
            role="status"
            style={{
              marginTop: 18, padding: '14px 15px', borderRadius: 11,
              border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
            }}
          >
            <div style={{ fontSize: 14.5, fontWeight: 700, color: C.ochreInk }}>
              This record needs a check by your HR officer
            </div>
            <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.ochreInk, marginTop: 5 }}>
              {reviewReasonText(resolved.reviewReason)} They will tell you what to bring. Nothing
              has been decided against you — a mismatch is checked by a person, never failed by
              the machine alone.
            </div>
          </div>
          <div style={{ flex: 1 }} />
          <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={startAgain}>
            Start again
          </button>
        </>
      ) : (
        <>
          <div style={{ marginTop: 18, padding: '16px 17px', border: `1px solid ${C.line3}`, borderRadius: 12, background: C.white }}>
            <div style={{ fontSize: 19, fontWeight: 700 }}>{resolved.fullName}</div>
            <div style={{ fontSize: 14, lineHeight: 1.6, color: C.mut, marginTop: 5 }}>
              {resolved.mda}
              {resolved.grade ? <><br />{resolved.grade}</> : null}
              {resolved.maskedPhone ? <><br />{resolved.maskedPhone}</> : null}
            </div>
            {resolved.status === 'enrolled' && resolved.cspId && (
              <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.line7}` }}>
                You are already a member — <Mono size={13}>{resolved.cspId}</Mono>. Verify to open
                your record.
              </div>
            )}
            {resolved.status === 'declined' && (
              <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.line7}` }}>
                You declined the invitation before. You can still join.
              </div>
            )}
          </div>

          {error && <JoinError message={error} />}

          {!resolved.maskedPhone && (
            <div
              role="status"
              style={{
                marginTop: 14, padding: '13px 14px', borderRadius: 11,
                border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
                fontSize: 13.5, lineHeight: 1.55, color: C.ochreInk,
              }}
            >
              There is no phone number on your record, so no code can reach you. Join with HR at
              your MDA instead — they will verify you in person.
            </div>
          )}

          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="btn btn-xl btn-primary"
            style={{ width: '100%' }}
            disabled={busy || !resolved.maskedPhone}
            onClick={() => void send()}
          >
            {busy ? '…' : 'Yes — send me a code'}
          </button>
          <button
            type="button"
            onClick={startAgain}
            style={{
              width: '100%', marginTop: 9, padding: 15, border: 0, background: 'transparent',
              color: C.mut, fontSize: 15, fontWeight: 500, cursor: 'pointer',
            }}
          >
            This isn’t me
          </button>
        </>
      )}
    </Screen>
  )
}

/**
 * Step 3: the code.
 *
 * The same keypad the sign-in screen used: the code is verified first —
 * three wrong codes locks the number for fifteen minutes, so navigating
 * optimistically would strand someone on a screen their session never
 * reached. An enrolled member goes straight home; an invited member goes on
 * to choose a plan.
 */
export function JoinOtpScreen() {
  const { t, otp, otpError, challengeId, joiningId, resolved, set, go, pressKey, devCode, challengeIssuedAt } = usePhone()
  const { verifyJoiningCode, sendJoiningCode, error, clearError } = useAuth()
  const [busy, setBusy] = useState(false)

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']

  const advance = () => {
    set({ otp: '' })
    go(resolved?.status === 'enrolled' ? 'home' : 'consent')
  }

  /* The sixth digit. */
  useEffect(() => {
    if (otp.length !== 6 || !joiningId || !challengeId) return
    let cancelled = false

    void (async () => {
      const ok = await verifyJoiningCode(joiningId, challengeId, otp)
      if (cancelled) return
      if (ok) advance()
      else set({ otp: '', otpError: true })
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otp, challengeId, joiningId])

  /* The demo outbox, when the challenge carried no code.
   *
   * The client never holds the member's full number — only the masked one —
   * so the poll is unfiltered and reads the latest code sent since this
   * challenge was issued. In the demo one worker joins at a time, so that is
   * their code. The echoed code is the first path; this is the second, and a
   * 404 stops the poll: the outbox gates are closed, so there is nothing to
   * wait for. */
  const outbox = useDemoOutbox(undefined, devCode === null && otp.length < 6)
  const outboxCode = otpCodeFromOutbox(outbox.data?.messages ?? [], challengeIssuedAt)
  const codeFromOutbox = outboxCode !== null && otp === outboxCode
  useEffect(() => {
    if (!outboxCode || otp.length > 0) return
    set({ otp: outboxCode })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outboxCode, otp.length])

  const resend = async () => {
    if (!joiningId || busy) return
    setBusy(true)
    clearError()
    try {
      const challenge = await sendJoiningCode(joiningId)
      set({
        challengeId: challenge.challengeId,
        otp: challenge.devCode ?? '',
        otpError: false,
        devCode: challenge.devCode ?? null,
        challengeIssuedAt: new Date(Date.now() - 60_000).toISOString(),
      })
    } finally {
      setBusy(false)
    }
  }

  if (!resolved || !joiningId) {
    return (
      <Screen pad="8px 24px 26px">
        <div style={{ marginTop: 22, fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>
          Start again
        </div>
        <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
          There is no record open on this phone. Find your record to begin.
        </div>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={() => go('auth')}>
          Find my record
        </button>
      </Screen>
    )
  }

  return (
    <Screen pad="8px 24px 22px">
      <BackButton to="resolve" />
      <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: '-.025em', marginTop: 10 }}>
        Enter the code
      </div>
      <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
        We sent a 6-digit code to <span style={{ color: C.ink, fontWeight: 600 }}>{resolved.maskedPhone ?? 'the number on your record'}</span>.
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 22 }}>
        {Array.from({ length: 6 }, (_, i) => {
          const filled = i < otp.length
          const active = i === otp.length
          return (
            <div
              key={i}
              style={{
                flex: 1, height: 60,
                border: `1.5px solid ${otpError ? C.clay : active || filled ? C.g : C.line}`,
                borderRadius: 10, background: C.white,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: MONO, fontSize: 24, fontWeight: 500,
              }}
            >
              {filled ? otp[i] : ''}
            </div>
          )
        })}
      </div>

      {codeFromOutbox && (
        <div style={{ fontSize: 12.5, lineHeight: 1.45, color: C.faint, marginTop: 9 }}>
          Filled in from the demo outbox — in the demo there is no real SMS.
        </div>
      )}

      {/*
        The error box and the expiry/Resend row are not alternatives: a wrong
        code used to hide the Resend button, leaving Back as the only way to
        another code. The row renders in every state; the error box sits
        above it when there is one. */}
      <div style={{ marginTop: 13 }}>
        {otpError && (
          <div
            style={{
              display: 'flex', gap: 10, alignItems: 'flex-start', padding: '12px 13px',
              border: `1.5px solid ${C.clay}`, borderRadius: 10, background: C.clayBg,
              marginBottom: 10,
            }}
          >
            <Icon name="ph-fill ph-warning-circle" size={18} color={C.clay} />
            {/* The server counts the attempts and locks the number after three,
                so its message ("Wrong code. 2 attempt(s) left") is more use than
                the generic line. */}
            <div style={{ fontSize: 13.5, lineHeight: 1.45, color: C.clayInk }}>{error ?? t.wrong_code}</div>
          </div>
        )}
        <div
          style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            fontSize: 13.5, color: C.faint, minHeight: 20,
          }}
        >
          <span>Code expires in 5 minutes</span>
          <button
            type="button"
            onClick={() => void resend()}
            disabled={busy}
            style={{
              background: 'transparent', border: 0, color: C.ghost, fontSize: 12,
              cursor: 'pointer', textDecoration: 'underline',
            }}
          >
            Resend code
          </button>
        </div>
      </div>

      <div style={{ flex: 1 }} />
      <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, textAlign: 'center', marginBottom: 12 }}>
        {t.voice_fallback}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8 }}>
        {keys.map((k, i) =>
          // The blank cell left of the zero is spacing, so it is a spacer — not
          // a hidden, disabled, unnamed button sitting in the tab order.
          k === '' ? (
            <div key={i} aria-hidden="true" />
          ) : (
            <button
              key={i}
              type="button"
              aria-label={k === '⌫' ? EN_ONLY.otp_delete : k}
              onClick={() => pressKey(k === '⌫' ? 'del' : k)}
              style={{
                padding: '15px 0', border: `1px solid ${C.line}`, borderRadius: 10,
                background: C.white, color: C.ink,
                fontSize: 22, fontWeight: 500, cursor: 'pointer',
              }}
            >
              {k}
            </button>
          ),
        )}
      </div>
    </Screen>
  )
}

/**
 * Step 4: choose a plan, and consent.
 *
 * The consent screen is the NDPA consent record: confirming it writes the row
 * — scope, method, timestamp — and the enrolment that follows names it. The
 * take-home beside each tier is gross pay less that tier's contribution, from
 * the payroll record, not a figure the member typed.
 */
export function ConsentScreen() {
  const { joiningId, preview, set, go } = usePhone()
  const { fetchConsentPreview, consent, enrolJoining, declineJoining, signOut, error } = useAuth()
  const [tier, setTier] = useState<Tier | null>(null)
  const [busy, setBusy] = useState(false)
  const [declined, setDeclined] = useState(false)

  useEffect(() => {
    if (!joiningId || preview) return
    let cancelled = false
    void (async () => {
      try {
        const got = await fetchConsentPreview(joiningId)
        if (cancelled) return
        set({ preview: got })
        setTier(got.recommendedTierId)
      } catch {
        // The message is on the auth context; the screen stays to show it.
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joiningId])

  if (!joiningId) {
    return (
      <Screen pad="8px 24px 26px">
        <div style={{ marginTop: 22, fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>
          Start again
        </div>
        <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
          There is no record open on this phone. Find your record to begin.
        </div>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={() => go('auth')}>
          Find my record
        </button>
      </Screen>
    )
  }

  if (declined) {
    return (
      <Screen pad="8px 24px 26px">
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 12 }}>
          <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>Recorded</div>
          <div style={{ fontSize: 15, lineHeight: 1.55, color: C.mut }}>
            You have declined the invitation. Nothing changes about your employment or your pay,
            and nobody will chase you. You can join at the next enrolment window.
          </div>
        </div>
        <button
          type="button"
          className="btn btn-xl btn-primary"
          style={{ width: '100%' }}
          onClick={() => {
            signOut()
            go('auth')
          }}
        >
          Done
        </button>
      </Screen>
    )
  }

  const chosen = preview?.tiers.find((o) => o.tierId === tier) ?? null

  const confirm = async () => {
    if (!tier || busy) return
    setBusy(true)
    try {
      const consented = await consent(joiningId, tier)
      const enrolled = await enrolJoining(joiningId, tier, consented.consentRecordId)
      set({ enrolled })
      go('enrolled')
    } catch {
      // The message is on the auth context; staying put lets them choose
      // another tier rather than landing on a confirmation that never happened.
    } finally {
      setBusy(false)
    }
  }

  const decline = async () => {
    if (busy) return
    setBusy(true)
    try {
      if (await declineJoining(joiningId)) setDeclined(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen pad="8px 24px 26px">
      <BackButton to="otp" />
      <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: '-.025em', marginTop: 12 }}>
        Choose your plan
      </div>
      <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
        {preview
          ? `${preview.fullName} · ${preview.mda}${preview.grade ? ` · ${preview.grade}` : ''}`
          : 'Loading your record…'}
      </div>

      {preview && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 20 }}>
          {preview.tiers.map((o) => {
            const on = tier === o.tierId
            return (
              <button
                key={o.tierId}
                type="button"
                onClick={() => setTier(o.tierId)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 12, padding: '14px 15px',
                  border: `1.5px solid ${on ? C.g : C.line3}`, borderRadius: 11, cursor: 'pointer',
                  background: on ? C.gTint : C.white, color: C.ink, textAlign: 'left',
                }}
              >
                <Icon
                  name={on ? 'ph-fill ph-check-circle' : 'ph ph-circle'}
                  size={18}
                  color={on ? C.g : C.ghost2}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 15.5, fontWeight: 600 }}>
                    {o.name}
                    {o.recommended ? (
                      <span style={{ fontSize: 11.5, fontWeight: 600, color: C.g, marginLeft: 7 }}>
                        RECOMMENDED
                      </span>
                    ) : null}
                  </span>
                  <span style={{ display: 'block', fontSize: 12.5, color: C.mut, marginTop: 2 }}>
                    {naira(o.contributionMinor)} a month · family benefit {naira(o.benefitMinor)}
                    {o.takeHomeMinor != null ? ` · take-home ${naira(o.takeHomeMinor)}` : ''}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      )}

      <div style={{ fontSize: 13, lineHeight: 1.6, color: C.mut, marginTop: 18 }}>
        By continuing you agree that the scheme may check your identity against NIMC and IPPIS,
        deduct {chosen ? naira(chosen.contributionMinor) : 'the amount above'} a month from your
        pay, and administer your benefit. You can leave at any time — deductions stop from the
        next payroll.
      </div>

      {error && <JoinError message={error} />}

      <div style={{ flex: 1 }} />
      <button
        type="button"
        className="btn btn-xl btn-primary"
        style={{ width: '100%' }}
        disabled={busy || !preview || !tier}
        onClick={() => void confirm()}
      >
        {busy ? '…' : 'Agree and enrol'}
      </button>
      <button
        type="button"
        onClick={() => void decline()}
        disabled={busy}
        style={{
          width: '100%', marginTop: 9, padding: 15, border: 0, background: 'transparent',
          color: C.mut, fontSize: 15, fontWeight: 500, cursor: 'pointer',
        }}
      >
        I don’t want to join
      </button>
    </Screen>
  )
}

/** Step 5: enrolled. The CSP-ID is the thing to write down. */
export function EnrolledScreen() {
  const { enrolled, go } = usePhone()

  if (!enrolled) {
    return (
      <Screen pad="8px 24px 26px">
        <div style={{ marginTop: 22, fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>
          Start again
        </div>
        <div style={{ fontSize: 15, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
          There is no enrolment open on this phone. Find your record to begin.
        </div>
        <div style={{ flex: 1 }} />
        <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={() => go('auth')}>
          Find my record
        </button>
      </Screen>
    )
  }

  return (
    <Screen pad="8px 24px 26px">
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 14 }}>
        <div
          style={{
            width: 54, height: 54, borderRadius: '50%', background: C.gTint2,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          <Icon name="ph-fill ph-check-circle" size={29} color={C.g} />
        </div>
        <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: '-.025em' }}>
          You are enrolled
        </div>
        <div style={{ fontSize: 15, lineHeight: 1.55, color: C.mut }}>
          {titleCase(enrolled.tier)} plan, {naira(enrolled.contributionMinor)} a month from{' '}
          {dayFirst(enrolled.memberSince)}, collected by payroll deduction. Your first
          contribution is deducted with next month’s pay.
        </div>
        <div style={{ padding: '14px 15px', border: `1px solid ${C.line3}`, borderRadius: 11, background: C.white }}>
          <Kicker>YOUR CSP-ID</Kicker>
          <Mono size={19} weight={500} style={{ display: 'block', marginTop: 4 }}>{enrolled.cspId}</Mono>
        </div>
        {!enrolled.beneficiariesNamed && (
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut }}>
            Name who should be paid, on the Beneficiaries screen — a member paying with nobody
            nominated is the one whose family waits.
          </div>
        )}
      </div>
      <button type="button" className="btn btn-xl btn-primary" style={{ width: '100%' }} onClick={() => go('home')}>
        Open my record
      </button>
    </Screen>
  )
}

/** What the server said, rather than a generic apology. */
function JoinError({ message }: { message: string }) {
  return (
    <div
      role="alert"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 14, padding: '12px 13px',
        border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
      }}
    >
      <Icon name="ph-fill ph-warning-circle" size={17} color={C.clay} />
      <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>{message}</span>
    </div>
  )
}
