import { friendly, UserFacingError } from '../../../api/problems'
import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { Pagination } from '../../../components/Pagination'
import { Sheet } from '../../../components/Sheet'
import { BenefitCasesByStatusChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { docName } from '../../../components/DocumentPicker'
import { C } from '../../../theme/tokens'
import { useBenefitCase, useBenefitCaseQueue, useDecideBenefitCase, usePayBenefitCase } from '../../../api/queries'
import { NotLive, dayFirst, naira, useLive } from '../../../api/live'
import { useApi } from '../../../api/provider'
import { useAuth } from '../../../api/auth'
import type { CspApi } from '../../../api/client'
import type { BenefitCaseQueueItem } from '../../../api/types'
import { useT } from '../../../i18n'

/** The wording a case's status deserves in front of the person deciding it. */
function stateLook(status: string): { label: string; tone: 'green' | 'ochre' | 'clay' | 'grey' } {
  switch (status) {
    case 'reported':
      return { label: 'Waiting on papers', tone: 'ochre' }
    case 'verifying':
      return { label: 'To decide', tone: 'clay' }
    case 'approved':
      return { label: 'Approved · to pay', tone: 'green' }
    case 'paid':
      return { label: 'Paid', tone: 'green' }
    case 'declined':
      return { label: 'Declined', tone: 'grey' }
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
        <PageTitle>Benefit cases to decide</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_queue} /> : <PageSub>{t.loading}</PageSub>}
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
      <PageTitle>Benefit cases to decide</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 680 }}>
        Every benefit case across participating MDAs, oldest first. Deciding one and paying it are two permissions
        held by two people — the database enforces that separately, so a console that offered both to
        one account would still be refused.
      </PageSub>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 18 }}>
        {[
          { v: toDecide, k: 'Waiting for a decision', tone: 'clay' as const },
          { v: toPay, k: 'Approved, not yet paid', tone: 'green' as const },
          { v: waiting, k: 'Still missing papers', tone: 'ochre' as const },
        ].map((s) => (
          <Panel key={s.k} pad={16} style={{ padding: '15px 16px' }}>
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

      <Kicker size={9.5} style={{ marginTop: 24 }}>THE QUEUE</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {pagedCases.map((benefitCase) => (
          <QueueRow
            key={benefitCase.ref}
            benefitCase={benefitCase}
            open={openRef === benefitCase.ref}
            onToggle={() => setOpenRef(openRef === benefitCase.ref ? null : benefitCase.ref)}
          />
        ))}
        {queue.cases.length === 0 && (
          <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
            Nothing waiting. That is the whole queue, not a filtered view of it.
          </div>
        )}
      </div>

      {queue.cases.length > pageSize && (
        <Pagination page={safePage} pageSize={pageSize} total={queue.cases.length} noun="cases" onPageChange={setPage} />
      )}

      <Sheet
        open={openRef !== null}
        onClose={() => setOpenRef(null)}
        kicker="BENEFIT CASE"
        title={openCaseSummary ? `Late ${openCaseSummary.memberName}` : (openRef ?? 'Benefit case')}
        subtitle={
          openCaseSummary
            ? `${openCaseSummary.ref} · ${openCaseSummary.cspId}${openCaseSummary.mda ? ` · ${openCaseSummary.mda}` : ''}`
            : undefined
        }
        positionLabel={openIdx >= 0 ? `Case ${openIdx + 1} of ${queue.cases.length}` : undefined}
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
  const look = stateLook(benefitCase.status)
  const skin = SKIN[look.tone]

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      style={{
        width: '100%', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
        padding: 15,
        border: open ? `1.5px solid ${C.g}` : `1px solid ${skin.bc}`,
        borderRadius: 11,
        background: open ? C.gTint : C.white,
        cursor: 'pointer', textAlign: 'left',
      }}
    >
      <Mono size={11.5} color={C.faint} style={{ minWidth: 110 }}>{benefitCase.ref}</Mono>
      <span style={{ flex: 1, minWidth: 150 }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>
          Late {benefitCase.memberName}
        </span>
        <span style={{ display: 'block', fontSize: 12, color: C.faint, marginTop: 1 }}>
          {benefitCase.cspId}
          {benefitCase.mda ? ` · ${benefitCase.mda}` : ''}
          {' '}· reported {dayFirst(benefitCase.reportedAt)}
          {benefitCase.outstandingDocs > 0 && ` · ${benefitCase.outstandingDocs} paper${benefitCase.outstandingDocs > 1 ? 's' : ''} outstanding`}
        </span>
      </span>
      <span
        style={{
          flex: 'none', fontSize: 12.5, fontWeight: 600, color: skin.fg,
          background: skin.bg, border: `1px solid ${skin.bc}`, borderRadius: 99, padding: '4px 11px',
        }}
      >
        {look.label}
      </span>
      <Icon name="ph ph-caret-right" size={15} color={C.faint} />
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
        {failed ? <NotLive what={t.sh_notlive_what_benefit_case} /> : <div style={{ fontSize: 13, color: C.faint, marginTop: 12 }}>{t.loading}</div>}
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
          'That document could not be opened — the browser blocked the new tab. Allow pop-ups for this site and try again.',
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
          <Kicker size={9.5}>THE TRAIL</Kicker>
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
          <Kicker size={9.5}>THE EVIDENCE</Kicker>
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
                      Read it
                    </button>
                  ) : (
                    <Mono size={10.5} color={received ? C.g : C.ochre}>
                      {received ? 'RECEIVED' : 'WAITING'}
                    </Mono>
                  )}
                </div>
              )
            })}
            {benefitCase.documents.length === 0 && (
              <div style={{ fontSize: 12.5, color: C.faint }}>No documents on this case.</div>
            )}
            {docError != null && <Refused error={docError} />}
          </div>
        </div>
      </div>

      {/* ── The decision ─────────────────────────────────────────────────── */}
      {benefitCase.status === 'verifying' && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.line7}` }}>
          <Kicker size={9.5}>YOUR DECISION</Kicker>
          {!mayDecide ? (
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
              Your role reads benefit cases but does not decide them. A benefit officer does this.
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <label style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                    Why — kept on the case trail
                  </span>
                  <input
                    className="field"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Certificate and ID checked against the record"
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ flex: '0 1 180px' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                    Amount (₦), on approval
                  </span>
                  <input
                    className="field"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                    placeholder="5000000"
                    style={{ width: '100%' }}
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
                  Approve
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
                  title="Asking for more is not available in this demo."
                  onClick={() => decide('request_more')}
                >
                  Ask for more
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ height: 42, padding: '0 18px', fontSize: 14, color: C.clayInk, borderColor: C.clay }}
                  disabled={noteTooShort || decideCase.isPending}
                  onClick={() => decide('decline')}
                >
                  Decline
                </button>
                {noteTooShort && (
                  <span style={{ alignSelf: 'center', fontSize: 12.5, color: C.mut }}>
                    Say why first — a decision with no reason on the record is the one an ombudsman asks about.
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 10 }}>
                Asking for more is not available in this demo: the family would not be told, and they would have no
                new upload prompt for what was asked for. Approve or decline instead, with a reason.
              </div>
            </>
          )}
          {decideCase.isError && <Refused error={decideCase.error} />}
        </div>
      )}

      {/* ── Paying it ────────────────────────────────────────────────────── */}
      {benefitCase.status === 'approved' && (
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.line7}` }}>
          <Kicker size={9.5}>SEND THE MONEY</Kicker>
          {!mayPay ? (
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
              Approved. Operations sends it — and never the person who approved it, which the database
              holds as well as this screen.
            </div>
          ) : (
            <>
              <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
                {naira(benefitCase.amountMinor)} to the account on the member's record. NIBSS is asked whose
                account this is first, and the name it returns is what gets stored — that is what
                catches a transposed digit.
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <label style={{ flex: '0 1 140px' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>Bank code</span>
                  <input
                    className="field"
                    inputMode="numeric"
                    value={bankCode}
                    onChange={(e) => setBankCode(e.target.value.replace(/\D/g, '').slice(0, 3))}
                    placeholder="058"
                    style={{ width: '100%' }}
                  />
                </label>
                <label style={{ flex: '0 1 200px' }}>
                  <span style={{ display: 'block', fontSize: 12, color: C.mut, marginBottom: 4 }}>
                    Account number
                  </span>
                  <input
                    className="field"
                    inputMode="numeric"
                    value={account}
                    onChange={(e) => setAccount(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="0123456789"
                    style={{ width: '100%' }}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ alignSelf: 'flex-end', height: 42, padding: '0 20px', fontSize: 14 }}
                  disabled={bankCode.length !== 3 || account.length !== 10 || pay.isPending}
                  onClick={() => pay.mutate({ bankCode, accountNumber: account })}
                >
                  {pay.isPending ? 'Sending…' : 'Send payment'}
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
              Sent — {naira(pay.data.amountMinor)} to {pay.data.accountName}, session{' '}
              <Mono size={11.5} color={C.gd}>{pay.data.sessionId}</Mono>. The name is the bank's, not
              the one typed here.
            </div>
          )}
        </div>
      )}
    </div>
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
  const message = friendly(error, 'That was refused.')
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
