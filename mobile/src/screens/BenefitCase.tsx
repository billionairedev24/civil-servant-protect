import { useState } from 'react'
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native'
import {
  amountForKind,
  BENEFIT_KINDS,
  DISABILITY_SUBTYPES,
  isSelfKind,
  REPORTER_RELATIONS,
  useBenefitCaseWizard,
} from '../../../src/api/benefit-case'
import type { BenefitKind } from '../../../src/api/types'
import { useBenefitAmounts, useSummary } from '../../../src/api/queries'
import { useLive } from '../../../src/api/live'
import { naira } from '../../../src/api/format'
import { docName } from '../../../src/components/docs'
import { C } from '../../../src/theme/tokens'
import { benefitKindName, disabilitySubtypeName, fill, useT } from '../../../src/i18n'
import { Button, Card, Kicker, Pick, Screen, Sub, Title } from '../ui'
import { pickDocument } from '../documents'

/**
 * Asking for a benefit, from a phone.
 *
 * The same four steps and the same `useBenefitCaseWizard` as the web — what
 * happened, who for, the papers, done. Only the document step is really
 * different: the web takes a dragged-in scan and this takes a photograph,
 * which is what a family actually has at the point they need to do this.
 *
 * Step 1 is a choice of the eight cover types, not a single "Someone has died":
 * death (natural), accidental death, accident, sickness, disability, temporary
 * disability, funeral advance, education support. The "who for" step follows
 * the kind — an accident, an illness, a disability or a temporary disability
 * is the member's own, so only "Myself" is offered there; a death, an
 * accidental death, a funeral or education support is reported by a
 * beneficiary or HR. The papers step lists whatever the server asks for
 * this kind, and the amount shown for the kind comes from
 * GET /v1/benefit-amounts for the member's tier — never a figure written here.
 */
export function BenefitCaseScreen({ onDone }: { onDone: () => void }) {
  const t = useT()
  const benefitCase = useBenefitCaseWizard()
  const [step, setStep] = useState(0)
  const [kindIdx, setKindIdx] = useState(0)
  const [relation, setRelation] = useState(0)

  // The kind's extra inputs: which disability, how many weeks off work, how
  // much the medical bills come to. They travel with the case when it opens.
  const [disabilitySubtype, setDisabilitySubtype] = useState('permanent_total')
  const [weeks, setWeeks] = useState('1')
  const [medicalBills, setMedicalBills] = useState('')
  const [roadAccident, setRoadAccident] = useState(false)

  const kind: BenefitKind = BENEFIT_KINDS[kindIdx] ?? 'death'
  const selfKind = isSelfKind(kind)
  // A self-kind allows only "Myself", so a relation picked for a death or a
  // funeral does not survive switching kinds.
  const whoOptions = selfKind ? [t.cl_o[1][0] ?? ''] : t.cl_o[1]
  const relationIdx = Math.min(relation, whoOptions.length - 1)

  const { data: summary } = useLive(useSummary())
  const { data: amounts, failed: amountsFailed } = useLive(useBenefitAmounts())
  // Disability follows the sub-type, temporary disability the weeks, accident
  // the bills — each updating live as the member changes them.
  const amount = amountForKind(amounts, kind, summary?.benefit.contributionMinor, {
    disabilitySubtype,
    weeks: Number(weeks) || 1,
    medicalBillsNaira: medicalBills.trim() === '' ? null : Number(medicalBills),
  })
  // No amount is shown when it cannot be known: the endpoint failed, or the
  // member's tier is not one it quotes. A guessed figure on this screen is
  // worse than none.
  const amountsError = amountsFailed || (amounts != null && summary != null && amount == null)

  const titles = [t.cl_q[0], t.cl_q[1], t.cl_q[2], t.cl_q[4]]
  const subtitles = [
    t.cl_h[0],
    selfKind ? t.ph_ben2_who_self_h : t.cl_h[1],
    t.cl_h[2],
    null,
  ]
  const ctas = [t.cl_cta[0], t.cl_cta[1], t.cl_cta[2], t.cl_cta[4]]

  const docs = benefitCase.ref ? benefitCase.requiredDocs : []
  const sending = Object.values(benefitCase.docState).includes('sending')

  const next = async () => {
    // The case comes into existence here: the server decides which papers it
    // wants, and cannot decide before it knows who is asking and what for.
    // The kind's extra inputs travel with it.
    if (step === 1) {
      const answers: Record<string, unknown> = {}
      if (kind === 'disability') answers.disability_subtype = disabilitySubtype
      if (kind === 'temporary_disability') answers.weeks = Number(weeks) || 1
      if (kind === 'accident' && medicalBills.trim() !== '') answers.medical_bills = Number(medicalBills)
      if ((kind === 'accident' || kind === 'accidental_death') && roadAccident) answers.road_accident = true
      const opened = await benefitCase.open(REPORTER_RELATIONS[relationIdx] ?? 'next_of_kin', kind, answers)
      if (!opened && benefitCase.error) return
    }
    if (step < 3) return setStep(step + 1)
    benefitCase.reset()
    setStep(0)
    onDone()
  }

  const attach = async (docKey: string) => {
    const file = await pickDocument(t)
    if (!file) return
    await benefitCase.send(docKey, file)
  }

  return (
    <Screen>
      <Text style={s.step}>{fill(t.ph_case_step, { step: String(step + 1), total: '4' })}</Text>
      <Title>{titles[step]}</Title>
      {/* Not on the last step: `cl_h[4]` carries the mockup's case reference
          in all five languages, which would print above the member's real one.
          The web screen has the same guard and the same note. */}
      {step < 3 && subtitles[step] != null && <Sub>{subtitles[step]}</Sub>}

      {step === 0 && (
        <View style={{ marginTop: 8 }}>
          {BENEFIT_KINDS.map((k, i) => (
            <Pick
              key={k}
              head={benefitKindName(t, k)}
              onPress={() => {
                setKindIdx(i)
                setRelation(0)
              }}
              tone={kindIdx === i ? 'green' : 'plain'}
            />
          ))}

          {kind === 'disability' && (
            <View style={{ marginTop: 6 }}>
              <Text style={s.inputLabel}>{t.ben2_dis_subtype_label}</Text>
              {DISABILITY_SUBTYPES.map((s) => (
                <Pick
                  key={s}
                  head={disabilitySubtypeName(t, s)}
                  onPress={() => setDisabilitySubtype(s)}
                  tone={disabilitySubtype === s ? 'green' : 'plain'}
                />
              ))}
            </View>
          )}

          {kind === 'temporary_disability' && (
            <View style={{ marginTop: 6 }}>
              <Text style={s.inputLabel}>{t.ben2_weeks_label}</Text>
              <TextInput
                style={s.input}
                keyboardType="number-pad"
                value={weeks}
                onChangeText={(v) => {
                  const digits = v.replace(/[^\d]/g, '')
                  if (digits === '') return setWeeks('')
                  const max = amounts?.temporary_disability?.max_weeks ?? 12
                  setWeeks(String(Math.min(Math.max(Number(digits), 1), max)))
                }}
                onBlur={() => {
                  if (weeks === '') setWeeks('1')
                }}
              />
            </View>
          )}

          {kind === 'accident' && (
            <View style={{ marginTop: 6 }}>
              <Text style={s.inputLabel}>{t.ben2_bills_label}</Text>
              <TextInput
                style={s.input}
                keyboardType="number-pad"
                value={medicalBills}
                onChangeText={(v) => setMedicalBills(v.replace(/[^\d]/g, ''))}
                placeholder="0"
                placeholderTextColor={C.faint}
              />
            </View>
          )}

          {(kind === 'accident' || kind === 'accidental_death') && (
            <View style={{ marginTop: 6 }}>
              <Pick
                head={t.ben2_road_label}
                onPress={() => setRoadAccident(!roadAccident)}
                tone={roadAccident ? 'green' : 'plain'}
              />
            </View>
          )}

          {amountsError ? (
            <Card tone="ochre" style={{ marginTop: 14 }}>
              <Text style={{ color: C.ochreInk, fontSize: 13.5, lineHeight: 20 }}>
                {t.ph_ben2_amounts_error}
              </Text>
            </Card>
          ) : amount != null ? (
            <Card tone="green" style={{ marginTop: 14 }}>
              <Kicker>{t.ph_ben2_amount_label}</Kicker>
              <Text style={s.amount}>{naira(amount)}</Text>
              {kind === 'funeral_advance' && (
                <Text style={s.amountNote}>{t.ph_ben2_funeral_note}</Text>
              )}
            </Card>
          ) : null}
        </View>
      )}

      {step === 1 && (
        <View style={{ marginTop: 8 }}>
          {whoOptions.map((label, i) => (
            <Pick
              key={label}
              head={label}
              onPress={() => setRelation(i)}
              tone={relationIdx === i ? 'green' : 'plain'}
            />
          ))}
        </View>
      )}

      {step === 2 && (
        <View style={{ marginTop: 8 }}>
          {docs.length === 0 ? (
            <Card tone="ochre">
              <Text style={{ color: C.ochreInk, fontSize: 13.5, lineHeight: 20 }}>
                {t.ph_case_no_api}
              </Text>
            </Card>
          ) : (
            docs.map((key) => {
              const state = benefitCase.docState[key] ?? 'waiting'
              const done = state === 'received'
              return (
                <Card key={key} tone={done ? 'green' : state === 'failed' ? 'clay' : 'plain'}>
                  <View style={s.docRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.docName}>{docName(key, t)}</Text>
                      <Text style={s.docState}>
                        {done
                          ? t.doc_received
                          : state === 'failed'
                            ? t.doc_failed
                            : state === 'sending'
                              ? t.doc_sending
                              : t.ph_doc_camera}
                      </Text>
                    </View>
                    <Button
                      label={done ? t.doc_replace : t.doc_add}
                      kind="secondary"
                      busy={state === 'sending'}
                      onPress={() => void attach(key)}
                      style={{ minHeight: 44, paddingHorizontal: 16 }}
                    />
                  </View>
                </Card>
              )
            })
          )}

          {docs.length > 0 && (
            <Text style={[s.outstanding, { color: benefitCase.outstanding === 0 ? C.g : C.ochre }]}>
              {benefitCase.outstanding === 0
                ? t.doc_all_in
                : benefitCase.outstanding === 1
                  ? t.doc_outstanding_one
                  : fill(t.doc_outstanding_many, { n: String(benefitCase.outstanding) })}
            </Text>
          )}
          <Sub>{t.doc_photograph_note}</Sub>
        </View>
      )}

      {step === 3 && (
        <View style={{ marginTop: 14 }}>
          <Card tone="green">
            <Kicker>{t.claim_ref}</Kicker>
            <Text style={s.ref}>{benefitCase.ref ?? '—'}</Text>
          </Card>
          <Sub>{t.assessor_note}</Sub>
        </View>
      )}

      {benefitCase.error ? (
        <Card tone="clay" style={{ marginTop: 14 }}>
          <Text style={{ color: C.clayInk, fontSize: 13.5, lineHeight: 20 }}>{benefitCase.error}</Text>
        </Card>
      ) : null}

      <View style={{ flex: 1 }} />

      <Button
        label={benefitCase.opening ? t.benefit_case_opening : ctas[step]}
        onPress={() => {
          if (step === 2 && docs.length > 0 && benefitCase.outstanding > 0) {
            // A case finished with papers outstanding sits at
            // reported and nobody is told why.
            Alert.alert(t.ph_case_send_first)
            return
          }
          void next()
        }}
        busy={benefitCase.opening || sending}
        style={{ marginTop: 20 }}
      />
      {step > 0 && step < 3 && (
        <Button label={t.back} kind="quiet" onPress={() => setStep(step - 1)} style={{ marginTop: 4 }} />
      )}
    </Screen>
  )
}

const s = StyleSheet.create({
  step: { fontSize: 12, letterSpacing: 1, color: C.faint, fontWeight: '700', marginTop: 8 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: C.mut, marginTop: 8, marginBottom: 6 },
  input: {
    borderWidth: 1.5, borderColor: C.line, borderRadius: 10, backgroundColor: C.white,
    paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.ink,
  },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  docName: { fontSize: 15.5, fontWeight: '600', color: C.ink },
  docState: { fontSize: 13, color: C.mut, marginTop: 2 },
  outstanding: { fontSize: 14, fontWeight: '600', marginTop: 12 },
  ref: { fontSize: 22, fontWeight: '700', color: C.gd, marginTop: 6, letterSpacing: 0.5 },
  amount: { fontSize: 28, fontWeight: '700', color: C.gd, marginTop: 6, letterSpacing: -0.5 },
  amountNote: { fontSize: 13, lineHeight: 19, color: C.gInk, marginTop: 6 },
})
