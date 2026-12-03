import { useEffect, useState } from 'react'
import { StyleSheet, Text, TextInput, View } from 'react-native'
import { useAuth } from '../../../src/api/auth'
import { useApi } from '../../../src/api/provider'
import { otpCodeFromOutbox, useDemoOutbox } from '../../../src/api/queries'
import {
  applyJoiningStatus, isResumableJoiningStatus,
} from '../../../src/api/joiningStore'
import { forgetJoining, readJoining, rememberJoining } from '../storage'
import { dayFirst, naira, titleCase } from '../../../src/api/format'
import type { ConsentPreview, Enrolled, JoiningResolved, Tier } from '../../../src/api/types'
import { C } from '../../../src/theme/tokens'
import { Button, Card, Pick, Screen, Sub, Title } from '../ui'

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
 * Joining, on the handset (§4.2).
 *
 * The same five steps as the web twin, in one screen with local state rather
 * than URLs: find your record, confirm it, verify the code, choose a plan and
 * consent, enrolled. A member never signs in and never has an account — the
 * code goes to the phone number already on the payroll record, never to one
 * somebody typed — and the same identify → resolve → verify opens a fresh
 * session for a member who is already enrolled, who goes straight in and
 * never sees the consent screen.
 *
 * The session is short-lived and held in memory only: there is no refresh
 * token to keep, and closing the app ends it. See storage.ts.
 */
export function JoinScreen({ onIn }: { onIn: () => void }) {
  const {
    identify, sendJoiningCode, verifyJoiningCode, fetchConsentPreview,
    consent, enrolJoining, declineJoining, error, clearError,
  } = useAuth()
  const { api } = useApi()

  const [step, setStep] = useState<JoinStep>('identify')
  const [identifier, setIdentifier] = useState('')
  const [resolved, setResolved] = useState<JoiningResolved | null>(null)
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [devCode, setDevCode] = useState<string | null>(null)
  const [challengeIssuedAt, setChallengeIssuedAt] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<ConsentPreview | null>(null)
  const [tier, setTier] = useState<Tier | null>(null)
  const [enrolled, setEnrolled] = useState<Enrolled | null>(null)
  const [declined, setDeclined] = useState(false)
  const [busy, setBusy] = useState(false)
  const [resuming, setResuming] = useState(false)

  const joiningId = resolved?.joiningId ?? null

  /* Resume, on reopening mid-flow.
   *
   * Closing the app drops the in-memory state but not the handset: the
   * joining id and the matched record are held in MMKV, and the status read
   * says where the member left off, so the flow picks up at the record screen
   * instead of starting again. A joining that cannot resume is cleared. */
  useEffect(() => {
    const stored = readJoining()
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
          forgetJoining()
        }
      } catch {
        if (!cancelled) forgetJoining()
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
  const outbox = useDemoOutbox(undefined, step === 'code' && devCode === null && code.length < 6)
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
    clearError()
    try {
      const got = await identify(value)
      // Held across the app being closed, for the resume above.
      rememberJoining(got.joiningId, got)
      setResolved(got)
      setPreview(null)
      setStep('resolve')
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
      /* The echoed code is the first path — it fills the code field. Without
         it the code step polls the demo outbox instead; the time below is
         when to read codes from. */
      setDevCode(challenge.devCode ?? null)
      setChallengeIssuedAt(new Date(Date.now() - 60_000).toISOString())
      setCode(challenge.devCode ?? '')
      setStep('code')
    } finally {
      setBusy(false)
    }
  }

  const verify = async () => {
    if (!joiningId || !challengeId || busy) return
    setBusy(true)
    try {
      if (await verifyJoiningCode(joiningId, challengeId, code)) {
        setCode('')
        if (resolved?.status === 'enrolled') onIn()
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
    forgetJoining()
    setResolved(null)
    setChallengeId(null)
    setDevCode(null)
    setChallengeIssuedAt(null)
    setCode('')
    setPreview(null)
    setTier(null)
    setStep('identify')
  }

  const chosen = preview?.tiers.find((o) => o.tierId === tier) ?? null

  return (
    <Screen>
      <View style={s.mark}>
        <Text style={s.markText}>CSP</Text>
      </View>
      <Title style={{ marginTop: 20 }}>Civil Servant Protect</Title>

      {step === 'identify' && (
        <>
          <Sub>
            You join with the record your employer already holds. No account, no password — a code
            goes to the phone number on that record.
          </Sub>
          <Card style={{ marginTop: 20 }}>
            <Text style={s.label}>NIN or service number</Text>
            <TextInput
              style={s.input}
              value={identifier}
              onChangeText={(v) => {
                setIdentifier(v)
                clearError()
              }}
              placeholder="NIN or service number"
              placeholderTextColor={C.ghost2}
              autoComplete="off"
              autoCapitalize="none"
              accessibilityLabel="NIN or service number"
            />
            <Text style={s.note}>
              11-digit NIN, 16-character vNIN token, or your service (IPPIS) number. We look you up
              on the payroll record — nothing is created yet.
            </Text>
          </Card>
          <Button
            label="Find my record"
            onPress={() => void find()}
            busy={busy}
            disabled={identifier.trim() === '' || resuming}
            style={{ marginTop: 14 }}
          />
          {resuming && (
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.faint, marginTop: 12 }}>
              Picking up where you left off…
            </Text>
          )}
        </>
      )}

      {step === 'resolve' && resolved && (
        <>
          <Sub>Is this you?</Sub>
          {resolved.needsReview ? (
            <>
              <Card tone="ochre" style={{ marginTop: 20 }}>
                <Text style={{ color: C.ochreInk, fontSize: 14, lineHeight: 20, fontWeight: '700' }}>
                  This record needs a check by your HR officer
                </Text>
                <Text style={{ color: C.ochreInk, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
                  {reviewReasonText(resolved.reviewReason)} They will tell you what to bring.
                  Nothing has been decided against you — a mismatch is checked by a person, never
                  failed by the machine alone.
                </Text>
              </Card>
              <Button label="Start again" onPress={startAgain} style={{ marginTop: 14 }} />
            </>
          ) : (
            <>
              <Card style={{ marginTop: 20 }}>
                <Text style={{ fontSize: 19, fontWeight: '700', color: C.ink }}>
                  {resolved.fullName}
                </Text>
                <Text style={{ fontSize: 14, lineHeight: 22, color: C.mut, marginTop: 4 }}>
                  {resolved.mda}
                  {resolved.grade ? `\n${resolved.grade}` : ''}
                  {resolved.maskedPhone ? `\n${resolved.maskedPhone}` : ''}
                </Text>
                {resolved.status === 'enrolled' && resolved.cspId && (
                  <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 10 }}>
                    You are already a member — {resolved.cspId}. Verify to open your record.
                  </Text>
                )}
                {resolved.status === 'declined' && (
                  <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 10 }}>
                    You declined the invitation before. You can still join.
                  </Text>
                )}
              </Card>
              {!resolved.maskedPhone && (
                <Card tone="ochre" style={{ marginTop: 14 }}>
                  <Text style={{ color: C.ochreInk, fontSize: 14, lineHeight: 20 }}>
                    There is no phone number on your record, so no code can reach you. Join with HR
                    at your MDA instead — they will verify you in person.
                  </Text>
                </Card>
              )}
              <Button
                label="Yes — send me a code"
                onPress={() => void send()}
                busy={busy}
                disabled={!resolved.maskedPhone}
                style={{ marginTop: 14 }}
              />
              <Button label="This isn’t me" kind="quiet" onPress={startAgain} style={{ marginTop: 4 }} />
            </>
          )}
        </>
      )}

      {step === 'code' && resolved && (
        <>
          <Sub>
            We sent a six-digit code to {resolved.maskedPhone ?? 'the number on your record'}.
          </Sub>
          <Card style={{ marginTop: 20 }}>
            <Text style={s.label}>The code</Text>
            <TextInput
              style={[s.input, s.codeInput]}
              value={code}
              onChangeText={(v) => {
                setCode(v.replace(/\D/g, '').slice(0, 6))
                clearError()
              }}
              placeholder="······"
              placeholderTextColor={C.ghost2}
              keyboardType="number-pad"
              // Android fills this from the SMS itself, which saves the member
              // leaving the app to read it.
              autoComplete="sms-otp"
              textContentType="oneTimeCode"
              accessibilityLabel="The six-digit code"
            />
            <Text style={s.note}>
              The code expires in 5 minutes. Three wrong codes locks the number for fifteen
              minutes.
            </Text>
            {codeFromOutbox && (
              <Text style={s.note}>
                Filled in from the demo outbox — in the demo there is no real SMS.
              </Text>
            )}
          </Card>
          <Button
            label="Verify"
            onPress={() => void verify()}
            busy={busy}
            disabled={code.length < 6}
            style={{ marginTop: 14 }}
          />
          <Button
            label="Use a different record"
            kind="quiet"
            onPress={startAgain}
            style={{ marginTop: 4 }}
          />
        </>
      )}

      {step === 'consent' && resolved && (
        <>
          <Sub>
            {preview
              ? `${preview.fullName} · ${preview.mda}${preview.grade ? ` · ${preview.grade}` : ''}`
              : 'Loading your record…'}
          </Sub>
          {declined ? (
            <>
              <Card tone="green" style={{ marginTop: 20 }}>
                <Text style={{ color: C.gd, fontSize: 14, lineHeight: 20, fontWeight: '700' }}>
                  Recorded
                </Text>
                <Text style={{ color: C.mut, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
                  You have declined the invitation. Nothing changes about your employment or your
                  pay, and nobody will chase you. You can join at the next enrolment window.
                </Text>
              </Card>
              <Button label="Done" onPress={startAgain} style={{ marginTop: 14 }} />
            </>
          ) : (
            <>
              {preview?.tiers.map((o) => {
                const on = tier === o.tierId
                return (
                  <Pick
                    key={o.tierId}
                    head={`${o.name}${o.recommended ? ' · RECOMMENDED' : ''}`}
                    sub={`${naira(o.contributionMinor)} a month · family benefit ${naira(o.benefitMinor)}${o.takeHomeMinor != null ? ` · take-home ${naira(o.takeHomeMinor)}` : ''}`}
                    onPress={() => setTier(o.tierId)}
                    tone={on ? 'green' : 'plain'}
                  />
                )
              })}
              <Text style={{ fontSize: 13, lineHeight: 20, color: C.mut, marginTop: 16 }}>
                By continuing you agree that the scheme may check your identity against NIMC and
                IPPIS, deduct {chosen ? naira(chosen.contributionMinor) : 'the amount above'} a
                month from your pay, and administer your benefit. You can leave at any time —
                deductions stop from the next payroll.
              </Text>
              <Button
                label="Agree and enrol"
                onPress={() => void confirm()}
                busy={busy}
                disabled={!preview || !tier}
                style={{ marginTop: 14 }}
              />
              <Button
                label="I don’t want to join"
                kind="quiet"
                onPress={() => void decline()}
                style={{ marginTop: 4 }}
              />
            </>
          )}
        </>
      )}

      {step === 'done' && enrolled && (
        <>
          <Sub>You are enrolled</Sub>
          <Card tone="green" style={{ marginTop: 20 }}>
            <Text style={{ fontSize: 15.5, fontWeight: '700', color: C.gd }}>
              {titleCase(enrolled.tier)} plan · {naira(enrolled.contributionMinor)} a month
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: C.mut, marginTop: 4 }}>
              From {dayFirst(enrolled.memberSince)}, collected by payroll deduction. Your first
              contribution is deducted with next month’s pay.
            </Text>
            <Text style={[s.label, { marginTop: 14 }]}>Your CSP-ID</Text>
            <Text style={{ fontSize: 19, fontWeight: '600', color: C.ink }}>{enrolled.cspId}</Text>
          </Card>
          {!enrolled.beneficiariesNamed && (
            <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 14 }}>
              Name who should be paid, on the Beneficiaries screen — a member paying with nobody
              nominated is the one whose family waits.
            </Text>
          )}
          <Button label="Open my record" onPress={onIn} style={{ marginTop: 14 }} />
        </>
      )}

      {error ? (
        <Card tone="clay" style={{ marginTop: 14 }}>
          <Text style={{ color: C.clayInk, fontSize: 14, lineHeight: 20 }}>{error}</Text>
        </Card>
      ) : null}

    </Screen>
  )
}

const s = StyleSheet.create({
  mark: {
    width: 54, height: 54, borderRadius: 15, backgroundColor: C.g,
    alignItems: 'center', justifyContent: 'center', marginTop: 40,
  },
  markText: { color: C.surface, fontSize: 18, fontWeight: '700', letterSpacing: 0.5 },
  label: { fontSize: 12, color: C.mut, marginBottom: 6 },
  input: {
    fontSize: 19, color: C.ink, paddingVertical: 10, paddingHorizontal: 12,
    borderWidth: 1, borderColor: C.line3, borderRadius: 9, backgroundColor: C.surface,
    minHeight: 52,
  },
  codeInput: { fontSize: 26, letterSpacing: 8, textAlign: 'center' },
  note: { fontSize: 12.5, lineHeight: 19, color: C.faint, marginTop: 8 },
})
