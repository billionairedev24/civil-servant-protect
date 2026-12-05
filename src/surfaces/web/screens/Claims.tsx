import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { Kicker, Mono, RecordRow } from '../../../components/primitives'
import { useBenefitCase, useBenefitAmounts, useMyBenefitCases, useSummary } from '../../../api/queries'
import {
  amountForKind,
  BENEFIT_KINDS,
  DISABILITY_SUBTYPES,
  isSelfKind,
  useBenefitCaseWizard,
} from '../../../api/benefit-case'
import type { BenefitKind } from '../../../api/types'
import { webFile } from '../../../api/client'
import { DocumentPicker, docName } from '../../../components/DocumentPicker'
import { BenefitBreakdown, breakdownRows } from '../../../components/BenefitBreakdown'
import { disabilitySubtypeName, fill, type Strings } from '../../../i18n'
import { NotLive, dayFirst, naira, useLive } from '../../../api/live'
import { C, MONO } from '../../../theme/tokens'
import { PageTitle, Panel } from '../../../components/surface'
import { useWeb } from '../state'

const CL_ICONS = [
  ['ph ph-flower-lotus', 'ph ph-car', 'ph ph-first-aid-kit', 'ph ph-heartbeat', 'ph ph-wheelchair', 'ph ph-clock-countdown', 'ph ph-hand-heart', 'ph ph-graduation-cap'],
  ['ph ph-user', 'ph ph-heart', 'ph ph-flower-lotus'],
]

/**
 * The eight cover types, in the order the wizard lists them. The wire values
 * are the shared contract — every benefit worker builds to these.
 */
function kindLabelFor(kind: BenefitKind, t: Strings): string {
  return {
    death: t.mw_ben2_kind_death,
    accidental_death: t.mw_ben2_kind_accidental_death,
    accident: t.mw_ben2_kind_accident,
    sickness: t.mw_ben2_kind_sickness,
    disability: t.mw_ben2_kind_disability,
    temporary_disability: t.mw_ben2_kind_temporary_disability,
    funeral_advance: t.mw_ben2_kind_funeral_advance,
    education_support: t.mw_ben2_kind_education_support,
  }[kind]
}

/** The type as a name — "Death benefit", for the summary and track screens.
 * Takes the wire string (the server sends a string, and a case opened before
 * kinds existed has none) and defaults to death, like the console's kindLabel. */
function typeNameFor(kind: string, t: Strings): string {
  switch (kind) {
    case 'accidental_death':
      return t.mw_ben2_type_accidental_death
    case 'accident':
      return t.mw_ben2_type_accident
    case 'sickness':
      return t.mw_ben2_type_sickness
    case 'disability':
      return t.mw_ben2_type_disability
    case 'temporary_disability':
      return t.mw_ben2_type_temporary_disability
    case 'education_support':
      return t.mw_ben2_type_education_support
    case 'funeral_advance':
      return t.mw_ben2_type_funeral_advance
    default:
      return t.mw_ben2_type_death
  }
}

/**
 * The one input style on this screen — the password fields' style from the
 * settings page (7020444). The `field` class the wizard inputs used to carry
 * has no definition anywhere in the app, so they rendered as bare
 * browser-default boxes.
 */
const FIELD: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '11px 12px',
  border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 15,
}

/**
 * Benefit-case wizard. Same five steps as the phone, but the document step
 * takes real scans up to 10 MB rather than camera photos — both land in the
 * same store with the same OCR pass.
 *
 * Step 1 is a choice of eight cover types, not one fixed death: the kind
 * decides who can report it, which papers the server asks for, and the amount
 * — which comes from GET /v1/benefit-amounts for the member's tier, never
 * from a figure held here. A member reports an accident, a sickness, a
 * disability or a temporary disability for themselves; a death, an accidental
 * death, a funeral advance or education support is reported by their spouse
 * or by somebody they named.
 */
export function WebBenefitCase() {
  const { t, clStep, cl, set, go } = useWeb()
  const benefitCase = useBenefitCaseWizard()

  // The kind this request is for, from the first step's choice.
  const kind: BenefitKind = BENEFIT_KINDS[cl[0]] ?? 'death'
  // Accident, sickness, disability and temporary disability happen to the
  // member; a death, an accidental death, a funeral advance or education
  // support is reported by somebody else.
  const selfKind = isSelfKind(kind)
  // The kind's extra inputs: which disability, how many weeks off work, how
  // much the medical bills come to. They travel with the case when it opens.
  const [disabilitySubtype, setDisabilitySubtype] = useState('permanent_total')
  const [weeks, setWeeks] = useState(1)
  const [medicalBills, setMedicalBills] = useState('')
  const [roadAccident, setRoadAccident] = useState(false)
  // Reuses the existing `cl_o[1]` labels: myself + spouse for a self request,
  // spouse + a member who has died for a family one.
  const whoOptions = selfKind
    ? [t.cl_o[1][0] ?? '', t.cl_o[1][1] ?? '']
    : [t.cl_o[1][1] ?? '', t.cl_o[1][2] ?? '']
  const whoRelations = selfKind ? ['self', 'spouse'] : ['spouse', 'next_of_kin']

  // The server's list for this case: empty until the case is opened.
  const docs = benefitCase.ref ? benefitCase.requiredDocs : []
  const { data: summary } = useLive(useSummary())
  // What this kind pays for this member's tier, in minor units. Read on load;
  // an unreachable endpoint is an error on screen, never a figure from this
  // build. Disability follows the sub-type, temporary disability the weeks,
  // accident the bills — each updating live as the member changes them.
  const amountsQuery = useBenefitAmounts()
  const amountMinor = amountForKind(amountsQuery.data, kind, summary?.benefit.contributionMinor, {
    disabilitySubtype,
    weeks,
    medicalBillsNaira: medicalBills.trim() === '' ? null : Number(medicalBills),
  })
  const receivedDocs = docs.filter((k) => benefitCase.docState[k] === 'received').length
  // The summary step shows only what the case and the member record actually
  // hold. There is no bank account on the record the API exposes, so no
  // "Paid to" row — that needs a backend endpoint.
  const caseSummary: [string, string][] = [
    [t.sum_k[0], typeNameFor(kind, t)],
    [t.sum_k[1], summary ? `${summary.member.fullName} · ${summary.member.cspId}` : '—'],
    [t.sum_k[2], whoOptions[cl[1]] ?? '—'],
    [t.sum_k[3], fill(t.mw_docs_uploaded, { done: String(receivedDocs), total: String(docs.length) })],
    ...(kind === 'disability'
      ? [[t.ben2_dis_subtype_label, disabilitySubtypeName(t, disabilitySubtype)] as [string, string]]
      : []),
    ...(kind === 'temporary_disability'
      ? [[t.ben2_weeks_label, String(weeks)] as [string, string]]
      : []),
    ...(kind === 'accident' && medicalBills.trim() !== ''
      ? [[t.ben2_bills_label, naira(Number(medicalBills) * 100)] as [string, string]]
      : []),
    [
      t.mw_ben2_amount_label,
      amountMinor != null
        ? naira(amountMinor)
        : amountsQuery.isError
          ? t.mw_ben2_amounts_error
          : '—',
    ],
    ...breakdownRows(kind, amountsQuery.data, summary?.benefit.contributionMinor, null, t),
  ]
  const busy = benefitCase.opening || Object.values(benefitCase.docState).includes('sending')

  const next = async () => {
    // The case is created on the way out of "who for": the server decides
    // which papers it wants, and it needs the reporter's relation — and the
    // kind — to decide. The kind's extra inputs travel with it.
    if (clStep === 1) {
      const answers: Record<string, unknown> = {}
      if (kind === 'disability') answers.disability_subtype = disabilitySubtype
      if (kind === 'temporary_disability') answers.weeks = weeks
      if (kind === 'accident' && medicalBills.trim() !== '') answers.medical_bills = Number(medicalBills)
      if ((kind === 'accident' || kind === 'accidental_death') && roadAccident) answers.road_accident = true
      const opened = await benefitCase.open(whoRelations[cl[1]] ?? 'next_of_kin', kind, answers)
      if (benefitCase.error && !opened) return
    }
    if (clStep < 4) return set({ clStep: clStep + 1 })
    set({ clStep: 0 })
    benefitCase.reset()
    go('track')
  }

  return (
    <div className="rise page">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        {t.cl_q.map((_, i) => (
          <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ height: 4, borderRadius: 99, background: i <= clStep ? C.g : C.line }} />
            <Mono
              size={9.5}
              color={i === clStep ? C.gd : C.faint}
              weight={i === clStep ? 600 : 400}
              style={{ letterSpacing: '.06em' }}
            >
              {`0${i + 1}`}
            </Mono>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 20 }}>
        <PageTitle>{t.cl_q[clStep]}</PageTitle>
      </div>
      {/* See the note on the phone screen: `cl_h[4]` carries the mockup's case
          number, which would print above the member's real one. */}
      {clStep < 4 && (
        <div style={{ fontSize: 14, lineHeight: 1.5, color: C.mut, marginTop: 5 }}>
          {clStep === 1
            ? selfKind
              ? t.mw_ben2_who_sub_self
              : t.mw_ben2_who_sub_family
            : t.cl_h[clStep]}
        </div>
      )}

      {clStep < 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 18, maxWidth: 560 }}>
          {(clStep === 0 ? BENEFIT_KINDS.map((k) => kindLabelFor(k, t)) : whoOptions).map((label, i) => {
            const on = cl[clStep] === i
            return (
              <button
                key={label}
                type="button"
                className="pick"
                onClick={() => {
                  const next = cl.slice()
                  next[clStep] = i
                  // A new kind gets a fresh "who": the options themselves
                  // change, so a carried-over choice would point at the
                  // wrong person.
                  if (clStep === 0) next[1] = 0
                  set({ cl: next })
                }}
                style={{
                  gap: 12, padding: 16, borderRadius: 11,
                  border: `1.5px solid ${on ? C.g : C.line3}`,
                  background: on ? C.gTint : C.white,
                }}
              >
                <Icon name={CL_ICONS[clStep]?.[i] ?? 'ph ph-circle'} size={20} color={C.g} />
                <span style={{ flex: 1, minWidth: 0, fontSize: 15.5, fontWeight: 600 }}>{label}</span>
                <Icon name="ph ph-arrow-right" size={16} color={C.faint} />
              </button>
            )
          })}
          {clStep === 0 && kind === 'disability' && (
            <label style={{ display: 'block', marginTop: 14, maxWidth: 560 }}>
              <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                {t.ben2_dis_subtype_label}
              </span>
              <select
                value={disabilitySubtype}
                onChange={(e) => setDisabilitySubtype(e.target.value)}
                style={FIELD}
              >
                {DISABILITY_SUBTYPES.map((s) => (
                  <option key={s} value={s}>{disabilitySubtypeName(t, s)}</option>
                ))}
              </select>
            </label>
          )}
          {clStep === 0 && kind === 'temporary_disability' && (
            <label style={{ display: 'block', marginTop: 14, maxWidth: 560 }}>
              <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                {t.ben2_weeks_label}
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={amountsQuery.data?.temporary_disability?.max_weeks ?? 12}
                value={weeks}
                onChange={(e) => {
                  const n = Number(e.target.value.replace(/[^\d]/g, '') || '1')
                  const max = amountsQuery.data?.temporary_disability?.max_weeks ?? 12
                  setWeeks(Math.min(Math.max(n, 1), max))
                }}
                style={FIELD}
              />
            </label>
          )}
          {clStep === 0 && kind === 'accident' && (
            <label style={{ display: 'block', marginTop: 14, maxWidth: 560 }}>
              <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                {t.ben2_bills_label}
              </span>
              <input
                inputMode="numeric"
                value={medicalBills}
                onChange={(e) => setMedicalBills(e.target.value.replace(/[^\d]/g, ''))}
                placeholder="0"
                style={FIELD}
              />
            </label>
          )}
          {clStep === 0 && (kind === 'accident' || kind === 'accidental_death') && (
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 14, maxWidth: 560, fontSize: 14 }}>
              <input type="checkbox" checked={roadAccident} onChange={(e) => setRoadAccident(e.target.checked)} />
              {t.ben2_road_label}
            </label>
          )}
          {clStep === 0 && (
            <div style={{ fontSize: 13.5, lineHeight: 1.55, marginTop: 4, color: C.mut }}>
              {amountsQuery.isError ? (
                <span style={{ color: C.clayInk }}>{t.mw_ben2_amounts_error}</span>
              ) : amountMinor != null ? (
                <>
                  <span style={{ fontWeight: 600, color: C.ink }}>
                    {fill(t.mw_ben2_amount_line, {
                      type: typeNameFor(kind, t),
                      amount: naira(amountMinor),
                    })}
                  </span>
                  {kind === 'funeral_advance' && (
                    <span style={{ display: 'block', marginTop: 3 }}>{t.mw_ben2_funeral_note}</span>
                  )}
                </>
              ) : amountsQuery.isFetching ? (
                <LoadingLine />
              ) : null}
            </div>
          )}
        </div>
      )}

      {clStep === 2 && (
        <>
          <div className="cards" style={{ marginTop: 18 }}>
            {docs.length > 0
              ? docs.map((key) => {
                  const state = benefitCase.docState[key] ?? 'waiting'
                  const done = state === 'received'
                  const failed = state === 'failed'
                  return (
                    <div
                      key={key}
                      style={{
                        padding: 16,
                        border: `1.5px dashed ${done ? '#B9D3C6' : failed ? C.clay : C.line9}`,
                        borderRadius: 11,
                        background: done ? C.gTint : C.white,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 14.5, fontWeight: 600 }}>{docName(key, t)}</div>
                          <div
                            style={{
                              fontSize: 12.5, marginTop: 2,
                              color: failed ? C.clayInk : done ? C.g : C.mut,
                            }}
                          >
                            {done
                              ? t.doc_received
                              : failed
                                ? t.doc_failed
                                : state === 'sending'
                                  ? t.doc_sending
                                  : t.mw_file_format}
                          </div>
                        </div>
                        <Icon
                          name={
                            done
                              ? 'ph-fill ph-check-circle'
                              : failed
                                ? 'ph-fill ph-warning-circle'
                                : 'ph ph-upload-simple'
                          }
                          size={20}
                          color={done ? C.g : failed ? C.clay : C.faint}
                        />
                      </div>
                      <div style={{ marginTop: 11, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <DocumentPicker
                          docKey={key}
                          state={state}
                          compact
                          onPick={(file) => void benefitCase.send(key, webFile(file))}
                        />
                      </div>
                    </div>
                  )
                })
              : (
                  <div
                    style={{
                      padding: 16, border: '1.5px dashed ' + C.line9, borderRadius: 11, background: C.white,
                    }}
                  >
                    <div style={{ fontSize: 14.5, fontWeight: 600 }}>{t.mw_no_papers}</div>
                    <div style={{ fontSize: 12.5, color: C.mut, marginTop: 2 }}>
                      {t.mw_no_papers_sub}
                    </div>
                  </div>
                )}
          </div>

          {docs.length > 0 && (
            <div
              style={{
                marginTop: 12, fontSize: 14, fontWeight: 600,
                color: benefitCase.outstanding === 0 ? C.g : C.ochre,
              }}
            >
              {benefitCase.outstanding === 0
                ? t.doc_all_in
                : benefitCase.outstanding === 1
                  ? t.doc_outstanding_one
                  : fill(t.doc_outstanding_many, { n: String(benefitCase.outstanding) })}
            </div>
          )}

          <div
            style={{
              marginTop: 12, padding: '14px 16px', borderRadius: 10, background: C.white,
              border: `1px solid ${C.line}`, fontSize: 13, lineHeight: 1.55, color: C.mut,
            }}
          >
            {t.mw_drag_scan} {docs.length > 0 ? t.doc_photograph_note : t.docs_note}
          </div>
        </>
      )}

      {clStep === 3 && (
        <>
          <div style={{ marginTop: 18, maxWidth: 620 }}>
            {/* The same summary the phone shows, in the same shared rows. */}
            <div className="card" style={{ overflow: 'hidden' }}>
              {caseSummary.map(([k, v], i) => (
                <RecordRow key={k} k={k} v={v} last={i === caseSummary.length - 1} />
              ))}
            </div>
            {kind === 'funeral_advance' && (
              <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 10 }}>
                {t.mw_ben2_funeral_note}
              </div>
            )}
          </div>
        </>
      )}

      {clStep === 4 && (
        <div style={{ marginTop: 18, padding: 24, borderRadius: 13, background: C.g, color: C.gTint, maxWidth: 560 }}>
          <Icon name="ph-fill ph-check-circle" size={34} />
          <div style={{ fontSize: 19, fontWeight: 600, marginTop: 12 }}>
            {t.claim_ref} {benefitCase.ref ?? '—'}
          </div>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: 'rgba(241,246,243,.85)', marginTop: 6 }}>
            {t.assessor_note}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 20, flexWrap: 'wrap' }}>
        {clStep > 0 && clStep < 4 && (
          <button
            type="button"
            className="btn btn-lg btn-secondary"
            onClick={() => set({ clStep: Math.max(0, clStep - 1) })}
          >
            {t.back}
          </button>
        )}
        <button
          type="button"
          className="btn btn-lg btn-primary"
          style={{ opacity: busy ? 0.7 : 1 }}
          // Held until every paper is in: a case finished with documents
          // outstanding sits at reported and nobody is told why.
          disabled={busy || (clStep === 2 && docs.length > 0 && benefitCase.outstanding > 0)}
          onClick={() => void next()}
        >
          {busy && <Spinner size={16} color={C.surface} />}{benefitCase.opening ? t.benefit_case_opening : t.cl_cta[clStep]}
        </button>
      </div>

      {benefitCase.error && (
        <div
          style={{
            marginTop: 12, maxWidth: 560, padding: '13px 15px', borderRadius: 10,
            border: `1px solid ${C.clay}`, background: C.clayBg,
            fontSize: 13.5, lineHeight: 1.5, color: C.clayInk,
          }}
        >
          {benefitCase.error}
        </div>
      )}
    </div>
  )
}

/** Track benefit case. The audit trail, which is the product's real differentiator. */
export function WebBenefitCaseTrack() {
  const { t, sponsor, lang } = useWeb()

  /* Same two reads as the phone's tracking screen: the list, then the detail.
     A member cannot be asked for a reference they were never given. */
  const { data: mine, failed: listFailed } = useLive(useMyBenefitCases())
  // The detail waits for the list: a reference taken before the list loads is
  // a reference to a case this member may not have.
  const ref = mine?.cases[0]?.ref ?? ''
  const { data: benefitCase, failed: detailFailed } = useLive(useBenefitCase(ref))
  const failed = listFailed || detailFailed
  // Which cover type this case is — the detail carries it when the server
  // does; the list row is the fallback. Absent on cases opened before kinds
  // existed, which keep the old death-worded copy.
  const kind = benefitCase?.kind ?? mine?.cases[0]?.kind ?? null
  // The death subtitle's funeral advance is read from the amounts endpoint
  // like every other figure — never held here.
  const { data: amounts } = useBenefitAmounts()
  const { data: summary } = useLive(useSummary())
  const trackSub = kind === 'death' && amounts
    ? fill(t.mw_ben2_track_sub_death, { amount: naira(amounts.funeral_advance * 100) })
    : kind
      ? fill(t.mw_ben2_track_sub, { type: typeNameFor(kind, t) })
      : t.claim_status_sub
  if (!mine || !benefitCase) {
    if (mine && mine.cases.length === 0) {
      return (
        <div className="rise page">
          <PageTitle>{t.claim_status}</PageTitle>
          <div style={{ fontSize: 14, color: C.mut, marginTop: 4 }}>{t.claim_status_sub}</div>
          <div style={{ marginTop: 18, fontSize: 14, lineHeight: 1.5, color: C.mut }}>
            {t.mw_nothing_open}
          </div>
        </div>
      )
    }
    return (
      <div className="rise page">
        <PageTitle>{t.claim_status}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_benefit_request} /> : <div style={{ fontSize: 14, color: C.mut, marginTop: 4 }}><LoadingLine /></div>}
      </div>
    )
  }

  const langName = { en: 'English', ha: 'Hausa', yo: 'Yorùbá', ig: 'Igbo', pcm: 'Pidgin' }[lang]
  const benefitOfficer = benefitCase.benefitOfficer

  const notes = [
    fill(t.mw_note_filed, { sponsor: sponsor?.short ?? '' }),
    kind && kind !== 'death'
      ? fill(t.mw_ben2_note_docs, { type: typeNameFor(kind, t) })
      : t.mw_note_docs_read,
    benefitOfficer
      ? fill(t.mw_note_officer, { name: benefitOfficer.name, office: benefitOfficer.office })
      : t.mw_note_officer_none,
    fill(t.mw_note_sms, { lang: langName }),
    t.mw_note_paid,
  ]

  return (
    <div className="rise page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20 }}>
        <div>
          <Kicker>{benefitCase.ref}</Kicker>
          <div style={{ marginTop: 6 }}>
            <PageTitle>{t.claim_status}</PageTitle>
          </div>
          <div style={{ fontSize: 14, color: C.mut, marginTop: 4 }}>{trackSub}</div>
          {failed && <NotLive what={t.sh_notlive_what_benefit_request} />}
        </div>
      </div>

      {/* What a death benefit is made of (§9.1/§9.2): the life benefit plus
          the funeral assistance and education support, which are additional
          to it — the funeral advance is a rapid payment already made, never
          a deduction. */}
      {kind && (
        <BenefitBreakdown
          kind={kind}
          amounts={amounts}
          contributionMinor={summary?.benefit.contributionMinor}
          funeralAdvanceMinor={benefitCase.funeralAdvanceMinor}
        />
      )}

      <div className="lead" style={{ marginTop: 18 }}>
        <Panel pad={16}>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {t.stages.map((title, i) => {
              // The case's own audit log, one stage per translated title.
              const stage = benefitCase.stages[i] ?? null
              const st = (stage?.state ?? 'todo') as 'done' | 'now' | 'todo'
              return (
                <div key={title} style={{ display: 'flex', gap: 13 }}>
                  <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <Icon
                      name={
                        st === 'done'
                          ? 'ph-fill ph-check-circle'
                          : st === 'now'
                            ? 'ph-fill ph-circle-notch'
                            : 'ph ph-circle'
                      }
                      size={19}
                      color={st === 'todo' ? C.line9 : C.g}
                    />
                    <div style={{ flex: 1, width: 2, background: st === 'done' ? C.g : C.line, minHeight: 16 }} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0, paddingBottom: 18 }}>
                    <div style={{ fontSize: 15, fontWeight: st === 'now' ? 700 : 500, color: st === 'todo' ? C.faint : C.ink }}>
                      {title}
                    </div>
                    <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                      {stage && stage.at ? dayFirst(stage.at) : t.stage_when[i]}
                    </Mono>
                    <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 4 }}>{notes[i]}</div>
                  </div>
                </div>
              )
            })}
          </div>
          <div style={{ paddingTop: 12, borderTop: '1px solid #EFEEE8', fontSize: 12, lineHeight: 1.5, color: C.faint }}>
            {t.audit_note}
          </div>
        </Panel>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ padding: 17, borderRadius: 12, background: C.gTint, border: '1px solid #D8E6DE' }}>
            <Kicker size={9.5} color={C.g}>{t.now_title}</Kicker>
            <div style={{ fontSize: 15.5, fontWeight: 600, color: C.gd, marginTop: 6 }}>{t.now_head}</div>
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.g, marginTop: 4 }}>{t.now_body}</div>
          </div>

          <Panel pad={16}>
            <Kicker size={9.5}>{t.mw_documents}</Kicker>
            {/* The case's own documents and their real states. This panel used
                to list the mockup's four papers and call the first three
                ACCEPTED whatever the case said — including on a case still
                waiting for all of them. One shared grid for the header and
                every row, so the state badges line up. */}
            <div style={{ marginTop: 9 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', columnGap: 10 }}>
                <div style={{ fontFamily: MONO, fontSize: 9.5, letterSpacing: '.1em', color: C.g, paddingBottom: 8 }}>
                  {t.mw_documents}
                </div>
                <div style={{ fontFamily: MONO, fontSize: 9.5, letterSpacing: '.1em', color: C.g, textAlign: 'right', paddingBottom: 8 }}>
                  {t.mw_status_header}
                </div>
              </div>
              {benefitCase.documents.map((doc) => {
                const received = doc.state === 'received'
                return (
                  <div
                    key={doc.key}
                    style={{
                      display: 'grid', gridTemplateColumns: '1fr auto', columnGap: 10, alignItems: 'center',
                      padding: '8px 0', borderTop: '1px solid #EFEEE8',
                    }}
                  >
                    <span style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 }}>
                      <Icon
                        name={received ? 'ph-fill ph-check-circle' : 'ph ph-clock'}
                        size={15}
                        color={received ? C.g : C.ochre}
                      />
                      <span style={{ fontSize: 13, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {docName(doc.key, t)}
                      </span>
                    </span>
                    <span
                      style={{ fontFamily: MONO, fontSize: 10, fontWeight: 600, color: received ? C.g : C.ochre }}
                    >
                      {received ? t.mw_received_badge : t.mw_waiting_badge}
                    </span>
                  </div>
                )
              })}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}
