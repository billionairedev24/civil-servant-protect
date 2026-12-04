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
import { LANGS, fill, reviewReasonText, useT, type Lang } from '../../../src/i18n'
import { Button, Card, Kicker, Pick, Screen, Sub, Title } from '../ui'

type JoinStep = 'identify' | 'resolve' | 'code' | 'consent' | 'done'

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
export function JoinScreen({
  onIn, lang, setLang,
}: {
  onIn: () => void
  lang: Lang
  setLang: (l: Lang) => void
}) {
  const t = useT()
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

      {/*
        The language picker, before sign-in: a member who cannot read English
        cannot reach the More screen to change it afterwards, so it lives here
        on every step of the join. Same control as the More screen's.
      */}
      <View style={{ marginTop: 16 }}>
        <Kicker>{t.ph_join_choose_language}</Kicker>
        <View style={s.langs}>
          {LANGS.map(([code, name]) => {
            const on = lang === code
            return (
              <Text
                key={code}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => setLang(code as Lang)}
                style={[s.lang, on && { borderColor: C.g, backgroundColor: C.gTint, color: C.gd }]}
              >
                {name}
              </Text>
            )
          })}
        </View>
      </View>

      {step === 'identify' && (
        <>
          <Sub>
            {t.ph_join_find_sub}
          </Sub>
          <Card style={{ marginTop: 20 }}>
            <Text style={s.label}>{t.ph_join_id_placeholder}</Text>
            <TextInput
              style={s.input}
              value={identifier}
              onChangeText={(v) => {
                setIdentifier(v)
                clearError()
              }}
              placeholder={t.ph_join_id_placeholder}
              placeholderTextColor={C.ghost2}
              autoComplete="off"
              autoCapitalize="none"
              accessibilityLabel={t.ph_join_id_placeholder}
            />
            <Text style={s.note}>
              {t.ph_join_id_hint}
            </Text>
          </Card>
          <Button
            label={t.ph_join_find_btn}
            onPress={() => void find()}
            busy={busy}
            disabled={identifier.trim() === '' || resuming}
            style={{ marginTop: 14 }}
          />
          {resuming && (
            <Text style={{ fontSize: 12.5, lineHeight: 19, color: C.faint, marginTop: 12 }}>
              {t.ph_join_resuming}
            </Text>
          )}
        </>
      )}

      {step === 'resolve' && resolved && (
        <>
          <Sub>{t.e0_title}</Sub>
          {resolved.needsReview ? (
            <>
              <Card tone="ochre" style={{ marginTop: 20 }}>
                <Text style={{ color: C.ochreInk, fontSize: 14, lineHeight: 20, fontWeight: '700' }}>
                  {t.ph_join_review_title}
                </Text>
                <Text style={{ color: C.ochreInk, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
                  {reviewReasonText(t, resolved.reviewReason)} {t.ph_join_review_rest}
                </Text>
              </Card>
              <Button label={t.ph_join_start_again} onPress={startAgain} style={{ marginTop: 14 }} />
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
                    {fill(t.ph_join_already_member, { cspId: resolved.cspId })}
                  </Text>
                )}
                {resolved.status === 'declined' && (
                  <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 10 }}>
                    {t.ph_join_declined_before}
                  </Text>
                )}
              </Card>
              {!resolved.maskedPhone && (
                <Card tone="ochre" style={{ marginTop: 14 }}>
                  <Text style={{ color: C.ochreInk, fontSize: 14, lineHeight: 20 }}>
                    {t.ph_join_no_phone}
                  </Text>
                </Card>
              )}
              <Button
                label={t.ph_join_send_code}
                onPress={() => void send()}
                busy={busy}
                disabled={!resolved.maskedPhone}
                style={{ marginTop: 14 }}
              />
              <Button label={t.ph_join_not_me} kind="quiet" onPress={startAgain} style={{ marginTop: 4 }} />
            </>
          )}
        </>
      )}

      {step === 'code' && resolved && (
        <>
          <Sub>
            {fill(t.ph_join_code_sent, { phone: resolved.maskedPhone ?? t.ph_join_no_number })}.
          </Sub>
          <Card style={{ marginTop: 20 }}>
            <Text style={s.label}>{t.ph_join_code_label}</Text>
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
              accessibilityLabel={t.ph_join_code_kicker}
            />
            <Text style={s.note}>
              {t.ph_join_code_expiry}
            </Text>
            {codeFromOutbox && (
              <Text style={s.note}>
                {t.ph_join_outbox_note}
              </Text>
            )}
          </Card>
          <Button
            label={t.ph_join_verify}
            onPress={() => void verify()}
            busy={busy}
            disabled={code.length < 6}
            style={{ marginTop: 14 }}
          />
          <Button
            label={t.ph_join_diff_record}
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
              : t.sh_loading_record}
          </Sub>
          {declined ? (
            <>
              <Card tone="green" style={{ marginTop: 20 }}>
                <Text style={{ color: C.gd, fontSize: 14, lineHeight: 20, fontWeight: '700' }}>
                  {t.ph_join_declined_title}
                </Text>
                <Text style={{ color: C.mut, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
                  {t.ph_join_declined_body}
                </Text>
              </Card>
              <Button label={t.ph_join_done} onPress={startAgain} style={{ marginTop: 14 }} />
            </>
          ) : (
            <>
              {preview?.tiers.map((o) => {
                const on = tier === o.tierId
                return (
                  <Pick
                    key={o.tierId}
                    head={`${o.name}${o.recommended ? ` · ${t.ph_join_recommended}` : ''}`}
                    sub={`${fill(t.ph_join_tier_line, {
                      amount: naira(o.contributionMinor),
                      benefit: naira(o.benefitMinor),
                    })}${o.takeHomeMinor != null ? fill(t.ph_join_tier_takehome, { amount: naira(o.takeHomeMinor) }) : ''}`}
                    onPress={() => setTier(o.tierId)}
                    tone={on ? 'green' : 'plain'}
                  />
                )
              })}
              <Text style={{ fontSize: 13, lineHeight: 20, color: C.mut, marginTop: 16 }}>
                {fill(t.ph_join_consent_body, {
                  amount: chosen ? naira(chosen.contributionMinor) : t.ph_join_consent_amount,
                })}
              </Text>
              <Button
                label={t.ph_join_agree}
                onPress={() => void confirm()}
                busy={busy}
                disabled={!preview || !tier}
                style={{ marginTop: 14 }}
              />
              <Button
                label={t.ph_join_decline}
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
          <Sub>{t.ph_join_enrolled_title}</Sub>
          <Card tone="green" style={{ marginTop: 20 }}>
            <Text style={{ fontSize: 15.5, fontWeight: '700', color: C.gd }}>
              {fill(t.ph_join_enrolled_plan, {
                tier: titleCase(enrolled.tier),
                amount: naira(enrolled.contributionMinor),
              })}
            </Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: C.mut, marginTop: 4 }}>
              {fill(t.ph_join_enrolled_from, { date: dayFirst(enrolled.memberSince) })}
            </Text>
            <Text style={[s.label, { marginTop: 14 }]}>{t.your_id}</Text>
            <Text style={{ fontSize: 19, fontWeight: '600', color: C.ink }}>{enrolled.cspId}</Text>
          </Card>
          {!enrolled.beneficiariesNamed && (
            <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 14 }}>
              {t.ph_join_name_benes_screen}
            </Text>
          )}
          <Button label={t.ph_join_open_record} onPress={onIn} style={{ marginTop: 14 }} />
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
  langs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  lang: {
    minHeight: 44, paddingHorizontal: 16, paddingVertical: 11,
    borderWidth: 1.5, borderColor: C.line3, borderRadius: 10,
    backgroundColor: C.white, color: C.ink, fontSize: 15, fontWeight: '600',
    overflow: 'hidden',
  },
  input: {
    fontSize: 19, color: C.ink, paddingVertical: 10, paddingHorizontal: 12,
    borderWidth: 1, borderColor: C.line3, borderRadius: 9, backgroundColor: C.surface,
    minHeight: 52,
  },
  codeInput: { fontSize: 26, letterSpacing: 8, textAlign: 'center' },
  note: { fontSize: 12.5, lineHeight: 19, color: C.faint, marginTop: 8 },
})
