import { friendly, UserFacingError } from '../../../api/problems'
import { disabilityPct } from '../../../api/benefit-case'
import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { Pagination } from '../../../components/Pagination'
import { Sheet } from '../../../components/Sheet'
import { BenefitCasesByStatusChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel, Table, TableHead } from '../../../components/surface'
import { docName } from '../../../components/DocumentPicker'
import { BenefitBreakdown } from '../../../components/BenefitBreakdown'
import { C } from '../../../theme/tokens'
import { useBenefitAmounts, useBenefitCase, useBenefitCaseQueue, useDecideBenefitCase, usePayBenefitCase } from '../../../api/queries'
import { NotLive, dayFirst, naira, useLive } from '../../../api/live'
import { useApi } from '../../../api/provider'
import { useAuth } from '../../../api/auth'
import type { CspApi } from '../../../api/client'
import type { BenefitCase, BenefitCaseQueueItem } from '../../../api/types'
import { disabilitySubtypeName, fill, useT, type Strings } from '../../../i18n'

/** The wording a case's status deserves in front of the person deciding it. */
function stateLook(t: Strings, status: string): { label: string; tone: 'green' | 'ochre' | 'clay' | 'grey' } {
  switch (status) {
    case 'reported':
      return { label: t.con_as_waiting_papers, tone: 'ochre' }
    case 'verifying':
      return { label: t.con_as_to_decide, tone: 'clay' }
    case 'approved':
      return { label: t.con_as_approved_pay, tone: 'green' }
    case 'paid':
      return { label: t.con_ppl_paid, tone: 'green' }
    case 'declined':
      return { label: t.con_ppl_case_declined, tone: 'grey' }
    default:
      return { label: status.replace(/_/g, ' '), tone: 'grey' }
  }
}

const SKIN = {
  green: { fg: C.gd, bg: C.gTint, bc: C.gBorder },
  ochre: { fg: C.ochreInk, bg: C.ochreBg, bc: C.ochreBorder },
  clay: { fg: C.clayInk, bg: C.clayBg, bc: C.clay },
  grey: { fg: C.mut, bg: C.white, bc: C.line },
} as const

/* One shared grid for the queue table: the header row and every case row use
   this template, so the status column lines up down the page. */
/* The one input style (Admin.tsx `pwdInput`): the decision and payment
   fields used to carry `className="field"`, a class with no definition
   anywhere in the app, so they rendered as bare browser-default boxes.
   `fontFamily: inherit` is the one addition: a bare input does not inherit
   the page font. */
const inputStyle = {
  width: '100%', boxSizing: 'border-box', padding: '11px 12px',
  border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 15, fontFamily: 'inherit',
} as const
const QUEUE_TEMPLATE = 'minmax(110px, 0.8fr) minmax(220px, 1.8fr) auto 20px'

/** Which benefit this case is for, in words — never the wire value. */
export function kindLabel(t: Strings, kind: string | undefined): string {
  switch (kind) {
    case 'accidental_death':
      return t.con_ben2_kind_accidental_death
    case 'accident':
      return t.con_ben2_kind_accident
    case 'sickness':
      return t.con_ben2_kind_sickness
    case 'disability':
      return t.con_ben2_kind_disability
    case 'temporary_disability':
      return t.con_ben2_kind_temporary_disability
    case 'education_support':
      return t.con_ben2_kind_education_support
    case 'funeral_advance':
      return t.con_ben2_kind_funeral_advance
    default:
      return t.con_ben2_kind_death
  }
}

/**
 * "Late {name}" only when the member has died. A living member on an
 * accident, sickness, disability or temporary-disability case is named
 * plainly — calling them late would tell the room something untrue about a
 * living person.
 */
export function caseMemberName(t: Strings, kind: string | undefined, name: string): string {
  return kind === 'accident' || kind === 'sickness' || kind === 'disability' || kind === 'temporary_disability'
    ? name
    : fill(t.con_ppl_late, { name })
}

/**
 * The benefit officer's queue, and the two decisions that come after it.
 *
 * Not the sponsor's benefit-cases screen: that one is an employer looking at
 * their own staff, with the amount, the cause and the documents all withheld.
 * This is the Fund's side — every sponsor's cases, the evidence itself, and
 * the power to approve. The two are different roles reading different tables,
 * and putting them on one screen is how an employer ends up reading a death
 * certificate.
 */
export function ConsoleAssessing() {
  const t = useT()
  const { can } = useAuth()
  const { data: queue, failed } = useLive(useBenefitCaseQueue())
  const [openRef, setOpenRef] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const pageSize = 10
  if (!queue) {
    return (
      <>
        <PageTitle>{t.con_as_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_queue} /> : <PageSub><LoadingLine /></PageSub>}
      </>
    )
  }

  const mayDecide = can('BENEFIT_CASE_DECIDE')
  const mayPay = can('BENEFIT_CASE_PAY')

  const waiting = queue.cases.filter((c) => c.status === 'reported').length
  const toDecide = queue.cases.filter((c) => c.status === 'verifying').length
  const toPay = queue.cases.filter((c) => c.status === 'approved').length

  const totalPages = Math.max(1, Math.ceil(queue.cases.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const pagedCases = queue.cases.slice(safePage * pageSize, (safePage + 1) * pageSize)
  const openIdx = openRef ? queue.cases.findIndex((c) => c.ref === openRef) : -1
  const openCaseSummary = openIdx >= 0 ? queue.cases[openIdx] : null

  return (
    <>
      <PageTitle>{t.con_as_title}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 680 }}>
        {t.con_as_sub}
      </PageSub>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 18 }}>
        {[
          { v: toDecide, k: t.con_as_waiting_decision, tone: 'clay' as const },
          { v: toPay, k: t.con_as_approved_unpaid, tone: 'green' as const },
          { v: waiting, k: t.con_as_missing_papers, tone: 'ochre' as const },
        ].map((s) => (
          <Panel key={s.k} pad={16}>
            <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-.03em', color: SKIN[s.tone].fg }}>
              {s.v}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.35, color: C.mut, marginTop: 3 }}>{s.k}</div>
          </Panel>
        ))}
      </div>

      {failed && <NotLive what={t.sh_notlive_what_queue} />}

      <div style={{ marginTop: 18 }}>
        <BenefitCasesByStatusChart scope="scheme" />
      </div>

      <Kicker size={9.5} style={{ marginTop: 24 }}>{t.con_as_queue}</Kicker>
      {pagedCases.length > 0 && (
        <div style={{ marginTop: 9 }}>
          <Table>
            <TableHead
              template={QUEUE_TEMPLATE}
              columns={[
                { label: t.con_audit_hdr_case },
                { label: t.mw_person_header },
                { label: t.mw_status_header },
                { label: '' },
              ]}
            />
            {pagedCases.map((benefitCase) => (
              <QueueRow
                key={benefitCase.ref}
                benefitCase={benefitCase}
                open={openRef === benefitCase.ref}
                onToggle={() => setOpenRef(openRef === benefitCase.ref ? null : benefitCase.ref)}
              />
            ))}
          </Table>
        </div>
      )}
      {queue.cases.length === 0 && (
        <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
          {t.con_as_nothing_waiting}
        </div>
      )}

      {queue.cases.length > pageSize && (
        <Pagination page={safePage} pageSize={pageSize} total={queue.cases.length} noun="cases" onPageChange={setPage} />
      )}

      <Sheet
        open={openRef !== null}
        onClose={() => setOpenRef(null)}
        kicker={t.con_as_kicker}
        title={openCaseSummary ? caseMemberName(t, openCaseSummary.kind, openCaseSummary.memberName) : (openRef ?? t.con_as_case_title)}
        subtitle={
          openCaseSummary
            ? `${openCaseSummary.ref} · ${openCaseSummary.cspId}${openCaseSummary.mda ? ` · ${openCaseSummary.mda}` : ''}`
            : undefined
        }
        positionLabel={openIdx >= 0 ? fill(t.con_as_case_of, { n: String(openIdx + 1), total: String(queue.cases.length) }) : undefined}
        onPrev={openIdx > 0 ? () => setOpenRef(queue.cases[openIdx - 1].ref) : undefined}
        onNext={openIdx >= 0 && openIdx < queue.cases.length - 1 ? () => setOpenRef(queue.cases[openIdx + 1].ref) : undefined}
      >
        {openRef && <BenefitCaseDetail key={openRef} caseRef={openRef} mayDecide={mayDecide} mayPay={mayPay} />}
      </Sheet>
    </>
  )
}

function QueueRow({
  benefitCase,
  open,
  onToggle,
}: {
  benefitCase: BenefitCaseQueueItem
  open: boolean
  onToggle: () => void
}) {
  const t = useT()
  const look = stateLook(t, benefitCase.status)
  const skin = SKIN[look.tone]

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      style={{
        display: 'grid', gridTemplateColumns: QUEUE_TEMPLATE, alignItems: 'center',
        width: '100%', padding: 0, border: 0, borderTop: '1px solid #EFEEE8',
        background: open ? C.gTint : C.white,
        cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit',
      }}
    >
      <span style={{ padding: '12px 16px' }}>
        <Mono size={11.5} color={C.faint}>{benefitCase.ref}</Mono>
      </span>
      <span style={{ padding: '12px 16px', minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>
          {caseMemberName(t, benefitCase.kind, benefitCase.memberName)}
        </span>
        <span style={{ display: 'block', fontSize: 12, color: C.faint, marginTop: 1 }}>
          {kindLabel(t, benefitCase.kind)}
          {' · '}{benefitCase.cspId}
          {benefitCase.mda ? ` · ${benefitCase.mda}` : ''}
          {' '}· {fill(t.con_as_reported, { date: dayFirst(benefitCase.reportedAt) })}
          {benefitCase.outstandingDocs > 0 && ` · ${fill(t.con_as_papers, { n: String(benefitCase.outstandingDocs), s: benefitCase.outstandingDocs > 1 ? 's' : '' })}`}
        </span>
      </span>
      <span style={{ padding: '12px 16px' }}>
        <span
          style={{
            display: 'inline-block', fontSize: 12.5, fontWeight: 600, color: skin.fg,
            background: skin.bg, border: `1px solid ${skin.bc}`, borderRadius: 99, padding: '4px 11px',
            whiteSpace: 'nowrap',
          }}
        >
          {look.label}
        </span>
      </span>
      <span style={{ padding: '12px 16px 12px 0' }}>
        <Icon name="ph ph-caret-right" size={15} color={C.faint} />
      </span>
    </button>
  )
}

/** One benefit case: its trail, its evidence, and what may be done to it. */
function BenefitCaseDetail({
  caseRef,
  mayDecide,
  mayPay,
}: {
  caseRef: string
  mayDecide: boolean
  mayPay: boolean
}) {
  const t = useT()
  const { api } = useApi()
  const { data: benefitCase, failed } = useLive(useBenefitCase(caseRef))
  /*
   * Every hook above the early return. These six used to sit below it, so
   * the loading render called fewer hooks than the loaded render and React
   * threw "rendered more hooks than during the previous render" the moment
   * the case arrived — with no error boundary the whole tree unmounted.
   * The mutations fire only on click and the form state starts empty, so
   * calling them before the data loads changes nothing but the hook order.
   */
  const decideCase = useDecideBenefitCase(caseRef)
  const pay = usePayBenefitCase(caseRef)

  const [note, setNote] = useState('')
  const [amount, setAmount] = useState('')
  const [bankCode, setBankCode] = useState('')
  const [account, setAccount] = useState('')
  const [docError, setDocError] = useState<unknown>(null)
  if (!benefitCase) {
    return (
      <div style={{ padding: '0 15px 15px', borderTop: `1px solid ${C.line7}` }}>
        {failed ? <NotLive what={t.sh_notlive_what_benefit_case} /> : <div style={{ fontSize: 13, color: C.faint, marginTop: 12 }}><LoadingLine /></div>}
      </div>
    )
  }

  const decide = (decision: 'approve' | 'decline' | 'request_more') => {
    if (!mayDecide || decideCase.isPending) return
    decideCase.mutate({
      decision,
      note,
      // Naira on screen, kobo on the wire. A number typed into a box is not a
      // money type, and the one place that conversion may not be guessed at is
      // the field that decides what a family receives.
      amountMinor: decision === 'approve' && amount ? Math.round(Number(amount) * 100) : undefined,
    })
  }

  const noteTooShort = note.trim().length < 4

  // What an approval would pay, from the scheme rules: the benefit for
  // this kind and tier, in full. A funeral advance already paid to the family
  // is a separate rapid payment and is never taken off it (proposal §9.1).
  // The server's computed payable wins when it sends one; otherwise the
  // case's own amount, then its tier amount.
  const payableMinor =
    benefitCase.payableMinor ?? benefitCase.amountMinor ?? benefitCase.tierAmountMinor

  /*
   * A failed read used to vanish: the click handler voided the promise and
   * nothing on screen changed, so an officer clicked "Read it" and concluded
   * the button was dead. Now the refusal is shown where the button is, in
   * the same shape as a refused decision — and a fresh attempt clears it.
   */
  const readDocument = (docKey: string) => {
    if (!api) return
    setDocError(null)
    // The tab opens here, inside the click, while the user gesture is live:
    // a tab opened after the fetch resolves is outside the gesture and the
    // browser may refuse it as a pop-up. It starts blank and is pointed at
    // the document once the fetch lands.
    const tab = window.open('', '_blank')
    if (!tab) {
      setDocError(
        new UserFacingError(
          t.con_as_doc_blocked,
        ),
      )
      return
    }
    // The opener link is cut here rather than with the `noopener` feature:
    // `window.open(url, '_blank', 'noopener')` returns null even when the tab
    // opened, so the old null-check reported a blocked pop-up on every
    // successful open. `window.open` returning a window means the tab opened;
    // null means the pop-up really was blocked.
    tab.opener = null
    openDocument(api, caseRef, docKey, tab).catch((err: unknown) => {
      // A failed fetch must not leave a blank tab behind.
      tab.close()
      setDocError(err)
    })
  }

  return (
    <div style={{ padding: '0 15px 15px', borderTop: `1px solid ${C.line7}` }}>
      {failed && <NotLive what={t.sh_notlive_what_benefit_case} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 16, marginTop: 14 }}>
        <div>
          <Kicker size={9.5}>{t.con_as_trail}</Kicker>
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 7 }}>
            {benefitCase.stages.map((stage, i) => (
              <div key={`${stage.key}-${i}`} style={{ display: 'flex', gap: 9, alignItems: 'flex-start' }}>
                <Icon
                  name={stage.state === 'done' ? 'ph-fill ph-check-circle' : 'ph ph-circle-dashed'}
                  size={15}
                  color={stage.state === 'done' ? C.g : C.faint}
                  style={{ marginTop: 2 }}
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{stage.key.replace(/_/g, ' ')}</div>
                  <div style={{ fontSize: 12, color: C.faint, marginTop: 1 }}>
                    {stage.at ? dayFirst(stage.at) : '—'}
                    {stage.note ? ` · ${stage.note}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <Kicker size={9.5}>{t.con_as_evidence}</Kicker>
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {benefitCase.documents.map((doc) => {
              const received = doc.state === 'received'
              return (
                <div
                  key={doc.key}
                  style={{ display: 'flex', alignItems: 'center', gap: 9, justifyContent: 'space-between' }}
                >
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <Icon
                      name={received ? 'ph-fill ph-check-circle' : 'ph ph-clock'}
                      size={15}
                      color={received ? C.g : C.ochre}
                    />
                    <span style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {docName(doc.key, t)}
                    </span>
                  </span>
                  {received && api ? (
                    /*
                     * Opened, not downloaded. The stream comes through the API
                     * under this officer's own token rather than a presigned
                     * link, because a signed URL to a death certificate works
                     * for whoever ends up holding it.
                     */
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ flex: 'none', height: 30, padding: '0 12px', fontSize: 12 }}
                      onClick={() => readDocument(doc.key)}
                    >
                      {t.con_as_read_it}
                    </button>
                  ) : (
                    <Mono size={10.5} color={received ? C.g : C.ochre}>
                      {received ? t.mw_received_badge : t.mw_waiting_badge}
                    </Mono>
                  )}
                </div>
              )
            })}
            {benefitCase.documents.length === 0 && (
              <div style={{ fontSize: 12.5, color: C.faint }}>{t.con_as_no_docs}</div>
            )}
            {docError != null && <Refused error={docError} />}
          </div>
        </div>
      </div>

      {/* ── The decision ─────────────────────────────────────────────────── */}
      {benefitCase.status === 'verifying' && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.line7}` }}>
          <Kicker size={9.5}>{t.con_as_your_decision}</Kicker>
          <AmountBreakdown benefitCase={benefitCase} />
          {!mayDecide ? (
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
              {t.con_as_no_decide}
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <label style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                    {t.con_as_why}
                  </span>
                  <input
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t.con_as_why_ph}
                    style={inputStyle}
                  />
                </label>
                <label style={{ flex: '0 1 180px' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                    {t.con_as_amount}
                  </span>
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder={payableMinor != null ? String(Math.round(payableMinor / 100)) : '5000000'}
                    style={inputStyle}
                  />
                </label>
              </div>

              <div style={{ display: 'flex', gap: 9, marginTop: 12, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 42, padding: '0 18px', fontSize: 14 }}
                  disabled={noteTooShort || decideCase.isPending}
                  onClick={() => decide('approve')}
                >
                  {decideCase.isPending && <Spinner size={15} color={C.surface} />}{t.con_as_approve}
                </button>
                {/*
                 * Asking for more is not available in this demo (decision
                 * D17). Today it would only leave a note on the case trail:
                 * the family is not told, and they get no new upload prompt
                 * — the member app's track screen is read-only, the wizard
                 * is one-shot, and the decide call takes no document to
                 * re-request. Building the follow-through needs a backend
                 * re-request step, a family message and an upload prompt on
                 * the track screen, which is a bigger piece of work than
                 * this button. So the button is shown disabled with the
                 * reason, rather than left looking like it works.
                 */}
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 42, padding: '0 18px', fontSize: 14 }}
                  disabled
                  title={t.con_as_ask_more_title}
                  onClick={() => decide('request_more')}
                >
                  {t.con_as_ask_more}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ height: 42, padding: '0 18px', fontSize: 14, color: C.clayInk, borderColor: C.clay }}
                  disabled={noteTooShort || decideCase.isPending}
                  onClick={() => decide('decline')}
                >
                  {decideCase.isPending && <Spinner size={15} />}{t.con_as_decline}
                </button>
                {noteTooShort && (
                  <span style={{ alignSelf: 'center', fontSize: 12.5, color: C.mut }}>
                    {t.con_as_say_why}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 10 }}>
                {t.con_as_ask_more_note}
              </div>
            </>
          )}
          {decideCase.isError && <Refused error={decideCase.error} />}
        </div>
      )}

      {/* ── Paying it ────────────────────────────────────────────────────── */}
      {benefitCase.status === 'approved' && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.line7}` }}>
          <Kicker size={9.5}>{t.con_as_send_money}</Kicker>
          <AmountBreakdown benefitCase={benefitCase} />
          {!mayPay ? (
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
              {t.con_as_approved_note}
            </div>
          ) : (
            <>
              <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
                {fill(t.con_as_pay_body, { amount: naira(benefitCase.amountMinor) })}
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <label style={{ flex: '0 1 140px' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>{t.con_as_bank_code}</span>
                  <input
                    inputMode="numeric"
                    value={bankCode}
                    onChange={(e) => setBankCode(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    placeholder="058"
                    style={inputStyle}
                  />
                </label>
                <label style={{ flex: '0 1 200px' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                    {t.con_as_account}
                  </span>
                  <input
                    inputMode="numeric"
                    value={account}
                    onChange={(e) => setAccount(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="0123456789"
                    style={inputStyle}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ alignSelf: 'flex-end', height: 42, padding: '0 20px', fontSize: 14 }}
                  disabled={bankCode.length !== 3 || account.length !== 10 || pay.isPending}
                  onClick={() => pay.mutate({ bankCode, accountNumber: account })}
                >
                  {pay.isPending && <Spinner size={15} color={C.surface} />}{pay.isPending ? t.con_sched_sending : t.con_as_send_payment}
                </button>
              </div>
            </>
          )}
          {pay.isError && <Refused error={pay.error} />}
          {pay.isSuccess && (
            <div
              style={{
                marginTop: 11, padding: '12px 14px', borderRadius: 10,
                border: `1px solid ${C.gBorder}`, background: C.gTint,
                fontSize: 13, lineHeight: 1.5, color: C.gd,
              }}
            >
              {fill(t.con_as_sent, {
                amount: naira(pay.data.amountMinor),
                name: pay.data.accountName,
                session: pay.data.sessionId,
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * What this case pays, from the scheme rules.
 *
 * The benefit for this kind and tier, read from the served configuration —
 * so it moves when the admin moves the amounts. A death case shows the
 * component breakdown (life + accidental death where it applies + funeral
 * assistance + education support, which are additional to the benefit, not
 * deducted from it), and a funeral advance already paid is shown as a
 * separate rapid payment already made. A disability case shows the sub-type
 * and the percentage applied. Nothing here is typed in: the officer confirms
 * the figure, never sets it.
 */
function AmountBreakdown({ benefitCase }: { benefitCase: BenefitCase }) {
  const t = useT()
  const { data: amounts } = useLive(useBenefitAmounts())
  const payable = benefitCase.payableMinor ?? benefitCase.amountMinor ?? benefitCase.tierAmountMinor
  if (payable == null || payable <= 0) return null
  const advance = benefitCase.funeralAdvanceMinor ?? 0
  const isDisability = benefitCase.kind === 'disability'
  const pct = isDisability ? disabilityPct(benefitCase.disabilitySubtype) : null
  return (
    <Panel pad={14} style={{ marginTop: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
        <span style={{ color: C.mut }}>
          {kindLabel(t, benefitCase.kind)} · {t.con_ben2_amount}
        </span>
        <span style={{ fontFamily: 'inherit', fontSize: 12.5, fontWeight: 600 }}>{naira(payable)}</span>
      </div>
      {isDisability && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 6 }}>
          {fill(t.con_ben2_disability_subtype, {
            subtype: disabilitySubtypeName(t, benefitCase.disabilitySubtype),
            pct: String(pct),
          })}
        </div>
      )}
      {advance > 0 && (
        <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
          {fill(t.con_ben2_advance_paid, { amount: naira(advance) })}
        </div>
      )}
      <div
        style={{
          display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13,
          marginTop: 8, paddingTop: 8, borderTop: `1px solid ${C.line7}`,
        }}
      >
        <span style={{ fontWeight: 600 }}>{t.con_ben2_payable}</span>
        <span style={{ fontSize: 12.5, fontWeight: 700 }}>{naira(payable)}</span>
      </div>
      <BenefitBreakdown
        kind={benefitCase.kind}
        amounts={amounts}
        contributionMinor={benefitCase.contributionMinor}
        funeralAdvanceMinor={advance}
      />
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
        {t.con_ben2_amount_note}
      </div>
    </Panel>
  )
}

/**
 * The server's refusal, verbatim.
 *
 * These messages are the product: "a case that has not been decided cannot be
 * paid" tells an officer what to do next, and "Request failed with status 409"
 * tells them to phone somebody.
 */
function Refused({ error }: { error: unknown }) {
  const t = useT()
  const message = friendly(error, t.con_as_refused)
  return (
    <div
      style={{
        marginTop: 11, padding: '12px 14px', borderRadius: 10,
        border: `1px solid ${C.clay}`, background: C.clayBg,
        fontSize: 13, lineHeight: 1.5, color: C.clayInk,
      }}
    >
      {message}
    </div>
  )
}

/**
 * Open a document in a new tab.
 *
 * Fetched with the session's token and handed to the browser as a blob, because
 * the API refuses an unauthenticated request and a plain `<a href>` sends none.
 * The tab is opened by the caller, inside the click: this function only points
 * it at the document once the fetch lands.
 */
async function openDocument(api: CspApi, ref: string, docKey: string, tab: WindowProxy) {
  const { blob } = await api.benefitCaseDocument(ref, docKey)
  const url = URL.createObjectURL(blob)
  tab.location.href = url
  // Released once the tab has had it; revoking immediately would break the open.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
