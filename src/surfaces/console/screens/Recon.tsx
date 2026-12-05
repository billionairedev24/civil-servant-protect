import { friendly } from '../../../api/problems'
import { ApiError } from '../../../api/client'
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { Pagination } from '../../../components/Pagination'
import { Sheet } from '../../../components/Sheet'
import { ExceptionsByKindChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel, Table, TableHead } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import {
  useCloseCycle, useCycles, useExceptionDetail, useMemberDetail, usePayrollBatches,
  useProposeResolution, useReconciliation, useResolveException,
  useSponsorDashboard,
} from '../../../api/queries'
import { NotLive, naira, dayFirst, monthName, periodLabel, titleCase, useLive } from '../../../api/live'
import { downloadCsv } from '../../../api/csv'
import type { ReconciliationException } from '../../../api/types'
import { fill, useT, type Strings } from '../../../i18n'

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
  const t = useT()
  const { data: detail } = useLive(useMemberDetail(sponsorId, memberId))
  if (!detail) return null
  const rows = [
    { k: t.con_recon_grade, v: detail.grade ?? '—' },
    { k: 'MDA', v: detail.mda },
    { k: t.con_recon_member_since, v: dayFirst(detail.memberSince) },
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

/* One shared grid for the exceptions table: the header row and every row
   use this template, so the kind, detail and amount columns line up down
   the page instead of drifting with each row's name. */
/* The one input style (Admin.tsx `pwdInput`): every text input on this screen
   uses it. `fontFamily: inherit` is the one addition: a bare input does not
   inherit the page font. */
const inputStyle = {
  width: '100%', boxSizing: 'border-box', padding: '11px 12px',
  border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 15, fontFamily: 'inherit',
} as const
const EXCEPTION_TEMPLATE = '28px minmax(190px, 1.7fr) minmax(170px, 1.2fr) minmax(90px, 0.7fr) 20px'

/**
 * Which option is the obvious answer for a kind of exception.
 *
 * A recommendation, not a selection: it is shown as a "Recommended" tag on
 * the option, and the officer still has to choose explicitly. It used to
 * also be the silent default — write a note and press without choosing and
 * the first option won — and the first option was painted green whether it
 * was chosen or not, so it read as pre-selected. Both are gone: nothing is
 * chosen until the officer chooses it, and the recommendation is a tag, not
 * a green background.
 */
function recommendedActionFor(kind: string): ExceptionAction {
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
/**
 * A key whose value is a plain string — the `Strings` table also holds
 * `string[]` members, so indexing it with a bare `keyof Strings` widens
 * the result to `string | string[] | string[][]`.
 */
type StringKey = { [K in keyof Strings]: Strings[K] extends string ? K : never }[keyof Strings]

const KIND_KEYS: Record<string, StringKey> = {
  unmatched: 'con_kind_unmatched',
  no_deduction: 'con_kind_no_deduction',
  wrong_amount: 'con_kind_wrong_amount',
  left_service: 'con_kind_left_service',
  no_funds: 'con_kind_no_funds',
  mandate_revoked: 'con_kind_mandate_revoked',
}

const KIND_TONES: Record<string, { tone: 'clay' | 'ochre'; icon: string; bg: string }> = {
  unmatched: { tone: 'clay', icon: 'ph-fill ph-warning-diamond', bg: C.clay },
  no_deduction: { tone: 'ochre', icon: 'ph ph-clock-countdown', bg: C.ochre },
  wrong_amount: { tone: 'ochre', icon: 'ph ph-scales', bg: C.ochreBorder },
  left_service: { tone: 'clay', icon: 'ph ph-sign-out', bg: '#D98F6A' },
  no_funds: { tone: 'ochre', icon: 'ph ph-clock-countdown', bg: C.ochre },
  mandate_revoked: { tone: 'clay', icon: 'ph-fill ph-warning-diamond', bg: C.clay },
}

const kindOf = (t: Strings, key: string) => {
  const meta = KIND_TONES[key]
  const labelKey = KIND_KEYS[key]
  return meta && labelKey
    ? { label: t[labelKey], tone: meta.tone, icon: meta.icon, bg: meta.bg }
    : { label: key.replace(/_/g, ' '), tone: 'ochre' as const, icon: 'ph ph-question', bg: C.ochre }
}

/**
 * The cycle's state, in plain words.
 *
 * The state comes from the record — the app sets it as the month moves
 * (schedule sent → instruction sent → return received → closed) — never from
 * a label written into the screen. A cycle that has only just been sent is
 * "Schedule sent", not "Reconciling": nothing has been reconciled yet.
 * (The same mapping lives in Schedule.tsx for the month timeline.)
 */
function cycleStateWords(t: Strings, state: string | undefined): string {
  switch (state) {
    case 'draft':
      return t.con_cycle_batch_built
    case 'sent':
      return t.con_cycle_sent_waiting
    case 'awaiting_return':
      return t.con_cycle_awaiting
    case 'reconciling':
      return t.con_cycle_returned
    case 'closed':
      return t.con_status_closed
    default:
      return state ? titleCase(state) : t.con_cycle_none
  }
}

/**
 * The line under a row's name.
 *
 * Whatever the file or the bank actually said, because the mismatch is the
 * evidence. A row we could not match shows the name as written *and* the
 * service number as written — that pair is the entire reason an officer has to
 * look at it rather than a rule resolving it.
 */
function evidenceFor(t: Strings, e: ReconciliationException): string {
  if (e.nameAsWritten || e.serviceNoAsWritten) {
    const parts = [e.serviceNoAsWritten && `SVC ${e.serviceNoAsWritten}`, t.con_recon_not_in_list]
    return parts.filter(Boolean).join(' · ')
  }
  return [e.cspId && `CSP ${e.cspId}`, e.ourServiceNo && `SVC ${e.ourServiceNo}`]
    .filter(Boolean)
    .join(' · ')
}

/** The second line: what happened, in money or in the rail's own words. */
function detailFor(t: Strings, e: ReconciliationException): string {
  if (e.railResponse) return e.railResponse
  if (e.kind === 'wrong_amount') {
    return fill(t.con_recon_against_plan, { received: naira(e.receivedMinor), expected: naira(e.expectedMinor) })
  }
  if (e.proposedAt) return fill(t.con_recon_proposed, { date: dayFirst(e.proposedAt) })
  return t.con_recon_needs_decision
}

/**
 * Reconciliation queue. The core screen of the console: matching one lump-sum
 * credit against thousands of members, and deciding the rows that did not
 * match. The cycle stays blocked until every row here has an answer.
 */
export function ConsoleRecon() {
  const t = useT()
  const { filter, activeSponsorId, set } = useConsole()
  const { can } = useAuth()

  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: cycleList } = useLive(useCycles(dash?.sponsor.id ?? ''))
  const [pickedCycleId, setPickedCycleId] = useState<string | null>(null)
  const [selectedExceptionId, setSelectedExceptionId] = useState<string | null>(null)
  const [page, setPage] = useState(0)
  const pageSize = 10

  useEffect(() => {
    setPickedCycleId(null)
    setSelectedExceptionId(null)
    setPage(0)
  }, [activeSponsorId])

  useEffect(() => {
    setPage(0)
  }, [filter, pickedCycleId])

  const effectiveCycleId = pickedCycleId ?? dash?.cycle?.id ?? ''
  const pickedCycle = cycleList?.cycles.find((c) => c.cycleId === effectiveCycleId)
  const { data: recon, failed } = useLive(useReconciliation(dash?.sponsor.id ?? '', effectiveCycleId))
  const close = useCloseCycle()
  const [confirmingClose, setConfirmingClose] = useState(false)
  // The deduction batches, for the close gate: the month can only be finished
  // once its batch is reconciled. Disabled until the dashboard answers.
  const { data: batchList } = useLive(usePayrollBatches(dash?.sponsor.id ?? ''))
  if (!dash || !recon) {
    return (
      <>
        <PageTitle>{t.con_recon_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_reconciliation} /> : <PageSub><LoadingLine /></PageSub>}
      </>
    )
  }

  /* Everything below is derived from one response. The bar, the legend, the
     chips and the rows were four hand-kept lists that had already drifted
     apart; now a kind that appears in the data appears in all four or in none.
     The kinds and the counts come from the open rows on screen — the queue
     lists what still needs a decision, so a resolved row is not in any of
     them. The by-kind chart below is the exception: it reads
     `summary.byKind`, which counts every exception raised in the cycle,
     resolved or not, and shows what went wrong. */
  const kinds = Object.entries(
    recon.exceptions.reduce<Record<string, number>>((acc, e) => {
      acc[e.kind] = (acc[e.kind] ?? 0) + 1
      return acc
    }, {}),
  ).filter(([, n]) => n > 0)
  const settledLabel = t.con_recon_matched

  const matchBar = [
    { key: 'matched', flex: recon.matched, bg: C.g },
    ...kinds.map(([key, n]) => ({ key, flex: n, bg: kindOf(t, key).bg })),
  ]

  const legend = [
    { label: settledLabel, n: recon.matched.toLocaleString('en-NG'), bg: C.g },
    ...kinds.map(([key, n]) => ({ label: kindOf(t, key).label, n: String(n), bg: kindOf(t, key).bg })),
  ]

  // Index 0 is "All"; the rest line up with `kinds`, so the chip an officer
  // presses and the rows they get are the same list read twice.
  const filters: [string, string][] = [
    [t.mw_all, String(recon.exceptions.length)],
    ...kinds.map(([key, n]): [string, string] => [kindOf(t, key).label, String(n)]),
  ]

  const rows =
    filter === 0
      ? recon.exceptions
      : recon.exceptions.filter((e) => e.kind === kinds[filter - 1]?.[0])

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const pagedRows = rows.slice(safePage * pageSize, (safePage + 1) * pageSize)
  const selectedIdx = selectedExceptionId ? rows.findIndex((e) => e.id === selectedExceptionId) : -1
  const selectedException = selectedIdx >= 0 ? rows[selectedIdx] : null

  const total = recon.matched + recon.exceptions.length

  /* The picked cycle's month, for the title and the close note. The dashboard
     only knows the latest cycle's dates and counts, so anything dated — when
     the file arrived, how many were scheduled — is said only for the latest
     cycle, and a past cycle is introduced by its state instead. */
  const isLatestCycle = effectiveCycleId === dash.cycle?.id
  const cyclePeriod = pickedCycle?.period ?? dash.cycle?.period
  const cycleState = pickedCycle?.state ?? dash.cycle?.state

  // The month's real state, from the cycle record: the return has arrived
  // once the cycle is reconciling (or closed), or the latest cycle carries
  // a return date. Before that, nothing here has been reconciled, however
  // clean the rows look — a just-sent month reads "46 of 46 reconciled"
  // only because no exception has been raised against it yet.
  const returnArrived =
    cycleState === 'reconciling' ||
    cycleState === 'closed' ||
    (isLatestCycle && dash.cycle?.returnedAt != null)

  // The deduction batch for this month, from the batch history: the month
  // can only be finished once its batch is reconciled, not merely remitted.
  const monthBatch =
    batchList?.batches.find(
      (b) => b.batchType === 'deduction' && b.payrollMonth.slice(0, 7) === (cyclePeriod ?? '').slice(0, 7),
    ) ?? null
  const batchReconciled = monthBatch?.status === 'reconciled'

  /* Finishing the month is the moment money becomes membership for everybody
     on it, so the button is shown only when the month is actually ready: the
     return file has arrived, the batch is reconciled, and every exception is
     resolved. Before that it is not shown at all — not disabled, not present
     — because a disabled "Finish and close" on a just-sent month invites
     exactly the click it must not get. The server enforces the same three
     gates, so this is the screen agreeing with the backend, not the screen
     deciding on its own. */
  const mayClose = can('CYCLE_CLOSE')
  const canFinish = mayClose && returnArrived && batchReconciled && recon.summary.open === 0
  const closeCycle = () => {
    if (!canFinish || close.isPending) return
    setConfirmingClose(false)
    close.mutate({ sponsorId: dash?.sponsor.id ?? '', cycleId: effectiveCycleId })
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <PageTitle>
            {t.con_recon_title} · {periodLabel(cyclePeriod)}
          </PageTitle>
          <PageSub style={{ lineHeight: 1.5 }}>
            {isLatestCycle
              ? returnArrived
                ? fill(t.con_recon_sub_returned, {
                    date: dayFirst(dash.cycle?.returnedAt),
                    total: total.toLocaleString('en-NG'),
                    scheduled: (dash.cycle?.scheduledCount ?? 0).toLocaleString('en-NG'),
                  })
                : fill(t.con_recon_sub_waiting, {
                    state: cycleStateWords(t, cycleState),
                    total: total.toLocaleString('en-NG'),
                  })
              : fill(t.con_recon_sub_past, {
                  state: cycleStateWords(t, cycleState),
                  total: total.toLocaleString('en-NG'),
                })}
          </PageSub>
          {/*
            The rows here and the deduction batch's lines are two counts from two
            places, and an officer comparing them will find they differ: the rows
            are the scheduled members on the collection file, while the batch is
            built separately from the mandate register, so a member with no active
            mandate is on one count and not the other. Likewise the labels: the
            batch is submitted to IPPIS and the cycle reconciles what comes back,
            so a submitted batch beside a reconciling cycle is the flow working,
            not a disagreement — the batch's last state is reconciled, reached
            when this cycle closes.
          */}
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 680 }}>
            {t.con_recon_rows_note}
          </div>
        </div>
      </div>

      {cycleList && cycleList.cycles.length > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16 }}>
          <label htmlFor="recon-cycle" style={{ fontSize: 12.5, fontWeight: 600, color: C.mut }}>
            {t.con_recon_cycle_label}
          </label>
          <select
            id="recon-cycle"
            value={effectiveCycleId}
            onChange={(e) => setPickedCycleId(e.target.value || null)}
            style={inputStyle}
          >
            {cycleList.cycles.map((c) => (
              <option key={c.cycleId} value={c.cycleId}>
                {periodLabel(c.period)} · {cycleStateWords(t, c.state)}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* The match result, only once there is a return file to match against.
          Before the file arrives there is nothing reconciled here, however
          clean the rows look — so the bar and its counts are not shown at
          all, and the panel says what the month is waiting on instead. */}
      {returnArrived ? (
        <Panel pad={18} style={{ marginTop: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
            <Kicker size={9.5}>{t.con_recon_match_result}</Kicker>
            <div style={{ fontSize: 12.5, color: C.mut }}>
              {fill(t.con_recon_match_line, {
                matched: recon.matched.toLocaleString('en-NG'),
                total: total.toLocaleString('en-NG'),
                exceptions: String(recon.exceptions.length),
              })}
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
      ) : (
        <Panel pad={18} style={{ marginTop: 20 }}>
          <Kicker size={9.5}>{t.con_recon_match_result}</Kicker>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            {fill(t.con_recon_no_return, { state: cycleStateWords(t, cycleState) })}
          </div>
        </Panel>
      )}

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

      {failed && <NotLive what={t.sh_notlive_what_return_file} />}

      {/* Exceptions by kind, on the latest cycle — the chart owns its role
          gate, so a role without SPONSOR_READ sees nothing here and no query
          fires. It reads the same reconciliation the screen already fetched,
          so it shares that fetch rather than asking twice. */}
      <div style={{ marginTop: 14 }}>
        <ExceptionsByKindChart sponsorId={dash.sponsor.id} />
      </div>

      {pagedRows.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <Table>
            <TableHead
              template={EXCEPTION_TEMPLATE}
              columns={[
                { label: '' },
                { label: t.mw_person_header },
                { label: t.con_audit_hdr_kind },
                { label: t.mw_amount_header, align: 'right' },
                { label: '' },
              ]}
            />
            {pagedRows.map((e) => {
              const kind = kindOf(t, e.kind)
              const skin = tone(kind.tone)
              const active = selectedExceptionId === e.id
              return (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => setSelectedExceptionId(e.id)}
                  aria-expanded={active}
                  style={{
                    display: 'grid', gridTemplateColumns: EXCEPTION_TEMPLATE, alignItems: 'center',
                    width: '100%', padding: 0, border: 0, borderTop: '1px solid #EFEEE8',
                    background: active ? C.gTint : C.white,
                    textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  <span style={{ padding: '12px 0 12px 16px' }}>
                    <Icon name={kind.icon} size={19} color={skin.ic} />
                  </span>
                  <span style={{ padding: '12px 16px', minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>
                      {e.nameAsWritten ?? e.memberName ?? t.con_kind_unknown}
                    </span>
                    <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                      {evidenceFor(t, e)}
                    </Mono>
                  </span>
                  <span style={{ padding: '12px 16px', minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: skin.ic }}>{kind.label}</span>
                    <span style={{ display: 'block', fontSize: 12, color: C.mut, marginTop: 1 }}>{detailFor(t, e)}</span>
                  </span>
                  <Mono size={13} style={{ padding: '12px 16px 12px 0', textAlign: 'right' }}>
                    {naira(e.receivedMinor)}
                  </Mono>
                  <span style={{ padding: '12px 16px 12px 0' }}>
                    <Icon name="ph ph-caret-right" size={15} color={C.ghost2} />
                  </span>
                </button>
              )
            })}
          </Table>
        </div>
      )}

      {rows.length > 0 && (
        <Pagination
          page={safePage}
          pageSize={pageSize}
          total={rows.length}
          noun="exceptions"
          onPageChange={setPage}
        />
      )}

      <Sheet
        open={selectedException !== null}
        onClose={() => setSelectedExceptionId(null)}
        kicker={selectedException ? kindOf(t, selectedException.kind).label.toUpperCase() : t.con_recon_kicker_exception}
        title={selectedException ? `${naira(selectedException.receivedMinor)} — ${selectedException.nameAsWritten ?? selectedException.memberName ?? kindOf(t, selectedException.kind).label}` : t.con_recon_exception}
        subtitle={selectedException ? `${selectedException.id}${selectedException.cspId ? ` · ${selectedException.cspId}` : ''}` : undefined}
        positionLabel={selectedIdx >= 0 ? fill(t.con_recon_position, { n: String(selectedIdx + 1), total: String(rows.length) }) : undefined}
        onPrev={selectedIdx > 0 ? () => setSelectedExceptionId(rows[selectedIdx - 1].id) : undefined}
        onNext={selectedIdx >= 0 && selectedIdx < rows.length - 1 ? () => setSelectedExceptionId(rows[selectedIdx + 1].id) : undefined}
      >
        {selectedException && (
          <ExceptionDetailBody
            key={selectedException.id}
            sponsorId={dash.sponsor.id}
            cyclePeriod={cyclePeriod}
            exception={selectedException}
            onClose={() => setSelectedExceptionId(null)}
            onDone={() => {
              if (selectedIdx >= 0 && selectedIdx < rows.length - 1) {
                setSelectedExceptionId(rows[selectedIdx + 1].id)
              } else {
                setSelectedExceptionId(null)
              }
            }}
          />
        )}
      </Sheet>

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
                kindOf(t, e.kind).label,
                e.nameAsWritten ?? '',
                e.serviceNoAsWritten ?? '',
                e.memberName ?? '',
                (e.receivedMinor / 100).toFixed(2),
                detailFor(t, e),
              ]),
            )
          }
        >
          <Icon name="ph ph-download-simple" size={16} />
          {t.con_recon_export}
        </button>
        {/* Shown only when the month is actually ready to finish — return
            file arrived, batch reconciled, every exception resolved. Before
            that it is not shown at all, not disabled: a disabled finish
            button on a just-sent month invites the click it must not get.
            The pop-up panel's "Close" below is a different action with a
            different name on purpose: it only closes the panel. */}
        {canFinish && !close.isSuccess && (
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 46, padding: '0 20px', fontSize: 14.5, gap: 7 }}
            disabled={close.isPending}
            onClick={() => setConfirmingClose(true)}
          >
            <Icon name="ph ph-check-circle" size={16} />
            {close.isPending && <Spinner size={15} color={C.surface} />}{close.isPending ? t.con_recon_closing : t.con_recon_finish}
          </button>
        )}
      </div>

      {/* The confirmation says what closing does, because it cannot be
          undone: every member on the month is told their contribution
          cleared. */}
      {confirmingClose && canFinish && (
        <div
          role="alertdialog"
          aria-label={fill(t.con_recon_finish_q, { month: monthName(cyclePeriod) })}
          style={{
            marginTop: 12, padding: '14px 15px', borderRadius: 11,
            border: `1.5px solid ${C.gBorder}`, background: C.gTint,
          }}
        >
          <div style={{ fontSize: 14.5, fontWeight: 700 }}>
            {fill(t.con_recon_finish_q, { month: monthName(cyclePeriod) })}
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            {fill(t.con_recon_finish_body, {
              total: total.toLocaleString('en-NG'),
              month: monthName(cyclePeriod),
            })}
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ height: 44, padding: '0 18px', gap: 7 }}
              disabled={close.isPending}
              onClick={closeCycle}
            >
              <Icon name="ph ph-check-circle" size={16} />
              {close.isPending && <Spinner size={15} color={C.surface} />}{close.isPending ? t.con_recon_closing : fill(t.con_recon_finish_month, { month: monthName(cyclePeriod) })}
            </button>
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 44, padding: '0 18px' }}
              onClick={() => setConfirmingClose(false)}
            >
              {t.con_recon_keep_open}
            </button>
          </div>
        </div>
      )}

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
            {fill(t.con_recon_closed_msg, { total: total.toLocaleString('en-NG') })}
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
            {friendly(close.error, t.con_recon_close_fail)}
          </span>
        </div>
      )}

      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.faint, marginTop: 10, maxWidth: 620 }}>
        {!mayClose
          ? t.con_recon_foot_approver
          : cycleState === 'closed'
            ? fill(t.con_recon_foot_closed, { month: monthName(cyclePeriod) })
            : !returnArrived
              ? fill(t.con_recon_foot_no_return, { state: cycleStateWords(t, cycleState) })
              : !batchReconciled
                ? t.con_recon_foot_batch
                : recon.summary.open > 0
                  ? fill(t.con_recon_foot_blocked, { n: String(recon.summary.open) })
                  : fill(t.con_recon_finish_body, {
                      total: total.toLocaleString('en-NG'),
                      month: monthName(cyclePeriod),
                    })}
      </div>
    </>
  )
}

/**
 * Shared exception detail body used both inside the Reconciliation slide-over Sheet
 * and on the permalink route `/console/reconciliation/exceptions/:id`.
 *
 * `onClose` is what the Close buttons do: close this exception and go nowhere
 * else. `onDone` is what happens after a decision is sent — in the queue that
 * is the next exception, on the permalink that is back to the queue. They were
 * one callback, so Close advanced to the next exception like a decision had
 * been made, and only the X actually closed the drawer.
 */
function ExceptionDetailBody({
  sponsorId,
  cyclePeriod,
  exception,
  onClose,
  onDone,
}: {
  sponsorId: string
  cyclePeriod?: string
  exception: ReconciliationException
  onClose: () => void
  onDone: () => void
}) {
  const t = useT()
  const { profile } = useConsole()
  const { can, session } = useAuth()
  const mayResolve = can('EXCEPTION_RESOLVE')
  const mayPropose = can('EXCEPTION_PROPOSE')
  const mayAct = mayPropose || mayResolve

  const [note, setNote] = useState('')
  /* Nothing is chosen until the officer chooses it: the drawer used to
     pre-select the proposed action, and the first option was painted green
     whether it was chosen or not, so it read as pre-selected. */
  const [chosen, setChosen] = useState<ExceptionAction | null>(null)
  const propose = useProposeResolution()
  const resolve = useResolveException()

  const pending = propose.isPending || resolve.isPending
  const failure = propose.error ?? resolve.error
  const done = propose.isSuccess || resolve.isSuccess

  const proposedByMe =
    mayResolve &&
    exception.proposedBy != null &&
    session?.userId != null &&
    exception.proposedBy === session.userId

  /**
   * Who does what in this drawer, by function rather than by the raw
   * permission bits. A preparer proposes; an approver resolves — and only
   * if a proposal exists. The approver's token also carries the propose
   * permission, but proposing is the preparer's half: an approver who
   * proposed a fix could not resolve it afterwards, and the drawer used to
   * offer him the four proposal options as working buttons even though his
   * choice was thrown away — resolve commits the proposal on the record,
   * not the option he just clicked — and then the server refused the
   * resolve with no proposal to commit. So a resolver never sees the
   * proposal options here: with a proposal he sees the resolve UI, without
   * one he sees that he is waiting on a preparer. Nothing is offered that
   * the server would refuse.
   */
  const isResolver = mayResolve
  const isProposer = mayPropose && !mayResolve
  const hasProposal = exception.proposedAction != null && exception.resolvedAction == null
  const isResolved = exception.resolvedAction != null

  const submit = () => {
    if (pending || !note.trim()) return
    if (isProposer) {
      // No silent default: the officer must pick an option first — the
      // button stays disabled with its reason on screen until they do.
      if (!chosen) return
      propose.mutate({ exceptionId: exception.id, action: chosen, note })
      return
    }
    if (isResolver) {
      if (!hasProposal || proposedByMe) return
      /* Resolving commits the proposal on the record. A "match" resolves to
         the member the row is about: the member it is linked to, or the
         closest match the read model carries for an unmatched row. Without
         it the server refuses — matching needs the member to match to. Any
         other action leaves the link alone. */
      const matchTo =
        exception.proposedAction === 'match' ? exception.memberId ?? undefined : undefined
      resolve.mutate({ exceptionId: exception.id, note, matchTo }, { onSuccess: onDone })
    }
  }

  /* Why the action button is disabled, in words on the screen — not a
     tooltip. A disabled button with no reason is a silent refusal. */
  const noteShort = note.trim().length < 4
  const submitDisabled =
    pending || noteShort || (isProposer && chosen == null) || (isResolver && proposedByMe)
  const submitDisabledReason = pending
    ? t.benes_saving
    : isProposer && chosen == null
      ? t.con_recon_choose_first
      : proposedByMe
        ? t.con_recon_proposed_by_me
        : noteShort
          ? t.con_recon_say_why
          : undefined

  const filePanel = [
    { k: t.con_recon_name_written, v: exception.nameAsWritten ?? '—', alert: true },
    { k: t.con_recon_service_no, v: exception.serviceNoAsWritten ?? '—', alert: true },
    { k: t.con_recon_amount_deducted, v: naira(exception.receivedMinor), alert: false },
    { k: t.con_adm_deduction_code, v: profile.code, alert: false },
  ]

  const memberPanel = [
    { k: t.con_recon_name_record, v: exception.memberName ?? '—', match: true },
    { k: t.con_recon_service_no, v: exception.ourServiceNo ?? '—', match: false },
    { k: t.con_recon_plan_amount, v: naira(exception.expectedMinor), match: true },
    { k: 'CSP-ID', v: exception.cspId ?? '—', match: null },
  ]

  const actions = [
    { title: fill(t.con_recon_act_match, { name: exception.memberName ?? t.con_recon_this_member }), sub: fill(t.con_recon_act_match_sub, { month: monthName(cyclePeriod) }), icon: 'ph-fill ph-link', t: 'green' as const, action: 'match' as const },
    { title: t.con_recon_act_create, sub: t.con_recon_act_create_sub, icon: 'ph ph-user-plus', t: 'neutral' as const, action: 'remove' as const },
    { title: t.con_recon_act_return, sub: fill(t.con_recon_act_return_sub, { amount: naira(exception.receivedMinor) }), icon: 'ph ph-arrow-u-up-left', t: 'ochre' as const, action: 'waive' as const },
    { title: fill(t.con_recon_act_hold, { dest: profile.destShort }), sub: t.con_recon_act_hold_sub, icon: 'ph ph-chat-circle-text', t: 'neutral' as const, action: 'chase' as const },
  ]

  return (
    <>
      <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut }}>
        {exception.railResponse ?? t.con_recon_row_disagree}
      </div>

      {exception.proposedAction && !exception.resolvedAction && (
        <div
          style={{
            marginTop: 12, padding: '10px 12px', borderRadius: 9,
            border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
            fontSize: 12.5, color: C.ochreInk,
          }}
        >
          <strong>{t.con_recon_proposal_ready}</strong> {exception.proposedAction.toUpperCase()} — {exception.proposedNote ?? t.con_recon_awaiting_approver}
        </div>
      )}

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))',
          gap: 12, marginTop: 14, alignItems: 'start',
        }}
      >
        <Panel pad={15} style={{ border: `1.5px solid ${C.clayBorder}` }}>
          <Kicker size={9.5} color={C.clay}>{t.con_recon_from_file}</Kicker>
          {filePanel.map((r) => (
            <div
              key={r.k}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderBottom: `1px solid ${C.line7}` }}
            >
              <span style={{ fontSize: 12, color: C.mut }}>{r.k}</span>
              <Mono size={12.5} weight={500} color={r.alert ? C.clay : C.ink} style={{ textAlign: 'right' }}>{r.v}</Mono>
            </div>
          ))}
        </Panel>

        <Panel pad={15} style={{ border: `1px solid ${C.gBorder}` }}>
          <Kicker size={9.5} color={C.g}>{t.con_recon_closest_match}</Kicker>
          {memberPanel.map((r) => (
            <div
              key={r.k}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderBottom: `1px solid ${C.line7}` }}
            >
              <span style={{ fontSize: 12, color: C.mut }}>{r.k}</span>
              <Mono
                size={12.5}
                weight={500}
                color={r.match === null ? C.ink : r.match ? C.g : C.clay}
                style={{ textAlign: 'right' }}
              >
                {r.v}
              </Mono>
            </div>
          ))}
          {exception.memberId && (
            <ExceptionMemberIdentity sponsorId={sponsorId} memberId={exception.memberId} />
          )}
        </Panel>
      </div>

      {isProposer && !isResolved && (
        <>
          <Kicker size={9.5} style={{ marginTop: 20 }}>{t.con_recon_what_do}</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {actions.map((a) => {
              const skin = tone(a.t)
              const selected = chosen === a.action
              const recommended = a.action === recommendedActionFor(exception.kind)
              return (
                <button
                  key={a.title}
                  type="button"
                  className="pick"
                  aria-pressed={selected}
                  onClick={() => setChosen(a.action)}
                  style={{
                    alignItems: 'flex-start', gap: 12, padding: '12px 13px',
                    /* Chosen is green; unchosen is neutral — including the
                       recommended option, which carries a tag instead of a
                       green wash, so it can never be read as already
                       chosen. */
                    border: `1.5px solid ${selected ? C.g : skin.bc}`,
                    borderRadius: 11,
                    background: selected ? C.gTint : C.white,
                  }}
                >
                  <Icon name={a.icon} size={18} color={skin.ic} style={{ marginTop: 1 }} />
                  <span style={{ flex: 1 }}>
                    <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: skin.fg }}>
                      {a.title}
                      {recommended && !selected && (
                        <span
                          style={{
                            display: 'inline-block', verticalAlign: '1px', marginLeft: 8,
                            padding: '1px 7px', borderRadius: 999, border: `1px solid ${C.line3}`,
                            fontSize: 10.5, fontWeight: 600, color: C.mut, letterSpacing: '.02em',
                          }}
                        >
                          {t.con_recon_recommended}
                        </span>
                      )}
                    </span>
                    <span style={{ display: 'block', fontSize: 12, lineHeight: 1.45, color: C.mut, marginTop: 2 }}>{a.sub}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </>
      )}

      {/* A resolver sees the proposal he is being asked to commit — not the
          four options, which are not his to choose. */}
      {isResolver && hasProposal && (
        <Panel pad={15} style={{ marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{t.con_recon_proposed_fix}</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            {actions.find((a) => a.action === exception.proposedAction)?.title ?? exception.proposedAction}
            {exception.proposedNote ? ` — “${exception.proposedNote}”` : ''}
          </div>
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
            {fill(t.con_recon_resolve_note, {
              match: exception.proposedAction === 'match' ? t.con_recon_resolve_match : '',
            })}
          </div>
        </Panel>
      )}

      {/* No proposal, nothing to resolve: the drawer says so and offers
          nothing the server would refuse, instead of four working-looking
          buttons that end in a refusal. */}
      {isResolver && !hasProposal && !isResolved && (
        <Panel pad={15} style={{ marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{t.con_recon_waiting_preparer}</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            {t.con_recon_waiting_body}
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 11, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 42, padding: '0 16px', color: C.mut }}
              onClick={onClose}
            >
              {t.con_close}
            </button>
          </div>
        </Panel>
      )}

      {/* A resolved row, opened from its link: the decision is already made,
          so no action is offered — proposing or resolving again would only
          end in the server refusing it. */}
      {isResolved && mayAct && (
        <Panel pad={15} style={{ marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{t.con_recon_resolved_title}</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            {actions.find((a) => a.action === exception.resolvedAction)?.title ?? exception.resolvedAction}
            {exception.resolvedNote ? ` — “${exception.resolvedNote}”` : ''}
            {exception.resolvedAt ? ` · ${dayFirst(exception.resolvedAt)}` : ''}
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 11, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 42, padding: '0 16px', color: C.mut }}
              onClick={onClose}
            >
              {t.con_close}
            </button>
          </div>
        </Panel>
      )}

      {!mayAct && (
        <Panel pad={15} style={{ marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{t.con_recon_what_next}</div>
          {exception.proposedAction ? (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
              {fill(t.con_recon_proposed_line, {
                when: exception.proposedAt ? ` ${dayFirst(exception.proposedAt)}` : '',
                title: actions.find((a) => a.action === exception.proposedAction)?.title ?? exception.proposedAction,
              })}
              {exception.proposedNote ? ` — "${exception.proposedNote}"` : ''}
            </div>
          ) : (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
              {t.con_recon_no_proposal}
            </div>
          )}
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
            {t.con_recon_readonly_note}
          </div>
          <div style={{ display: 'flex', gap: 9, marginTop: 11, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 42, padding: '0 16px', color: C.mut }}
              onClick={onClose}
            >
              {t.con_close}
            </button>
          </div>
        </Panel>
      )}

      {((isProposer && !isResolved) || (isResolver && hasProposal)) && (
        <Panel pad={15} style={{ marginTop: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 600 }}>
            {t.con_recon_why} <span style={{ fontWeight: 400, color: C.faint }}>{t.con_recon_why_note}</span>
          </div>
          <textarea
            rows={2}
            aria-label={t.con_recon_why}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t.con_recon_why_ph}
            style={{ ...inputStyle, marginTop: 8, lineHeight: 1.5, color: C.ink, resize: 'vertical' }}
          />
          <div style={{ display: 'flex', gap: 9, marginTop: 11, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ height: 42, padding: '0 16px', color: C.mut }}
              onClick={onClose}
            >
              {t.con_close}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              style={{ height: 42, padding: '0 18px' }}
              disabled={submitDisabled}
              title={submitDisabledReason}
              onClick={submit}
            >
              {pending ? t.benes_saving : isResolver ? t.con_recon_resolve_next : t.con_recon_send_approval}
            </button>
          </div>
          {submitDisabled && submitDisabledReason && submitDisabledReason !== t.benes_saving && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 9 }}>
              {submitDisabledReason}
            </div>
          )}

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
                {isResolver
                  ? t.con_recon_resolved_msg
                  : t.con_recon_sent_msg}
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
              <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>
                {friendly(failure, t.con_recon_save_fail)}
              </span>
            </div>
          )}
          {isProposer && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
              {t.con_recon_proposer_note}
            </div>
          )}
        </Panel>
      )}
    </>
  )
}

/**
 * Permalink route for a single exception (`/console/reconciliation/exceptions/:id`).
 *
 * Reads the one exception, across every cycle of the MDA: the reference in
 * the address bar is the member's CSP id, and the exception may sit in an
 * earlier cycle than the latest one. A reference that matches nothing says so,
 * rather than a blank heading — the page used to read the latest cycle's
 * reconciliation and fall back to its first unresolved row, which showed the
 * wrong exception when it showed anything at all.
 */
export function ConsoleException() {
  const t = useT()
  const { activeSponsorId, go } = useConsole()
  const { pathname } = useLocation()
  const record = decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '')
  const detailQuery = useExceptionDetail(activeSponsorId, record)
  const { data: detail, failed } = useLive(detailQuery)
  const notFound = detailQuery.error instanceof ApiError && detailQuery.error.status === 404

  if (!detail) {
    return (
      <>
        <button type="button" className="btn-back" onClick={() => go('recon')} style={{ padding: '2px 0 10px' }}>
          <Icon name="ph ph-arrow-left" size={16} />
          {t.con_recon_queue_back}
        </button>
        {notFound ? (
          <>
            <PageTitle>{t.con_recon_not_found}</PageTitle>
            <PageSub>
              {fill(t.con_recon_not_found_body, { ref: record })}
            </PageSub>
          </>
        ) : (
          <>
            <PageTitle>{t.con_nav_recon}</PageTitle>
            {failed ? <NotLive what={t.sh_notlive_what_exception} /> : <PageSub><LoadingLine /></PageSub>}
          </>
        )}
      </>
    )
  }

  const exception = detail.exception

  return (
    <>
      <button type="button" className="btn-back" onClick={() => go('recon')} style={{ padding: '2px 0 10px' }}>
        <Icon name="ph ph-arrow-left" size={16} />
        {t.con_recon_queue_back}
      </button>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Mono
          size={10}
          color={C.clay}
          style={{ letterSpacing: '.1em', border: `1px solid ${C.clayBorder}`, borderRadius: 5, padding: '3px 8px' }}
        >
          {kindOf(t, exception.kind).label.toUpperCase()}
        </Mono>
        <Mono size={11.5} color={C.faint}>
          {exception.id} · {periodLabel(detail.period)}
        </Mono>
      </div>

      <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: '-.02em', marginTop: 8, textWrap: 'balance' }}>
        {`${naira(exception.receivedMinor)} — ${kindOf(t, exception.kind).label}`}
      </div>

      <div style={{ marginTop: 12 }}>
        <ExceptionDetailBody
          key={exception.id}
          sponsorId={activeSponsorId}
          cyclePeriod={detail.period}
          exception={exception}
          onClose={() => go('recon')}
          onDone={() => go('recon')}
        />
      </div>
    </>
  )
}
