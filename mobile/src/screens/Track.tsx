import { StyleSheet, Text, View } from 'react-native'
import { useBenefitCase, useMyBenefitCases } from '../../../src/api/queries'
import { useLive } from '../../../src/api/live'
import { dayFirst, naira } from '../../../src/api/format'
import { docName } from '../../../src/components/docs'
import { C } from '../../../src/theme/tokens'
import { benefitKindName, fill, useT } from '../../../src/i18n'
import { Loading, Card, Kicker, Screen, Sub, Table, TableHeader, TableRow, Title } from '../ui'

/**
 * Where a benefit case has got to.
 *
 * Two reads, in order, exactly as the web does it: the app cannot ask for a
 * case it does not know the reference of — somebody who opened one on another
 * phone, or last month, has nothing in this session to look it up with — so the
 * list comes first and the newest case is the one being tracked.
 *
 * The timeline is the case's own audit trail rather than a five-step picture
 * drawn beside it. That trail is the product's whole differentiator: every
 * stage time-stamped, and none of them editable afterwards.
 */
export function BenefitCaseTrackScreen() {
  const t = useT()
  const { data: mine } = useLive(useMyBenefitCases())
  // The detail waits for the list: a reference taken before the list loads is
  // a reference to a case this member may not have.
  const ref = mine?.cases[0]?.ref ?? ''
  const { data: benefitCase, failed } = useLive(useBenefitCase(ref))

  if (!mine || !benefitCase) {
    if (mine && mine.cases.length === 0) {
      return (
        <Screen>
          <Title>{t.claim_status}</Title>
          <Sub>{t.ph_track_none}</Sub>
        </Screen>
      )
    }
    return (
      <Screen>
        <Title>{t.claim_status}</Title>
        {failed ? <Sub>{fill(t.sh_notlive_template, { what: t.sh_notlive_what_benefit_request })}</Sub> : <Loading label={t.loading} />}
      </Screen>
    )
  }

  return (
    <Screen>
      <Text style={s.ref}>{benefitCase.ref}</Text>
      {/* What the case is for: a death, an accident, an illness, a disability,
          a funeral advance. The subtitle below used to assume death for every
          case — the ₦250,000 first part of the family benefit — which is only
          true of a death case, so other kinds get the neutral line instead. */}
      <Text style={s.kind}>{benefitKindName(t, benefitCase.kind)}</Text>
      <Title>{naira(benefitCase.amountMinor)}</Title>
      <Sub>{benefitCase.kind === 'death' || benefitCase.kind == null ? t.claim_status_sub : t.ph_ben2_track_sub}</Sub>

      {failed && (
        <Card tone="ochre">
          <Text style={{ color: C.ochreInk, fontSize: 13.5, lineHeight: 20 }}>
            {fill(t.sh_notlive_template, { what: t.sh_notlive_what_benefit_request })}
          </Text>
        </Card>
      )}

      <Kicker>{t.ph_track_happened_kicker}</Kicker>
      <View style={{ marginTop: 10 }}>
        {benefitCase.stages.map((stage, i) => (
          <View key={`${stage.key}-${i}`} style={s.stage}>
            <View style={[s.dot, stage.state === 'done' && { backgroundColor: C.g }]} />
            <View style={{ flex: 1 }}>
              {/* The translated stage titles stay — a bereaved family should
                  read "We are checking them", not `verifying` — but which one
                  is current, and when each happened, comes from the record. */}
              <Text style={s.stageTitle}>{t.stages[i] ?? t.sh_unknown_stage}</Text>
              <Text style={s.stageWhen}>
                {stage.at ? dayFirst(stage.at) : (t.stage_when[i] ?? '')}
                {stage.note ? ` · ${stage.note}` : ''}
              </Text>
            </View>
          </View>
        ))}
      </View>

      <Kicker>{t.ph_track_papers_kicker}</Kicker>
      <Table>
        <TableHeader left={t.ph_table_paper} right={t.ph_table_status} />
        {benefitCase.documents.map((doc, i) => (
          <TableRow key={doc.key} last={i === benefitCase.documents.length - 1}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.docName}>{docName(doc.key, t)}</Text>
            </View>
            <Text style={[s.docState, { color: doc.state === 'received' ? C.g : C.ochre }]}>
              {doc.state === 'received' ? t.ph_track_doc_received : t.ph_track_doc_waiting}
            </Text>
          </TableRow>
        ))}
      </Table>

      <Sub>{t.audit_note}</Sub>
    </Screen>
  )
}

const s = StyleSheet.create({
  ref: { fontSize: 12, letterSpacing: 1.4, color: C.faint, fontWeight: '700', marginTop: 8 },
  kind: {
    fontSize: 12, letterSpacing: 1.4, color: C.faint, fontWeight: '700',
    marginTop: 6, textTransform: 'uppercase',
  },
  stage: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingBottom: 16 },
  dot: {
    width: 11, height: 11, borderRadius: 6, marginTop: 4,
    backgroundColor: C.ghost2,
  },
  stageTitle: { fontSize: 15.5, fontWeight: '600', color: C.ink },
  stageWhen: { fontSize: 12.5, lineHeight: 18, color: C.faint, marginTop: 2 },
  docName: { fontSize: 14, color: C.ink },
  docState: { fontSize: 10.5, fontWeight: '700', letterSpacing: 0.8 },
})
