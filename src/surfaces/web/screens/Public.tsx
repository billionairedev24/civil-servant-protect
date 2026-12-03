import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { Kicker, Mono } from '../../../components/primitives'
import { useAuth } from '../../../api/auth'
import { useApi } from '../../../api/provider'
import { otpCodeFromOutbox, useDemoOutbox } from '../../../api/queries'
import {
  applyJoiningStatus, clearStoredJoining, isResumableJoiningStatus, loadStoredJoining,
  saveStoredJoining,
} from '../../../api/joiningStore'
import { dayFirst, naira, titleCase, toE164 } from '../../../api/format'
import type { ConsentPreview, Enrolled, JoiningResolved, Tier } from '../../../api/types'
import { C, MONO } from '../../../theme/tokens'
import { useWeb } from '../state'

/** What the server said, rather than a generic apology. See api/auth. */
function SignInProblem({ message }: { message: string }) {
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

type JoinStep = 'identify' | 'resolve' | 'code' | 'consent' | 'done'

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
 * Joining, on the web (§4.2).
 *
 * The same five steps as the phone, on one page: find your record, confirm it,
 * verify the code, choose a plan and consent, enrolled. A member never signs
 * in and never has an account — the code goes to the phone number already on
 * the payroll record, never to one somebody typed — and the same identify →
 * resolve → verify opens a fresh session for a member who is already enrolled,
 * who goes straight to the dashboard and never sees the consent screen.
 *
 * Deliberately weaker than it could be: there is no fingerprint and no
 * trusted-device shortcut here, because a browser session may well be on a
 * shared secretariat or cyber-cafe machine. Every web session is a code, and
 * it lasts one hour in the demo; ten minutes is the production default
 * (CspProperties.verificationSessionTtl, set to 1h in render.yaml).
 *
 * The copy here is English literals, not i18n keys: Phase 4 owns the language
 * rewrite, and this flow did not exist when the table was written.
 */
export function WebSignIn() {
  const { t, go } = useWeb()
  const {
    identify, sendJoiningCode, verifyJoiningCode, fetchConsentPreview,
    consent, enrolJoining, declineJoining, error, clearError,
  } = useAuth()
  const { api } = useApi()

  const [step, setStep] = useState<JoinStep>('identify')
  const [identifier, setIdentifier] = useState('')
  const [resolved, setResolved] = useState<JoiningResolved | null>(null)
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [challengeDevCode, setChallengeDevCode] = useState<string | null>(null)
  const [challengeIssuedAt, setChallengeIssuedAt] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codeFocused, setCodeFocused] = useState(false)
  const [preview, setPreview] = useState<ConsentPreview | null>(null)
  const [tier, setTier] = useState<Tier | null>(null)
  const [enrolled, setEnrolled] = useState<Enrolled | null>(null)
  const [declined, setDeclined] = useState(false)
  const [busy, setBusy] = useState(false)
  const [resuming, setResuming] = useState(false)

  const joiningId = resolved?.joiningId ?? null

  /* Resume, on reload mid-flow.
   *
   * A reload drops the component state but not the tab: the joining id and
   * the matched record are held in sessionStorage, and the status read says
   * where the member left off, so the flow picks up at the record screen
   * instead of starting again. A joining that cannot resume is cleared. */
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
          setResolved(applyJoiningStatus(stored, status))
          setStep('resolve')
        } else {
          clearStoredJoining()
        }
      } catch {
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

  /* The demo outbox, when the challenge carried no code.
   *
   * The client never holds the member's full number — only the masked one —
   * so the poll is unfiltered and reads the latest code sent since this
   * challenge was issued. In the demo one worker joins at a time, so that is
   * their code. The echoed code is the first path; this is the second. */
  const outbox = useDemoOutbox(undefined, step === 'code' && challengeDevCode === null && code.length < 6)
  const outboxCode = otpCodeFromOutbox(outbox.data?.messages ?? [], challengeIssuedAt)
  const codeFromOutbox = outboxCode !== null && code === outboxCode
  useEffect(() => {
    if (!outboxCode || code.length > 0) return
    setCode(outboxCode)
  }, [outboxCode, code.length])

  /* The consent screen's data, fetched when the step is reached: the session
     the code step just minted is what authorises this read. */
  useEffect(() => {
    if (step !== 'consent' || !joiningId || preview) return
    let cancelled = false
    void (async () => {
      try {
        const got = await fetchConsentPreview(joiningId)
        if (cancelled) return
        setPreview(got)
        setTier(got.recommendedTierId)
      } catch {
        // The message is on the auth context; the screen stays to show it.
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, joiningId])

  const find = async () => {
    const value = identifier.trim()
    if (!value || busy) return
    setBusy(true)
    try {
      const got = await identify(value)
      // Held across reloads, for the resume above — and for the consent
      // read-back on the profile screen, which is looked up by this joining.
      saveStoredJoining(got.joiningId, got)
      setResolved(got)
      setPreview(null)
      setStep('resolve')
    } catch {
      // The message is on the auth context; staying put lets them fix what
      // they typed rather than landing on a record screen that cannot work.
    } finally {
      setBusy(false)
    }
  }

  const send = async () => {
    if (!joiningId || busy) return
    setBusy(true)
    try {
      const challenge = await sendJoiningCode(joiningId)
      setChallengeId(challenge.challengeId)
      /* The echoed code is the first path — it fills the code boxes. Without
         it the code step polls the demo outbox instead; the time below is
         when to read codes from. */
      setChallengeDevCode(challenge.devCode ?? null)
      setChallengeIssuedAt(new Date(Date.now() - 60_000).toISOString())
      setCode(challenge.devCode ?? '')
      setStep('code')
    } catch {
      // As above: the message is on the auth context, and the code screen
      // cannot work without a challenge.
    } finally {
      setBusy(false)
    }
  }

  /* A fresh code without going back to the record screen.
   *
   * A wrong code used to strand the member: the only way to another code
   * was "Use a different record", which restarts the whole flow. Re-issuing
   * the challenge mints a new code for the same record, and the outbox poll
   * follows the new challenge time. The button lives in the expiry row,
   * which renders in every state — including after a wrong code — so the
   * error box never hides it. */
  const resend = async () => {
    if (!joiningId || busy) return
    clearError()
    setCode('')
    await send()
  }

  const verify = async () => {
    if (!joiningId || !challengeId || busy) return
    setBusy(true)
    try {
      if (await verifyJoiningCode(joiningId, challengeId, code)) {
        setCode('')
        if (resolved?.status === 'enrolled') go('home')
        else setStep('consent')
      }
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    if (!joiningId || !tier || busy) return
    setBusy(true)
    try {
      const consented = await consent(joiningId, tier)
      setEnrolled(await enrolJoining(joiningId, tier, consented.consentRecordId))
      setStep('done')
    } catch {
      // Staying put lets them choose another tier rather than landing on a
      // confirmation that never happened.
    } finally {
      setBusy(false)
    }
  }

  const decline = async () => {
    if (!joiningId || busy) return
    setBusy(true)
    try {
      if (await declineJoining(joiningId)) setDeclined(true)
    } finally {
      setBusy(false)
    }
  }

  const startAgain = () => {
    clearError()
    clearStoredJoining()
    setResolved(null)
    setChallengeId(null)
    setChallengeDevCode(null)
    setChallengeIssuedAt(null)
    setCode('')
    setPreview(null)
    setTier(null)
    setStep('identify')
  }

  const chosen = preview?.tiers.find((o) => o.tierId === tier) ?? null

  return (
    <div className="rise" style={{ maxWidth: 470 }}>
      {step === 'identify' && (
        <>
          <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-.025em' }}>Find your record</div>
          <div style={{ fontSize: 15, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
            You join with the record your employer already holds. No account, no password — a code
            goes to the phone number on that record.
          </div>

          <div style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Kicker>NIN OR SERVICE NUMBER</Kicker>
            <input
              type="text"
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
                padding: 16, border: `1.5px solid ${C.g}`, borderRadius: 10, background: C.white,
                fontFamily: MONO, fontSize: 17, fontWeight: 500, color: C.ink, minWidth: 0,
              }}
            />
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
              11-digit NIN, 16-character vNIN token, or your service (IPPIS) number. We look you up
              on the payroll record — nothing is created yet.
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 22, height: 48, padding: '0 26px', fontSize: 15.5 }}
            disabled={busy || resuming || identifier.trim() === ''}
            onClick={() => void find()}
          >
            {busy ? '…' : 'Find my record'}
          </button>
          {resuming && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 12 }}>
              Picking up where you left off…
            </div>
          )}
          {error && <SignInProblem message={error} />}

          {/*
            One other door, and it goes somewhere now.

            This page used to carry a "Continue with Google" button — a
            design-bundle control wearing Google's logo that opened a
            self-service enrolment flow no member account has ever had — and this
            one, which promised a benefit case with no account and reached nothing. The
            first is gone. The second is below, backed by `/v1/auth/kin/*`: the
            member cannot sign in to report their own death, so their family
            needs a way in that is not the member's.
          */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '26px 0 18px' }}>
            <div style={{ flex: 1, height: 1, background: C.line2 }} />
            <Mono size={11} color={C.faint}>{t.or}</Mono>
            <div style={{ flex: 1, height: 1, background: C.line2 }} />
          </div>

          <button
            type="button"
            className="pick"
            onClick={() => go('kin')}
            style={{
              alignItems: 'flex-start', gap: 12, padding: 15,
              border: `1.5px solid ${C.line3}`, borderRadius: 10, background: C.white,
            }}
          >
            <Icon name="ph ph-hand-heart" size={20} color={C.g} style={{ marginTop: 1 }} />
            <span>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{t.bene_title}</span>
              <span style={{ display: 'block', fontSize: 13, lineHeight: 1.45, color: C.mut, marginTop: 2 }}>
                {t.bene_sub}
              </span>
            </span>
          </button>
        </>
      )}

      {step === 'resolve' && resolved && (
        <>
          <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-.025em' }}>Is this you?</div>
          {resolved.needsReview ? (
            <>
              <div
                role="status"
                style={{
                  marginTop: 22, padding: '14px 15px', borderRadius: 11,
                  border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
                }}
              >
                <div style={{ fontSize: 14.5, fontWeight: 700, color: C.ochreInk }}>
                  This record needs a check by your HR officer
                </div>
                <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.ochreInk, marginTop: 5 }}>
                  {reviewReasonText(resolved.reviewReason)} They will tell you what to bring.
                  Nothing has been decided against you — a mismatch is checked by a person, never
                  failed by the machine alone.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 22, height: 48, padding: '0 26px', fontSize: 15.5 }}
                onClick={startAgain}
              >
                Start again
              </button>
            </>
          ) : (
            <>
              <div style={{ marginTop: 22, padding: '16px 17px', border: `1px solid ${C.line3}`, borderRadius: 12, background: C.white }}>
                <div style={{ fontSize: 19, fontWeight: 700 }}>{resolved.fullName}</div>
                <div style={{ fontSize: 14, lineHeight: 1.6, color: C.mut, marginTop: 5 }}>
                  {resolved.mda}
                  {resolved.grade ? <><br />{resolved.grade}</> : null}
                  {resolved.maskedPhone ? <><br />{resolved.maskedPhone}</> : null}
                </div>
                {resolved.status === 'enrolled' && resolved.cspId && (
                  <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.line7}` }}>
                    You are already a member — <Mono size={13}>{resolved.cspId}</Mono>. Verify to
                    open your record.
                  </div>
                )}
                {resolved.status === 'declined' && (
                  <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.line7}` }}>
                    You declined the invitation before. You can still join.
                  </div>
                )}
              </div>

              {!resolved.maskedPhone && (
                <div
                  role="status"
                  style={{
                    marginTop: 14, padding: '13px 14px', borderRadius: 11,
                    border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
                    fontSize: 13.5, lineHeight: 1.55, color: C.ochreInk,
                  }}
                >
                  There is no phone number on your record, so no code can reach you. Join with HR
                  at your MDA instead — they will verify you in person.
                </div>
              )}
              {error && <SignInProblem message={error} />}

              <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 48, padding: '0 26px', fontSize: 15.5 }}
                  disabled={busy || !resolved.maskedPhone}
                  onClick={() => void send()}
                >
                  {busy ? '…' : 'Yes — send me a code'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 48, padding: '0 20px', fontSize: 15.5 }}
                  onClick={startAgain}
                >
                  This isn’t me
                </button>
              </div>
            </>
          )}
        </>
      )}

      {step === 'code' && resolved && (
        <>
          <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-.025em' }}>Enter the code</div>
          <div style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 9 }}>
            <Kicker>6-DIGIT CODE</Kicker>
            <div style={{ position: 'relative', display: 'inline-flex', gap: 8, width: 'fit-content' }}>
              {Array.from({ length: 6 }, (_, i) => {
                const active = codeFocused && (code.length === i || (code.length === 6 && i === 5))
                return (
                  <div
                    key={i}
                    aria-hidden="true"
                    style={{
                      width: 52, height: 60,
                      border: `1.5px solid ${active || code.length === i ? C.g : C.line4}`,
                      boxShadow: active ? `0 0 0 2px ${C.gTint3}` : undefined,
                      borderRadius: 10, background: C.white,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontFamily: MONO, fontSize: 22, fontWeight: 500,
                    }}
                  >
                    {code[i] ?? ''}
                  </div>
                )
              })}
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                autoFocus
                aria-label="6-digit code"
                value={code}
                onFocus={() => setCodeFocused(true)}
                onBlur={() => setCodeFocused(false)}
                onChange={(e) => {
                  clearError()
                  setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !busy && code.length === 6) {
                    void verify()
                  }
                }}
                style={{
                  position: 'absolute', inset: 0, width: '100%', height: '100%',
                  opacity: 0, cursor: 'text', border: 0, padding: 0, margin: 0,
                  fontSize: 22,
                }}
              />
            </div>
            <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut }}>
              We sent a 6-digit code to{' '}
              <span style={{ color: C.ink, fontWeight: 600 }}>{resolved.maskedPhone ?? 'the number on your record'}</span>{' '}
              ·{' '}
              <button
                type="button"
                onClick={startAgain}
                className="btn-inline"
                style={{ fontSize: 13.5 }}
              >
                Use a different record
              </button>
            </div>
            <div
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
                fontSize: 12.5, lineHeight: 1.5, color: C.faint,
              }}
            >
              <span>
                The code expires in 5 minutes. Three wrong codes locks the number for fifteen minutes.
              </span>
              <button
                type="button"
                onClick={() => void resend()}
                disabled={busy}
                className="btn-inline"
                style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}
              >
                Resend code
              </button>
            </div>
            {codeFromOutbox && (
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
                Filled in from the demo outbox — in the demo there is no real SMS.
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 10, marginTop: 24, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 48, padding: '0 26px', fontSize: 15.5 }}
              disabled={busy || code.length !== 6}
              onClick={() => void verify()}
            >
              {busy ? '…' : 'Verify'}
            </button>
          </div>
          {error && <SignInProblem message={error} />}
        </>
      )}

      {step === 'consent' && resolved && (
        <>
          <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-.025em' }}>Choose your plan</div>
          <div style={{ fontSize: 15, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
            {preview
              ? `${preview.fullName} · ${preview.mda}${preview.grade ? ` · ${preview.grade}` : ''}`
              : 'Loading your record…'}
          </div>

          {declined ? (
            <>
              <div style={{ marginTop: 22, padding: '14px 15px', borderRadius: 11, border: `1px solid ${C.gBorder}`, background: C.gTint }}>
                <div style={{ fontSize: 14.5, fontWeight: 700, color: C.gd }}>Recorded</div>
                <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 5 }}>
                  You have declined the invitation. Nothing changes about your employment or your
                  pay, and nobody will chase you. You can join at the next enrolment window.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                style={{ marginTop: 22, height: 48, padding: '0 26px', fontSize: 15.5 }}
                onClick={startAgain}
              >
                Done
              </button>
            </>
          ) : (
            <>
              {preview && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 22 }}>
                  {preview.tiers.map((o) => {
                    const on = tier === o.tierId
                    return (
                      <button
                        key={o.tierId}
                        type="button"
                        onClick={() => setTier(o.tierId)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 12, padding: '14px 15px',
                          border: `1.5px solid ${on ? C.g : C.line3}`, borderRadius: 11,
                          cursor: 'pointer', background: on ? C.gTint : C.white, color: C.ink,
                          textAlign: 'left',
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
                By continuing you agree that the scheme may check your identity against NIMC and
                IPPIS, deduct {chosen ? naira(chosen.contributionMinor) : 'the amount above'} a
                month from your pay, and administer your benefit. You can leave at any time —
                deductions stop from the next payroll.
              </div>
              {error && <SignInProblem message={error} />}

              <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 48, padding: '0 26px', fontSize: 15.5 }}
                  disabled={busy || !preview || !tier}
                  onClick={() => void confirm()}
                >
                  {busy ? '…' : 'Agree and enrol'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 48, padding: '0 20px', fontSize: 15.5 }}
                  disabled={busy}
                  onClick={() => void decline()}
                >
                  I don’t want to join
                </button>
              </div>
            </>
          )}
        </>
      )}

      {step === 'done' && enrolled && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Icon name="ph-fill ph-check-circle" size={26} color={C.g} />
            <div style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-.025em' }}>You are enrolled</div>
          </div>
          <div style={{ fontSize: 15, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            {titleCase(enrolled.tier)} plan, {naira(enrolled.contributionMinor)} a month from{' '}
            {dayFirst(enrolled.memberSince)}, collected by payroll deduction. Your first
            contribution is deducted with next month’s pay.
          </div>
          <div style={{ marginTop: 22, padding: '14px 15px', border: `1px solid ${C.line3}`, borderRadius: 11, background: C.white }}>
            <Kicker>YOUR CSP-ID</Kicker>
            <Mono size={19} weight={500} style={{ display: 'block', marginTop: 4 }}>{enrolled.cspId}</Mono>
          </div>
          {!enrolled.beneficiariesNamed && (
            <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 14 }}>
              Name who should be paid, on the Beneficiaries page — a member paying with nobody
              nominated is the one whose family waits.
            </div>
          )}
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 22, height: 48, padding: '0 26px', fontSize: 15.5 }}
            onClick={() => go('home')}
          >
            Open my dashboard
          </button>
        </>
      )}

      {/*
        Where an officer goes instead.

        The two applications are separate deployments on separate addresses, and
        an HR or finance officer arriving here has arrived at the wrong one.
        Saying so is cheaper than a support call, and their sign-in is a
        different thing entirely — a ministry account with an authenticator
        code, not an SMS to a payroll number.
      */}
      <div
        style={{
          marginTop: 30, paddingTop: 18, borderTop: `1px solid ${C.line2}`,
          fontSize: 13, lineHeight: 1.55, color: C.mut,
        }}
      >
        Work in an HR, finance or audit office?{' '}
        <a href="/console" style={{ color: C.g, fontWeight: 600 }}>
          The sponsor console is at /console
        </a>{' '}
        — sign in there with your ministry account.
      </div>
    </div>
  )
}

/**
 * Reporting a death for somebody who has died.
 *
 * The door the sign-in page used to offer and nothing served. It is real now:
 * the member's CSP-ID and a number already named on their record, checked
 * together — see `AuthService.startKinChallenge`. Neither fact alone opens it,
 * and the server answers the same either way, so this cannot be used to ask
 * whether a given person is enrolled.
 *
 * What it leads to is deliberately narrow. A relative signs in to report the
 * death and follow the benefit case; they do not get the member's ledger, membership,
 * dependants or the other beneficiaries' shares, and that is enforced by the
 * row-level scope rather than by which screens this app happens to render.
 */
export function WebNextOfKin() {
  const { t, go } = useWeb()
  const { requestKinCode, submitKinCode, error, clearError } = useAuth()

  const [cspId, setCspId] = useState('')
  const [msisdn, setMsisdn] = useState('')
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [kinDevCode, setKinDevCode] = useState<string | null>(null)
  const [kinIssuedAt, setKinIssuedAt] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)

  /* The demo outbox, when the challenge carried no code. Here the number is
     known — the relative typed it — so the poll is filtered by it, unlike the
     joining flow, where only the masked number reaches the screen. */
  const kinOutbox = useDemoOutbox(
    challengeId !== null ? toE164(msisdn) : undefined,
    challengeId !== null && kinDevCode === null && code.length < 6,
  )
  const kinOutboxCode = otpCodeFromOutbox(kinOutbox.data?.messages ?? [], kinIssuedAt)
  const kinCodeFromOutbox = kinOutboxCode !== null && code === kinOutboxCode
  useEffect(() => {
    if (!kinOutboxCode || code.length > 0) return
    setCode(kinOutboxCode)
  }, [kinOutboxCode, code.length])

  const ask = async () => {
    setBusy(true)
    try {
      const challenge = await requestKinCode(cspId, toE164(msisdn))
      setChallengeId(challenge.challengeId)
      setKinDevCode(challenge.devCode ?? null)
      setKinIssuedAt(new Date(Date.now() - 60_000).toISOString())
      if (challenge.devCode) setCode(challenge.devCode)
    } catch {
      // The message is on the auth context; staying here lets them fix what
      // they typed rather than landing on a code screen that cannot work.
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    if (!challengeId) return
    setBusy(true)
    try {
      if (await submitKinCode(challengeId, code)) go('claim')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rise" style={{ maxWidth: 470 }}>
      <div style={{ fontSize: 28, lineHeight: 1.2, fontWeight: 700, letterSpacing: '-.025em' }}>
        {t.bene_page_title}
      </div>
      <div style={{ fontSize: 15, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>{t.bene_page_sub}</div>

      {challengeId === null ? (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 24 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <Kicker>{t.their_id}</Kicker>
              <input
                value={cspId}
                onChange={(e) => {
                  setCspId(e.target.value.toUpperCase())
                  clearError()
                }}
                placeholder="CSP-114-88214"
                aria-label={t.their_id}
                style={{
                  padding: 15, border: `1.5px solid ${C.g}`, borderRadius: 10, background: C.white,
                  fontFamily: MONO, fontSize: 17, fontWeight: 500, color: C.ink, minWidth: 0,
                }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              <Kicker>{t.your_number}</Kicker>
              <input
                type="tel"
                inputMode="numeric"
                value={msisdn}
                onChange={(e) => {
                  setMsisdn(e.target.value)
                  clearError()
                }}
                placeholder="0803 000 0214"
                aria-label={t.your_number}
                style={{
                  padding: 15, border: `1.5px solid ${C.line4}`, borderRadius: 10, background: C.white,
                  fontFamily: MONO, fontSize: 17, fontWeight: 500, color: C.ink, minWidth: 0,
                }}
              />
            </label>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 20, height: 48, padding: '0 26px', fontSize: 15.5 }}
            disabled={busy || cspId.length < 6 || msisdn.replace(/\D/g, '').length < 10}
            onClick={() => void ask()}
          >
            {busy ? '…' : t.start_funeral}
          </button>
        </>
      ) : (
        <>
          <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 9 }}>
            <Kicker>{t.otp_title}</Kicker>
            <input
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              aria-label={t.otp_title}
              style={{
                padding: 15, border: `1.5px solid ${C.g}`, borderRadius: 10, background: C.white,
                fontFamily: MONO, fontSize: 24, letterSpacing: '.4em', textAlign: 'center', color: C.ink,
              }}
            />
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut }}>
              Sent to the number you gave, if it is one they nominated.
            </div>
            {kinCodeFromOutbox && (
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
                Filled in from the demo outbox — in the demo there is no real SMS.
              </div>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 18, height: 48, padding: '0 26px', fontSize: 15.5 }}
            disabled={busy || code.length !== 6}
            onClick={() => void verify()}
          >
            {busy ? '…' : 'Continue'}
          </button>
        </>
      )}

      {error && <SignInProblem message={error} />}

      <div
        style={{
          marginTop: 22, padding: '13px 15px', borderRadius: 9,
          background: C.ochreBg, border: `1px solid ${C.ochreBorder}`,
        }}
      >
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.ochre }}>{t.no_id_note}</div>
      </div>
    </div>
  )
}
