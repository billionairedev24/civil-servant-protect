import { Icon } from '../../../components/Icon'
import { Mono, RecordRow, StepBars } from '../../../components/primitives'
import { useBenefitCase, useMyBenefitCases, useSummary } from '../../../api/queries'
import { useBenefitCaseWizard } from '../../../api/benefit-case'
import { webFile } from '../../../api/client'
import { DocumentPicker, docName } from '../../../components/DocumentPicker'
import { EN_ONLY, fill } from '../../../i18n'
import { NotLive, dayFirst, naira, useLive } from '../../../api/live'
import { C, MONO } from '../../../theme/tokens'
import { Screen, BackButton } from '../Screen'
import { usePhone } from '../state'

const CL_ICONS = [
  ['ph ph-flower-lotus'],
  ['ph ph-user', 'ph ph-heart', 'ph ph-flower-lotus'],
]

/** Five-step benefit-case wizard: who has died → who for → papers → review → done. */
export function BenefitCaseScreen() {
  const { t, clStep, cl, set, go } = usePhone()
  const benefitCase = useBenefitCaseWizard()

  /*
   * The papers this case actually needs, from the server.
   *
   * `t.docs_n` is four fixed names from the mockup — a death certificate, an ID,
   * bank details, a police report — which is not what any case asks for and
   * does not change when the wording does. On fixtures it is still what the
   * demo shows, because there is no case to ask about.
   */
  const docs = benefitCase.ref ? benefitCase.requiredDocs : []
  const busy = benefitCase.opening || Object.values(benefitCase.docState).includes('sending')
  const { data: summary } = useLive(useSummary())
  const receivedDocs = docs.filter((k) => benefitCase.docState[k] === 'received').length
  // The summary step shows only what the case and the member record actually
  // hold. There is no bank account on the record the API exposes, so no
  // "Paid to" row — that needs a backend endpoint.
  const caseSummary: [string, string][] = [
    [t.sum_k[0], 'Family benefit — death of the member'],
    [t.sum_k[1], summary ? `${summary.member.fullName} · ${summary.member.cspId}` : '—'],
    [t.sum_k[2], t.cl_o[1][cl[1]] ?? '—'],
    [t.sum_k[3], `${receivedDocs} of ${docs.length} uploaded`],
  ]

  const next = async () => {
    // Leaving the "who for" step is where the case comes into existence: the
    // server decides which papers it wants, and it cannot decide that before
    // it has been told who is asking.
    if (clStep === 1) {
      const opened = await benefitCase.open(cl[1])
      if (benefitCase.error && !opened) return
    }
    if (clStep < 4) return set({ clStep: clStep + 1 })
    set({ clStep: 0 })
    benefitCase.reset()
    go('track')
  }

  return (
    <Screen pad="6px 22px 22px">
      <BackButton onClick={() => (clStep > 0 ? set({ clStep: clStep - 1 }) : go('home'))} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 12 }}>
        <span style={{ fontSize: 19, fontWeight: 700 }}>{t.make_claim}</span>
        <Mono size={11} color={C.faint}>{clStep + 1}/5</Mono>
      </div>
      <StepBars total={5} current={clStep} />

      <div style={{ flex: 1, overflowY: 'auto', marginTop: 20 }}>
        <div style={{ fontSize: 25, fontWeight: 700, letterSpacing: '-.025em', textWrap: 'balance' }}>
          {t.cl_q[clStep]}
        </div>
        {/* Not on the last step. `cl_h[4]` reads "Reference BEN-2026-0091" —
            in all five languages — which was the mockup's case number printed
            above the member's actual one. A reference that is not theirs is
            worse than no subtitle at all: it is the string somebody reads down
            the phone to the benefit officer. */}
        {clStep < 4 && (
          <div style={{ fontSize: 14, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>{t.cl_h[clStep]}</div>
        )}

        {clStep < 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 18 }}>
            {t.cl_o[clStep].map((label, i) => {
              const on = cl[clStep] === i
              return (
                <button
                  key={label}
                  type="button"
                  className="pick"
                  onClick={() => {
                    const next = cl.slice()
                    next[clStep] = i
                    set({ cl: next })
                  }}
                  style={{
                    padding: '17px 16px',
                    border: `1.5px solid ${on ? C.g : C.line}`,
                    background: on ? C.gTint : C.white,
                  }}
                >
                  <Icon name={CL_ICONS[clStep]?.[i] ?? 'ph ph-circle'} size={21} color={on ? C.g : C.faint} />
                  <span style={{ fontSize: 16.5, fontWeight: 600 }}>{label}</span>
                </button>
              )
            })}
          </div>
        )}

        {clStep === 2 && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 18 }}>
              {docs.length > 0
                ? docs.map((key) => {
                    const state = benefitCase.docState[key] ?? 'waiting'
                    const done = state === 'received'
                    const failed = state === 'failed'
                    return (
                      <div
                        key={key}
                        style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                          padding: 15,
                          border: `1px solid ${done ? C.gBorder : failed ? C.clay : C.line}`,
                          borderRadius: 12, background: C.white,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                          <Icon
                            name={
                              done
                                ? 'ph-fill ph-check-circle'
                                : failed
                                  ? 'ph-fill ph-warning-circle'
                                  : state === 'sending'
                                    ? 'ph ph-circle-notch'
                                    : 'ph ph-camera'
                            }
                            size={20}
                            color={done ? C.g : failed ? C.clay : C.faint}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 15.5, fontWeight: 600 }}>{docName(key)}</div>
                            <div style={{ fontSize: 12.5, color: failed ? C.clayInk : C.faint, marginTop: 1 }}>
                              {done
                                ? EN_ONLY.doc_received
                                : failed
                                  ? EN_ONLY.doc_failed
                                  : state === 'sending'
                                    ? EN_ONLY.doc_sending
                                    : EN_ONLY.doc_add}
                            </div>
                          </div>
                        </div>
                        <DocumentPicker
                          docKey={key}
                          state={state}
                          compact
                          onPick={(file) => void benefitCase.send(key, webFile(file))}
                        />
                      </div>
                    )
                  })
                : (
                    <div
                      style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                        padding: 15, border: `1px dashed ${C.line9}`, borderRadius: 12, background: C.white,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 15.5, fontWeight: 600 }}>No papers requested yet</div>
                        <div style={{ fontSize: 12.5, color: C.faint, marginTop: 1 }}>
                          The papers this case needs appear here once it is opened.
                        </div>
                      </div>
                    </div>
                  )}
            </div>

            {docs.length > 0 && (
              <div
                style={{
                  marginTop: 12, fontSize: 13.5, fontWeight: 600,
                  color: benefitCase.outstanding === 0 ? C.g : C.ochre,
                }}
              >
                {benefitCase.outstanding === 0
                  ? EN_ONLY.doc_all_in
                  : benefitCase.outstanding === 1
                    ? EN_ONLY.doc_outstanding_one
                    : fill(EN_ONLY.doc_outstanding_many, { n: String(benefitCase.outstanding) })}
              </div>
            )}

            <div
              style={{
                marginTop: 14, padding: 14, border: `1px solid ${C.line}`, borderRadius: 10,
                background: C.white, fontSize: 13, lineHeight: 1.5, color: C.mut,
              }}
            >
              {docs.length > 0 ? EN_ONLY.doc_photograph_note : t.docs_note}
            </div>
          </>
        )}

        {clStep === 3 && (
          <>
            <div className="card" style={{ marginTop: 16, overflow: 'hidden' }}>
              {caseSummary.map(([k, v], i) => (
                <RecordRow key={k} k={k} v={v} last={i === caseSummary.length - 1} />
              ))}
            </div>
          </>
        )}

        {clStep === 4 && (
          <div style={{ marginTop: 22, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div
              style={{
                width: 52, height: 52, borderRadius: '50%', background: C.gTint2,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}
            >
              <Icon name="ph-fill ph-check-circle" size={32} color={C.g} />
            </div>
            {/* The reference the server issued, which is what a benefit officer
                and a call to the Benefit Fund office both go on. The fixture's
                is only shown when there is no case, i.e. on the demo. */}
            <div style={{ fontSize: 15, lineHeight: 1.6, color: C.gInk3 }}>
              {t.claim_ref}{' '}
              <span style={{ fontFamily: MONO, fontWeight: 500, color: C.ink }}>
                {benefitCase.ref ?? '—'}
              </span>
            </div>
            <div
              style={{
                padding: 15, border: `1px solid ${C.line}`, borderRadius: 12, background: C.white,
                fontSize: 13.5, lineHeight: 1.55, color: C.mut,
              }}
            >
              {t.assessor_note}
            </div>
          </div>
        )}
      </div>

      {benefitCase.error && (
        <div
          style={{
            marginTop: 12, padding: '12px 13px', borderRadius: 10,
            border: `1px solid ${C.clay}`, background: C.clayBg,
            fontSize: 13.5, lineHeight: 1.45, color: C.clayInk,
          }}
        >
          {benefitCase.error}
        </div>
      )}

      <div style={{ display: 'flex', paddingTop: 12 }}>
        <button
          type="button"
          className="btn btn-xl btn-primary"
          style={{ flex: 1, opacity: busy ? 0.7 : 1 }}
          /*
           * Barred while the case is being opened or a paper is in flight, and
           * on the document step until every one has landed. A member who taps
           * through with papers outstanding has not filed anything a benefit
           * officer can act on — the case sits at reported and nobody tells
           * them why.
           */
          disabled={busy || (clStep === 2 && docs.length > 0 && benefitCase.outstanding > 0)}
          onClick={() => void next()}
        >
          {benefitCase.opening ? EN_ONLY.benefit_case_opening : t.cl_cta[clStep]}
        </button>
      </div>
    </Screen>
  )
}

/** Track my benefit case. Every stage time-stamped and not editable afterwards —
    this is the differentiator the whole product is sold on. */
export function BenefitCaseTrackScreen() {
  const { t } = usePhone()

  /* Two reads, in order. The app cannot ask for a case it does not know the
     reference of — a member who opened one on another phone, or last month, has
     nothing in this session to look it up with — so the list comes first and the
     newest case is the one being tracked. */
  const { data: mine, failed: listFailed } = useLive(useMyBenefitCases())
  // The detail waits for the list: a reference taken before the list loads is
  // a reference to a case this member may not have.
  const ref = mine?.cases[0]?.ref ?? ''
  const { data: benefitCase, failed: detailFailed } = useLive(useBenefitCase(ref))
  const failed = listFailed || detailFailed
  if (!mine || !benefitCase) {
    if (mine && mine.cases.length === 0) {
      return (
        <Screen scroll>
          <div style={{ fontSize: 16, fontWeight: 600, paddingTop: 14 }}>Nothing open</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
            No benefit case has been reported.
          </div>
        </Screen>
      )
    }
    return (
      <Screen scroll>
        {failed ? <NotLive what="This benefit request" /> : <div style={{ fontSize: 13.5, color: C.mut, paddingTop: 14 }}>Loading…</div>}
      </Screen>
    )
  }

  /* The timeline is the case's own audit log, not a five-step picture drawn
     next to it. The translated titles stay — a bereaved family should read
     "We are checking them", not `verifying` — but which one is current, and
     when each happened, comes from the record. */
  const stageAt = (i: number) => benefitCase.stages[i] ?? null

  return (
    <Screen scroll>
      <Mono size={10.5} color={C.faint} style={{ display: 'block', letterSpacing: '.1em', paddingTop: 14 }}>
        {benefitCase.ref}
      </Mono>
      <div style={{ fontSize: 36, fontWeight: 700, letterSpacing: '-.035em', marginTop: 2 }}>
        {naira(benefitCase.amountMinor)}
      </div>
      {failed && <NotLive what="This benefit request" />}

      <div style={{ marginTop: 18, padding: 16, borderRadius: 14, background: C.gTint2 }}>
        <Mono size={9.5} color={C.gInk} style={{ display: 'block', letterSpacing: '.12em' }}>{t.now_title}</Mono>
        <div style={{ fontSize: 18.5, fontWeight: 700, marginTop: 5 }}>{t.now_head}</div>
        <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.gInk, marginTop: 5 }}>{t.now_body}</div>
        <div style={{ display: 'flex', gap: 9, marginTop: 14 }}>
          <button type="button" className="btn btn-sm btn-primary" style={{ flex: 1, gap: 7 }}>
            <Icon name="ph ph-chat-circle-text" size={16} />
            {t.msg_assessor}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{ padding: '0 18px', border: `1.5px solid ${C.gBorder2}`, background: 'transparent', color: C.gd }}
            aria-label="Call the Benefit Fund office"
          >
            <Icon name="ph ph-phone" size={16} />
          </button>
        </div>
      </div>

      <div style={{ marginTop: 24 }}>
        {t.stages.map((title, i) => {
          const stage = stageAt(i)
          const st = (stage?.state ?? 'todo') as 'done' | 'now' | 'todo'
          return (
            <div key={title} style={{ display: 'grid', gridTemplateColumns: '28px 1fr', gap: 13 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <Icon
                  name={
                    st === 'done'
                      ? 'ph-fill ph-check-circle'
                      : st === 'now'
                        ? 'ph-fill ph-circle-notch'
                        : 'ph ph-circle-dashed'
                  }
                  size={st === 'now' ? 22 : 20}
                  color={st === 'todo' ? C.ghost2 : C.g}
                  style={{ animation: st === 'now' ? 'pulse 1.8s ease-in-out infinite' : 'none' }}
                />
                <div
                  style={{
                    width: 2, flex: 1, borderRadius: 1,
                    background: st === 'todo' ? C.line5 : C.gBorder,
                  }}
                />
              </div>
              <div style={{ paddingBottom: 22 }}>
                <div style={{ fontSize: 16, fontWeight: 600, color: st === 'todo' ? C.faint : C.ink }}>{title}</div>
                {/* When it happened, and who did it. A stage that has not
                    started keeps the translated "what happens next" line,
                    because there is no date to give yet. */}
                <div style={{ fontSize: 13, lineHeight: 1.45, color: C.faint, marginTop: 2 }}>
                  {stage && stage.at
                    ? `${dayFirst(stage.at)}${stage.actor ? ` · ${stage.actor}` : ''}`
                    : t.stage_when[i]}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <div style={{ marginTop: 16, fontSize: 13, lineHeight: 1.55, color: C.faint }}>{t.audit_note}</div>
    </Screen>
  )
}
