import { friendly } from '../../../api/problems'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Icon } from '../../../components/Icon'
import { ExceptionsByKindChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import {
  useCloseCycle, useCycles, useMemberDetail, useProposeResolution, useReconciliation, useResolveException,
  useSponsorDashboard,
} from '../../../api/queries'
import { NotLive, naira, dayFirst, monthName, periodLabel, useLive } from '../../../api/live'
import { downloadCsv } from '../../../api/csv'
import type { ReconciliationException } from '../../../api/types'

/**
 * The matched member's identity, from the member-detail read.
 *
 * A child component rather than a hook in the exception screen: the exception
 * is found after the screen's early return, and a hook there would run on a
 * different render than the ones above it. Rendered only while the exception
 * names a member; when the read has not answered yet, the panel stays short
 * rather than showing a row it cannot fill.
 */
function ExceptionMemberIdentity({ sponsorId, memberId }: { sponsorId: string; memberId: string }) {
  const { data: detail } = useLive(useMemberDetail(sponsorId, memberId))
  if (!detail) return null
  const rows = [
    { k: 'Grade', v: detail.grade ?? '—' },
    { k: 'MDA', v: detail.mda },
    { k: 'Member since', v: dayFirst(detail.memberSince) },
  ]
  return (
    <>
      {rows.map((r) => (
        <div
          key={r.k}
          style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: `1px solid ${C.line7}` }}
        >
          <span style={{ fontSize: 12.5, color: C.mut }}>{r.k}</span>
          <Mono size={13} weight={500} color={C.ink} style={{ textAlign: 'right' }}>{r.v}</Mono>
        </div>
      ))}
    </>
  )
}

/** The four the server accepts — see the `exception_action` enum. */
type ExceptionAction = 'match' | 'waive' | 'chase' | 'remove'

/**
 * What a kind of exception is usually resolved as.
 *
 * A default, not a decision: the officer picks from the four options on screen
 * and that choice wins. This is only what happens if they write a note and
 * press without choosing — and it is the obvious answer in each case, which is
 * why the option is listed first.
 */
function defaultActionFor(kind: string): ExceptionAction {
  switch (kind) {
    case 'unmatched':
      return 'match'
    case 'left_service':
    case 'mandate_revoked':
      return 'remove'
    case 'wrong_amount':
      return 'waive'
    default:
      return 'chase'
  }
}

/**
 * What each kind of exception is called, and how it looks.
 *
 * The wire uses `no_deduction`; an officer reads "No deduction". Keeping the
 * mapping in one table rather than in the JSX means the filter chips, the match
 * bar, the legend and the rows cannot start disagreeing about what a kind is —
 * which they did, in the design bundle, for `left_service`.
 */
const KINDS: Record<string, { label: string; tone: 'clay' | 'ochre'; icon: string; bg: string }> = {
  unmatched: { label: 'Unmatched', tone: 'clay', icon: 'ph-fill ph-warning-diamond', bg: C.clay },
  no_deduction: { label: 'No deduction', tone: 'ochre', icon: 'ph ph-clock-countdown', bg: C.ochre },
  wrong_amount: { label: 'Wrong amount', tone: 'ochre', icon: 'ph ph-scales', bg: C.ochreBorder },
  left_service: { label: 'Left service', tone: 'clay', icon: 'ph ph-sign-out', bg: '#D98F6A' },
  no_funds: { label: 'No funds', tone: 'ochre', icon: 'ph ph-clock-countdown', bg: C.ochre },
  mandate_revoked: { label: 'Mandate revoked', tone: 'clay', icon: 'ph-fill ph-warning-diamond', bg: C.clay },
}

const kindOf = (key: string) =>
  KINDS[key] ?? { label: key.replace(/_/g, ' '), tone: 'ochre' as const, icon: 'ph ph-question', bg: C.ochre }

/**
 * The line under a row's name.
 *
 * Whatever the file or the bank actually said, because the mismatch is the
 * evidence. A row we could not match shows the name as written *and* the
 * service number as written — that pair is the entire reason an officer has to
 * look at it rather than a rule resolving it.
 */
function evidenceFor(e: ReconciliationException): string {
  if (e.nameAsWritten || e.serviceNoAsWritten) {
    const parts = [e.serviceNoAsWritten && `SVC ${e.serviceNoAsWritten}`, 'not in our list']
    return parts.filter(Boolean).join(' · ')
  }
  return [e.cspId && `CSP ${e.cspId}`, e.ourServiceNo && `SVC ${e.ourServiceNo}`]
    .filter(Boolean)
    .join(' · ')
}

/** The second line: what happened, in money or in the rail's own words. */
function detailFor(e: ReconciliationException): string {
  if (e.railResponse) return e.railResponse
  if (e.kind === 'wrong_amount') {
    return `${naira(e.receivedMinor)} against a ${naira(e.expectedMinor)} plan`
  }
  if (e.proposedAt) return `Proposed ${dayFirst(e.proposedAt)} — waiting on an approver`
  return 'Needs a decision'
}

/**
 * Reconciliation queue. The core screen of the console: matching one lump-sum
 * credit against thousands of members, and deciding the rows that did not
 * match. The cycle stays blocked until every row here has an answer.
 */
export function ConsoleRecon() {
  const { filter, set, go } = useConsole()
  const { can } = useAuth()

  /* Two reads. The dashboard carries which cycle is open — there is no cycle id
     in the URL, because an officer navigates to "reconciliation", not to a
     cycle — and the reconciliation itself hangs off that. TanStack dedupes the
     dashboard with the one the home screen already fetched. */
  const { data: dash } = useLive(useSponsorDashboard())
  /* The cycle picker: every cycle on this sponsor, newest first. The officer
     picks one; until they do, the dashboard's latest cycle is the one shown.
     The reconciliation, the close button and the copy below all follow the
     picked cycle, not the dashboard's. */
  const { data: cycleList } = useLive(useCycles(dash?.sponsor.id ?? ''))
  const [pickedCycleId, setPickedCycleId] = useState<string | null>(null)
  const effectiveCycleId = pickedCycleId ?? dash?.cycle?.id ?? ''
  const pickedCycle = cycleList?.cycles.find((c) => c.cycleId === effectiveCycleId)
  const { data: recon, failed } = useLive(useReconciliation(dash?.sponsor.id ?? '', effectiveCycleId))
  /*
   * Every hook above the early return. useCloseCycle used to sit below it,
   * so the loading render called one fewer hook than the loaded render and
   * React threw "rendered more hooks than during the previous render" the
   * moment the data arrived — with no error boundary the whole tree
   * unmounted. The mutation fires only on click, so calling it before the
   * data loads changes nothing but the hook order.
   */
  const close = useCloseCycle()
  if (!dash || !recon) {
    return (
      <>
        <PageTitle>Return file</PageTitle>
        {failed ? <NotLive what="This reconciliation" /> : <PageSub>Loading…</PageSub>}
      </>
    )
  }

  /* Everything below is derived from one response. The bar, the legend, the
     chips and the rows were four hand-kept lists that had already drifted
     apart; now a kind that appears in the data appears in all four or in none. */
  const kinds = Object.entries(recon.summary.byKind).filter(([, n]) => n > 0)
  const settledLabel = 'Matched'

  const matchBar = [
    { key: 'matched', flex: recon.matched, bg: C.g },
    ...kinds.map(([key, n]) => ({ key, flex: n, bg: kindOf(key).bg })),
  ]

  const legend = [
    { label: settledLabel, n: recon.matched.toLocaleString('en-NG'), bg: C.g },
    ...kinds.map(([key, n]) => ({ label: kindOf(key).label, n: String(n), bg: kindOf(key).bg })),
  ]

  // Index 0 is "All"; the rest line up with `kinds`, so the chip an officer
  // presses and the rows they get are the same list read twice.
  const filters: [string, string][] = [
    ['All', String(recon.summary.total)],
    ...kinds.map(([key, n]): [string, string] => [kindOf(key).label, String(n)]),
  ]

  const rows =
    filter === 0
      ? recon.exceptions
      : recon.exceptions.filter((e) => e.kind === kinds[filter - 1]?.[0])

  const total = recon.matched + recon.summary.total

  /* Closing the cycle is the moment money becomes membership for everybody on it, so
     it has three gates and they are not the same gate:
       — the role may not be allowed to close at all (a preparer is not), so the
         button is not rendered for them at all — the copy below says who closes;
       — the cycle may still have undecided rows, which the server refuses with
         a 409 and which this can say before the click,
       — and the request itself can fail.
     Each gets its own sentence, because "cannot close" covering all three tells
     an officer nothing about what to do next. */
  const mayClose = can('CYCLE_CLOSE')
  const blocked = recon.summary.open > 0
  const closeCycle = () => {
    if (!mayClose || blocked || close.isPending) return
    close.mutate({ sponsorId: dash?.sponsor.id ?? '', cycleId: effectiveCycleId })
  }

  /* The picked cycle's month, for the title and the close note. The dashboard
     only knows the latest cycle's dates and counts, so anything dated — when
     the file arrived, how many were scheduled — is said only for the latest
     cycle, and a past cycle is introduced by its state instead. */
  const isLatestCycle = effectiveCycleId === dash.cycle?.id
  const cyclePeriod = pickedCycle?.period ?? dash.cycle?.period

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <PageTitle>
            Return file · {periodLabel(cyclePeriod)}
          </PageTitle>
          <PageSub style={{ lineHeight: 1.5 }}>
            {isLatestCycle
              ? `Received ${dayFirst(dash.cycle?.returnedAt)} · ${total.toLocaleString('en-NG')} rows · matched against ${(dash.cycle?.scheduledCount ?? 0).toLocaleString('en-NG')} scheduled members.`
              : `Past cycle · ${pickedCycle?.state ?? ''} · ${total.toLocaleString('en-NG')} rows.`}
          </PageSub>
        </div>
      </div>

      {cycleList && cycleList.cycles.length > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16 }}>
          <label htmlFor="recon-cycle" style={{ fontSize: 12.5, fontWeight: 600, color: C.mut }}>
            Cycle
          </label>
          <select
            id="recon-cycle"
            value={effectiveCycleId}
            onChange={(e) => setPickedCycleId(e.target.value || null)}
            style={{
              padding: '9px 12px', border: `1px solid ${C.line3}`, borderRadius: 9,
              background: C.white, fontSize: 13.5, color: C.ink, fontFamily: 'inherit',
            }}
          >
            {cycleList.cycles.map((c) => (
              <option key={c.cycleId} value={c.cycleId}>
                {periodLabel(c.period)} · {c.state}
              </option>
            ))}
          </select>
        </div>
      )}

      <Panel pad={18} style={{ marginTop: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
          <Kicker size={9.5}>MATCH RESULT</Kicker>
          <div style={{ fontSize: 12.5, color: C.mut }}>
            {recon.matched.toLocaleString('en-NG')} of {total.toLocaleString('en-NG')} members
            reconciled — {recon.summary.open} need a decision
          </div>
        </div>
        <div style={{ display: 'flex', height: 12, borderRadius: 6, overflow: 'hidden', marginTop: 12, background: C.line7 }}>
          {matchBar.map((m) => (
            <div key={m.key} style={{ flex: m.flex, background: m.bg }} />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 11 }}>
          {legend.map((l) => (
            <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 9, height: 9, borderRadius: 3, background: l.bg }} />
              <span style={{ fontSize: 12.5, color: C.mut }}>{l.label}</span>
              <Mono size={12.5} weight={500}>{l.n}</Mono>
            </div>
          ))}
        </div>
      </Panel>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 22 }}>
        {filters.map(([label, n], i) => {
          const on = filter === i
          return (
            <button
              key={label}
              type="button"
              className="chip"
              onClick={() => set({ filter: i })}
              style={{
                padding: '8px 13px', borderRadius: 999,
                border: `1.5px solid ${on ? C.g : C.line3}`,
                background: on ? C.gTint : C.white,
                color: on ? C.gd : C.ink,
                fontSize: 12.5, fontWeight: on ? 600 : 500,
              }}
            >
              {label}
              <Mono size={11} color={on ? C.g : C.faint}>{n}</Mono>
            </button>
          )
        })}
      </div>

      {failed && <NotLive what="This return file" />}

      {/* Exceptions by kind, on the latest cycle — the chart owns its role
          gate, so a role without SPONSOR_READ sees nothing here and no query
          fires. It reads the same reconciliation the screen already fetched,
          so it shares that fetch rather than asking twice. */}
      <div style={{ marginTop: 14 }}>
        <ExceptionsByKindChart sponsorId={dash.sponsor.id} />
      </div>

      <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows.map((e) => {
          const kind = kindOf(e.kind)
          const skin = tone(kind.tone)
          return (
            <button
              key={e.id}
              type="button"
              className="pick"
              onClick={() => go('exception')}
              style={{
                gap: 13, padding: '14px 15px', border: `1px solid ${skin.bc}`,
                borderRadius: 11, background: C.white, flexWrap: 'wrap',
              }}
            >
              <Icon name={kind.icon} size={19} color={skin.ic} />
              <span style={{ flex: 1, minWidth: 170 }}>
                {/* The name as the file wrote it, when we could not match it.
                    "ADAEZE N OKAFOR" in shouting caps against our "Adaeze Nkiru
                    Okafor" is the mismatch, and normalising it here would hide
                    the one thing the officer is being asked to look at. */}
                <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>
                  {e.nameAsWritten ?? e.memberName ?? 'Unknown'}
                </span>
                <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                  {evidenceFor(e)}
                </Mono>
              </span>
              <span style={{ flex: 'none', minWidth: 140 }}>
                <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: skin.ic }}>{kind.label}</span>
                <span style={{ display: 'block', fontSize: 12, color: C.mut, marginTop: 1 }}>{detailFor(e)}</span>
              </span>
              <Mono size={13} style={{ flex: 'none', minWidth: 82, textAlign: 'right' }}>
                {naira(e.receivedMinor)}
              </Mono>
              <Icon name="ph ph-caret-right" size={15} color={C.ghost2} />
            </button>
          )
        })}
      </div>

      <div style={{ display: 'flex', gap: 9, marginTop: 16, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 46, padding: '0 18px', fontSize: 14, gap: 7 }}
          /* The export is the queue on screen, as a file. There is no
             exceptions export endpoint — the rows are already here — so the
             download is built from them, filtered as the officer sees them. */
          onClick={() =>
            downloadCsv(
              `exceptions-${(cyclePeriod ?? '').slice(0, 7) || 'cycle'}.csv`,
              ['Ref', 'Kind', 'Name as written', 'Service no as written', 'Member', 'Amount (NGN)', 'Detail'],
              rows.map((e) => [
                e.id,
                kindOf(e.kind).label,
                e.nameAsWritten ?? '',
                e.serviceNoAsWritten ?? '',
                e.memberName ?? '',
                (e.receivedMinor / 100).toFixed(2),
                detailFor(e),
              ]),
            )
          }
        >
          <Icon name="ph ph-download-simple" size={16} />
          Export exceptions
        </button>
        {/* Rendered only for a role that may close. Any other role sees the
            copy below instead of a button they cannot press: a viewer who
            cannot find the button assumes the console is broken; one who is
            told an approver signs off the month has learned how it works. */}
        {mayClose && (
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 46, padding: '0 20px', fontSize: 14.5, gap: 7 }}
            disabled={blocked || close.isPending}
            onClick={closeCycle}
          >
            <Icon name="ph ph-check-circle" size={16} />
            {close.isPending ? 'Closing…' : 'Close the cycle'}
          </button>
        )}
      </div>

      {close.isSuccess && (
        <div
          role="status"
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '12px 13px',
            border: `1px solid ${C.gBorder}`, borderRadius: 10, background: C.gTint,
          }}
        >
          <Icon name="ph-fill ph-check-circle" size={17} color={C.g} />
          <span style={{ fontSize: 13, lineHeight: 1.45, color: C.gInk }}>
            Closed. {recon.matched.toLocaleString('en-NG')} members have been told their
            contribution cleared.
          </span>
        </div>
      )}
      {close.isError && (
        <div
          role="alert"
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '12px 13px',
            border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
          }}
        >
          <Icon name="ph-fill ph-warning-circle" size={17} color={C.clay} />
          <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>
            {friendly(close.error, 'That could not be closed.')}
          </span>
        </div>
      )}

      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.faint, marginTop: 10, maxWidth: 620 }}>
        {!mayClose
          ? 'Closing a cycle is an approver\u2019s decision. Yours is to clear the rows above; an approver signs off the month.'
          : `Closing the cycle tells ${recon.matched.toLocaleString('en-NG')} members their ${monthName(cyclePeriod)} contribution cleared.${blocked ? ` It is blocked while ${recon.summary.open} row(s) above are undecided.` : ''}`}
      </div>
    </>
  )
}

/**
 * A single exception, with the file row and the member record side by side and
 * four decisions. This is where money becomes membership — or does not.
 */
export function ConsoleException() {
  const { profile, go } = useConsole()
  /* Maker-checker, in the console as well as in the aspect layer and the DB
     constraint. Three places, because the first two are conveniences and only
     the third cannot be gone around.

     Two separate capabilities, not one: a preparer may *propose* and an
     approver may *apply*. Gating both on "may resolve" left the preparer with a
     button they could read and not press, which is the opposite of the point —
     proposing is their half of the control.

     A role with neither capability sees no decision controls at all (below):
     the cards, the note and the submit button are not rendered for them, and
     they read the proposed resolution instead. */
  const { can, session } = useAuth()
  const mayResolve = can('EXCEPTION_RESOLVE')
  const mayPropose = can('EXCEPTION_PROPOSE')
  const mayAct = mayPropose || mayResolve

  const { data: dash } = useLive(useSponsorDashboard())
  const { data: recon } = useLive(useReconciliation(dash?.sponsor.id ?? '', dash?.cycle?.id ?? ''))
  /*
   * Every hook above the early return. These five used to sit below it, so
   * the loading render called fewer hooks than the loaded render and React
   * threw "rendered more hooks than during the previous render" the moment
   * the data arrived — with no error boundary the whole tree unmounted.
   * The mutations fire only on click and the form state starts empty, so
   * calling them before the data loads changes nothing but the hook order.
   */
  const { pathname } = useLocation()
  const [note, setNote] = useState('')
  const [chosen, setChosen] = useState<ExceptionAction | null>(null)
  const propose = useProposeResolution()
  const resolve = useResolveException()
  if (!dash || !recon) {
    return (
      <>
        <PageTitle>Reconciliation</PageTitle>
        <PageSub>Loading…</PageSub>
      </>
    )
  }
  /* The queue's first undecided row. The URL carries a member reference rather
     than an exception id — an officer forwards "the exception on CSP-114-88214"
     to a colleague by pasting the address bar — so the row is found by it and
     falls back to the head of the queue. The console is one `/console/*` route,
     so the reference is read off the path rather than from a route param. */
  const record = decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '')
  const exception =
    recon.exceptions.find((e) => e.cspId === record) ??
    recon.exceptions.find((e) => e.resolvedAt === null) ??
    recon.exceptions[0]

  const pending = propose.isPending || resolve.isPending
  const failure = propose.error ?? resolve.error
  const done = propose.isSuccess || resolve.isSuccess

  /* Maker–checker is a person, not a role — the Authorise pattern, one screen
     over. Musa holds EXCEPTION_RESOLVE as well as EXCEPTION_PROPOSE, so a role
     check alone would offer him Resolve on an exception he proposed, and the
     server would refuse him. The exception carries its proposer (proposed_by,
     the officer's user id), so the match is exact — the same user-id
     comparison Authorise uses (batch.createdBy vs session.userId). */
  const proposedByMe =
    mayResolve &&
    exception?.proposedBy != null &&
    session?.userId != null &&
    exception.proposedBy === session.userId

  /* One button, two halves of the same control. A preparer's press records what
     they think should happen; an approver's applies it. The server refuses an
     approver who is also the proposer — see checker_is_not_maker — so this is a
     convenience, not the safeguard. */
  const submit = () => {
    if (!exception || pending || proposedByMe || !note.trim()) return
    const action = chosen ?? defaultActionFor(exception.kind)
    if (mayResolve) resolve.mutate({ exceptionId: exception.id, note })
    else if (mayPropose) propose.mutate({ exceptionId: exception.id, action, note })
  }

  // From the exception itself: what the file or the bank wrote, and what our
  // record holds. The member's grade and MDA come from the member-detail read
  // below, where the exception has a member to read them from — the exception
  // object carries neither. A masked NIN is still not shown: no endpoint
  // exposes it.
  const filePanel = [
    { k: 'Name as written', v: exception?.nameAsWritten ?? '—', alert: true },
    { k: 'Service number', v: exception?.serviceNoAsWritten ?? '—', alert: true },
    { k: 'Amount deducted', v: exception ? naira(exception.receivedMinor) : '—', alert: false },
    { k: 'Deduction code', v: profile.code, alert: false },
  ]

  const memberPanel = [
    { k: 'Name on our record', v: exception?.memberName ?? '—', match: true },
    { k: 'Service number', v: exception?.ourServiceNo ?? '—', match: false },
    { k: 'Plan amount', v: exception ? naira(exception.expectedMinor) : '—', match: true },
    { k: 'CSP-ID', v: exception?.cspId ?? '—', match: null },
  ]

  const actions = [
    { title: `Link this deduction to ${exception?.memberName ?? 'this member'}`, sub: `Credits the ${monthName(dash.cycle?.period)} contribution and corrects the service number on our record. They get an SMS today.`, icon: 'ph-fill ph-link', t: 'green' as const, action: 'match' as const },
    { title: 'Create a new member from the file row', sub: 'Use only if this really is a different person. Enrolment still needs their NIN verified and a beneficiary named.', icon: 'ph ph-user-plus', t: 'neutral' as const, action: 'remove' as const },
    { title: 'Return the money to payroll', sub: `${exception ? naira(exception.receivedMinor) : '—'} goes back on next month’s schedule as a credit. Use when nobody should have been deducted.`, icon: 'ph ph-arrow-u-up-left', t: 'ochre' as const, action: 'waive' as const },
    { title: `Hold and ask ${profile.destShort}`, sub: 'Parks the row and drafts a query with the file reference. The cycle stays open until it comes back.', icon: 'ph ph-chat-circle-text', t: 'neutral' as const, action: 'chase' as const },
  ]

  return (
    <>
      <button type="button" className="btn-back" onClick={() => go('recon')} style={{ padding: '2px 0 10px' }}>
        <Icon name="ph ph-arrow-left" size={16} />
        Reconciliation queue
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Mono
          size={10}
          color={C.clay}
          style={{ letterSpacing: '.1em', border: `1px solid ${C.clayBorder}`, borderRadius: 5, padding: '3px 8px' }}
        >
          {exception ? kindOf(exception.kind).label.toUpperCase() : 'EXCEPTION'}
        </Mono>
        <Mono size={11.5} color={C.faint}>
          {exception ? `${exception.id} · ${recon.exceptions.indexOf(exception) + 1} of ${recon.exceptions.length}` : '—'}
        </Mono>
      </div>

      <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: '-.02em', marginTop: 8, textWrap: 'balance' }}>
        {exception ? `${naira(exception.receivedMinor)} — ${kindOf(exception.kind).label}` : 'Exception'}
      </div>
      <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 660 }}>
        {exception?.railResponse ?? 'The payroll file and our record do not agree on this row. Until it is resolved the money sits unallocated and nobody gets credited.'}
      </div>

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(272px,1fr))',
          gap: 12, marginTop: 20, alignItems: 'start',
        }}
      >
        <div style={{ padding: 17, border: `1.5px solid ${C.clayBorder}`, borderRadius: 12, background: C.white }}>
          <Kicker size={9.5} color={C.clay}>
            FROM THE PAYROLL FILE
          </Kicker>
          {filePanel.map((r) => (
            <div
              key={r.k}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: `1px solid ${C.line7}` }}
            >
              <span style={{ fontSize: 12.5, color: C.mut }}>{r.k}</span>
              <Mono size={13} weight={500} color={r.alert ? C.clay : C.ink} style={{ textAlign: 'right' }}>{r.v}</Mono>
            </div>
          ))}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 11 }}>
            {`From the ${periodLabel(dash.cycle?.period)} return file, exactly as sent by ${profile.destShort}.`}
          </div>
        </div>

        <div style={{ padding: 17, border: `1px solid ${C.gBorder}`, borderRadius: 12, background: C.white }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <Kicker size={9.5} color={C.g}>
              CLOSEST MEMBER MATCH
            </Kicker>
          </div>
          {memberPanel.map((r) => (
            <div
              key={r.k}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: `1px solid ${C.line7}` }}
            >
              <span style={{ fontSize: 12.5, color: C.mut }}>{r.k}</span>
              <Mono
                size={13}
                weight={500}
                color={r.match === null ? C.ink : r.match ? C.g : C.clay}
                style={{ textAlign: 'right' }}
              >
                {r.v}
              </Mono>
            </div>
          ))}
          {exception?.memberId && (
            <ExceptionMemberIdentity sponsorId={dash.sponsor.id} memberId={exception.memberId} />
          )}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.mut, marginTop: 11 }}>
            Same NIN, same grade level, name spelled differently and one digit out on the service number — almost certainly a payroll typo, not a different person.
          </div>
        </div>
      </div>

      {mayAct && (
        <>
          <Kicker size={9.5} style={{ marginTop: 24 }}>WHAT DO YOU WANT TO DO</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 9 }}>
            {actions.map((a) => {
              const skin = tone(a.t)
              return (
                <button
                  key={a.title}
                  type="button"
                  className="pick"
                  aria-pressed={chosen === a.action}
                  onClick={() => setChosen(a.action)}
                  style={{
                    alignItems: 'flex-start', gap: 12, padding: '14px 15px',
                    // The chosen one is outlined rather than merely tinted: this is
                    // a record of a decision someone is accountable for, and which
                    // one they picked must be legible at a glance before they
                    // write the note that goes on the audit trail.
                    border: `1.5px solid ${
                      chosen === a.action ? C.g : a.t === 'green' ? C.gBorder3 : skin.bc
                    }`,
                    borderRadius: 11,
                    background: chosen === a.action || a.t === 'green' ? C.gTint : C.white,
                  }}
                >
                  <Icon name={a.icon} size={19} color={skin.ic} style={{ marginTop: 1 }} />
                  <span style={{ flex: 1 }}>
                    <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: skin.fg }}>{a.title}</span>
                    <span style={{ display: 'block', fontSize: 12.5, lineHeight: 1.45, color: C.mut, marginTop: 2 }}>{a.sub}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </>
      )}

      {!mayAct && (
        <Panel pad={16} style={{ marginTop: 24, padding: '15px 16px' }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>What happens next</div>
          {exception?.proposedAction ? (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
              Proposed{exception.proposedAt ? ` ${dayFirst(exception.proposedAt)}` : ''}:{' '}
              {actions.find((a) => a.action === exception.proposedAction)?.title ?? exception.proposedAction}
              {exception.proposedNote ? ` — “${exception.proposedNote}”` : ''}
            </div>
          ) : (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
              No resolution has been proposed for this row yet.
            </div>
          )}
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
            A preparer proposes a fix; an approver resolves it. Your role reads
            this queue — it does not decide rows.
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 11, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 44, padding: '0 18px', color: C.mut }}
              onClick={() => go('recon')}
            >
              Skip for now
            </button>
          </div>
        </Panel>
      )}

      {mayAct && (
        <Panel pad={16} style={{ marginTop: 16, padding: '15px 16px' }}>
          {/* Whatever is decided, the reason is kept — this is the audit trail the
              whole product is sold on. */}
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            Why did this happen? <span style={{ fontWeight: 400, color: C.faint }}>(kept on the audit trail)</span>
          </div>
          <textarea
            rows={2}
            aria-label="Why did this happen?"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. name corrected on payroll in July, our record not updated"
            style={{
              width: '100%', boxSizing: 'border-box', marginTop: 9, padding: '11px 12px',
              border: `1px solid ${C.line3}`, borderRadius: 9, background: '#FDFDFB',
              fontSize: 13, lineHeight: 1.5, color: C.ink, resize: 'vertical', fontFamily: 'inherit',
            }}
          />
          <div style={{ display: 'flex', gap: 9, marginTop: 11, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 44, padding: '0 18px', color: C.mut }}
              onClick={() => go('recon')}
            >
              Skip for now
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              style={{ height: 44, padding: '0 20px' }}
              /* A note is required, not encouraged. The server enforces it too,
                 but being told after the fact that the reason was too short means
                 retyping it — and this is the field the audit trail is made of. */
              disabled={proposedByMe || pending || note.trim().length < 4}
              title={
                proposedByMe
                  ? 'You proposed this resolution — another approver must resolve it.'
                  : note.trim().length < 4
                    ? 'Say why first — it is kept on the audit trail.'
                    : undefined
              }
              onClick={submit}
            >
              {pending ? 'Saving…' : mayResolve ? 'Resolve and go to next' : 'Send for approval'}
            </button>
          </div>

          {done && (
            <div
              role="status"
              style={{
                display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 11, padding: '11px 12px',
                border: `1px solid ${C.gBorder}`, borderRadius: 10, background: C.gTint,
              }}
            >
              <Icon name="ph-fill ph-check-circle" size={16} color={C.g} />
              <span style={{ fontSize: 13, lineHeight: 1.45, color: C.gInk }}>
                {mayResolve
                  ? 'Resolved. The member is being told.'
                  : 'Sent. An approver sees it in their queue — it cannot be signed off by you.'}
              </span>
            </div>
          )}
          {failure && (
            <div
              role="alert"
              style={{
                display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 11, padding: '11px 12px',
                border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
              }}
            >
              <Icon name="ph-fill ph-warning-circle" size={16} color={C.clay} />
              {/* Verbatim. "An exception cannot be resolved by the person who
                  proposed it" is the control explaining itself; a generic
                  apology teaches an officer that the console is flaky. */}
              <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>
                {friendly(failure, 'That could not be saved.')}
              </span>
            </div>
          )}
          {/* Greyed out with the reason, not hidden. A preparer who cannot find
              the button assumes the console is broken; one who is told an approver
              has to sign it off has learned how the control works. */}
          {!mayResolve && mayPropose && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
              Resolving an exception is an approver's decision, and it cannot be the
              same person who proposed it. Yours goes to the approver's queue.
            </div>
          )}
          {proposedByMe && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
              You proposed this resolution — another approver must resolve it.
            </div>
          )}
        </Panel>
      )}
    </>
  )
}
