import { friendly } from '../../../api/problems'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { BatchStatusChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { FORMAT_NOTES } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import {
  useAuthoriseBatch, useBuildBatch, useCycles, useExchanges, useMandateRegister,
  usePayrollBatch, usePayrollBatches, useReceiveExchangeReturn, useReconcileBatch,
  useRollFile, useScheduleBatch, useScheduleLoads, useSchemeDashboard,
  useSponsorDashboard, useSubmitBatch, useUploadSchedule,
} from '../../../api/queries'
import { dayFirst, monthName, naira, NotLive, periodLabel, titleCase, useLive } from '../../../api/live'
import { downloadCsv, parseSchedule, type ParseResult } from '../../../api/csv'
import type {
  BatchDetail, BatchLineView, BatchView, DataExchange, IngestResult,
  MandateRegister, MandateRegisterLine, ScheduleBatch, ScheduleLoad, SchemeDashboard,
  SponsorDashboard,
} from '../../../api/types'
import { useApi } from '../../../api/provider'

/**
 * The cycle's state, in plain words.
 *
 * The state comes from the record — the app sets it as the month moves
 * (schedule sent → instruction sent → return received → closed) — never from
 * a label written into the screen. (The same mapping lives in Recon.tsx for
 * the reconciliation screen.)
 */
function cycleStateWords(state: string | undefined): string {
  switch (state) {
    case 'draft':
      return 'Batch built — schedule not sent yet'
    case 'sent':
      return 'Schedule sent — waiting for the payroll batch'
    case 'awaiting_return':
      return 'Waiting for the return file'
    case 'reconciling':
      return 'Return file received — ready to reconcile'
    case 'closed':
      return 'Closed'
    default:
      return state ? titleCase(state) : 'No cycle yet'
  }
}

/**
 * The upload result, in the one meaning of "matched" the console uses: the
 * full amount arrived. `posted` counts every line that received money —
 * matched in full plus partial — so the matched-in-full count is posted less
 * partial, and the banner says so rather than counting the partial line as
 * a match as well. (The same wording lives in Money.tsx for the Remittances
 * page.)
 */
export function ingestResultBanner(result: IngestResult): string {
  const matchedInFull = Math.max(0, result.posted - result.partial)
  const lines = result.posted === 1 ? '1 line received money' : `${result.posted} lines received money`
  return `Return file received — ${lines}: ${matchedInFull} matched in full, ${result.partial} partial, ${result.rejected} rejected, ${result.exceptions} exception(s).`
}

/**
 * The monthly deduction schedule — the thing this whole product exists to send.
 *
 * It leaves as a file and arrives on someone's desk. There is no live endpoint
 * anywhere in this rail, and that single fact shapes every timeline in the app.
 */
export function ConsoleSchedule() {
  const { profile, format, activeSponsorId, set } = useConsole()
  const { can, session } = useAuth()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: scheme, failed: schemeFailed } = useLive(useSchemeDashboard())
  const isOps = session?.role === 'csp_admin'

  // One ministry picker, in the shell (change 20): this screen reads the
  // working MDA from the sidebar and keeps no dropdown of its own. The
  // register and the batch below are for that MDA — change it in the
  // sidebar, and this screen follows. The name comes from the dashboard
  // when it has loaded, else from the scheme overview.
  const oversightSponsorId = activeSponsorId
  const mda = dash?.sponsor.name
    ?? scheme?.sponsors.find((s) => s.sponsor.id === activeSponsorId)?.sponsor.name
    ?? ''
  const { data: batchList, failed: batchesFailed } = useLive(usePayrollBatches(oversightSponsorId))
  const file = useRef<HTMLInputElement>(null)
  const [parsed, setParsed] = useState<ParseResult | null>(null)
  const [filename, setFilename] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [batchId, setBatchId] = useState<string | null>(null)
  // What the last schedule send did, in plain words, and which month it was
  // for — the next step hangs off this, not off the progress bar.
  const [sendResult, setSendResult] = useState<string | null>(null)
  const [sentPeriod, setSentPeriod] = useState<string | null>(null)

  const upload = useUploadSchedule(oversightSponsorId)
  const batch = useScheduleBatch(oversightSponsorId, batchId)

  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [pickedBatchId, setPickedBatchId] = useState<string | null>(null)
  const [batchProblem, setBatchProblem] = useState<string | null>(null)

  useEffect(() => {
    setPickedBatchId(null)
    setBatchProblem(null)
    setParsed(null)
    setFilename('')
    setBatchId(null)
    setSendResult(null)
    setSentPeriod(null)
  }, [activeSponsorId])

  const selectedBatchId = pickedBatchId ?? batchList?.batches[0]?.batchId ?? null
  const { data: batchDetail } = useLive(usePayrollBatch(oversightSponsorId, selectedBatchId))
  const { data: register } = useLive(useMandateRegister(oversightSponsorId, mda))
  const build = useBuildBatch(oversightSponsorId)
  const authorise = useAuthoriseBatch(oversightSponsorId)
  const submit = useSubmitBatch(oversightSponsorId)
  const exchangeReturn = useReceiveExchangeReturn(oversightSponsorId)
  const reconcile = useReconcileBatch(oversightSponsorId)

  if (session == null) {
    return (
      <>
        <PageTitle>Monthly deduction schedule</PageTitle>
        <PageSub>Loading…</PageSub>
      </>
    )
  }
  if (session.role === 'assessor') {
    return (
      <>
        <PageTitle>Monthly deduction schedule</PageTitle>
        <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
          Schedules belong to the sponsors and to operations — a schedule is built, authorised and sent by a sponsor's officers, and watched by operations. Your work is the benefit cases: deciding them.
        </PageSub>
      </>
    )
  }
  if (isOps) {
    if (!scheme) {
      return (
        <>
          <PageTitle>Monthly deduction schedule</PageTitle>
          {schemeFailed ? <NotLive what="This overview" /> : <PageSub>Loading…</PageSub>}
        </>
      )
    }
    return (
      <ScheduleOversight
        scheme={scheme}
        batches={batchList?.batches}
        batchesFailed={batchesFailed}
        selectedBatchId={selectedBatchId}
        onSelectBatch={setPickedBatchId}
        detail={batchDetail}
        register={register}
        sponsorId={oversightSponsorId}
      />
    )
  }
  if (!dash) {
    return (
      <>
        <PageTitle>Monthly deduction schedule</PageTitle>
        <PageSub>Loading…</PageSub>
      </>
    )
  }

  // A preparer prepares. Sending is theirs; approving the cycle is not.
  const maySend = can('SCHEDULE_UPLOAD')
  const mayBuild = can('BATCH_BUILD')

  // From a sent schedule to the batch panel: the month is already chosen,
  // so the officer lands on the panel with that month filled in.
  const buildForMonth = (period: string) => {
    setMonth(period.slice(0, 7))
    document.getElementById('payroll-batch-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // Picking a batch from a list opens it in the panel below — and takes the
  // officer there, so the pick is visible rather than silent.
  const openBatch = (batchId: string) => {
    setPickedBatchId(batchId)
    document.getElementById('payroll-batch-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // The batch for the month the schedule was just sent for, if one was
  // already built: the next step is opening it, not building another.
  const sentBatch = sentPeriod
    ? batchList?.batches.find((b) => b.payrollMonth.slice(0, 7) === sentPeriod) ?? null
    : null

  /* Parsed here rather than posted as a file, because the officer should see
     what we read before eight thousand salaries are changed by it — which
     columns were used, how many rows, and which lines we could not read. */
  const choose = async (chosen: File) => {
    setProblem(null)
    setParsed(null)
    setBatchId(null)
    setSendResult(null)
    setSentPeriod(null)
    setFilename(chosen.name)
    try {
      setParsed(parseSchedule(await chosen.text()))
    } catch (e) {
      setProblem(friendly(e, 'That file could not be read.'))
    }
  }

  const send = () => {
    if (!parsed || !maySend || upload.isPending) return
    // The period is the month the deduction is for: the next one, since a
    // schedule goes out before the payroll cut-off.
    const next = new Date()
    next.setUTCDate(1)
    next.setUTCMonth(next.getUTCMonth() + 1)
    upload.mutate(
      {
        period: next.toISOString().slice(0, 10),
        filename: filename || 'schedule.csv',
        rows: parsed.rows,
      },
      {
        onSuccess: (result) => {
          setBatchId(result.batchId)
          const period = next.toISOString().slice(0, 7)
          setSentPeriod(period)
          const totalMinor = parsed.rows.reduce((sum, r) => sum + r.amountMinor, 0)
          setSendResult(
            `${periodLabel(`${period}-01`)} schedule sent — ${result.rowCount.toLocaleString('en-NG')} members, ${naira(totalMinor)}.`,
          )
        },
      },
    )
  }

  return (
    <>
      <PageTitle>Monthly deduction schedule</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        One row per member: service number, NIN, name, amount and the deduction code. It goes out before the payroll cut-off, and the money follows weeks later as a single credit.
      </PageSub>

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(290px,1fr))',
          gap: 14, marginTop: 20, alignItems: 'start',
        }}
      >
        <Panel pad={18}>
          <Kicker size={9.5}>STEP 1 · WHAT GOES OUT</Kicker>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>Next schedule</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            {maySend
              ? 'Choose the schedule file for next month\'s payroll run. What it holds — members, totals, changes — is read from the file itself, before anything is sent.'
              : 'What goes out next month — members, totals, changes — is read from the schedule file itself, before anything is sent.'}
          </div>

          {/* The upload flow — format, file, send — is one permission. A role
              without SCHEDULE_UPLOAD gets the figures below and nothing that
              invites work it cannot finish: a file picker with a disabled Send
              is a dead end, not a gate. */}
          {maySend && (
            <>
          <Kicker size={9.5} style={{ marginTop: 18 }}>FILE FORMAT</Kicker>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {profile.formats.map((name, i) => {
              const on = format === i
              return (
                <button
                  key={name}
                  type="button"
                  className="chip"
                  onClick={() => set({ format: i })}
                  style={{
                    padding: '8px 13px', borderRadius: 999,
                    border: `1.5px solid ${on ? C.g : C.line3}`,
                    background: on ? C.gTint : C.white,
                    color: on ? C.gd : C.ink,
                    fontSize: 12.5, fontWeight: on ? 600 : 500,
                  }}
                >
                  {name}
                </button>
              )
            })}
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
            {FORMAT_NOTES[Math.min(format, FORMAT_NOTES.length - 1)]}
          </div>
            </>
          )}

          {/* What went out last time, from the batch history rather than from
              a file on this machine: members and total are the latest batch's
              line count and control total, and the change is against the batch
              before it. */}
          {batchList && <LatestBatch batches={batchList.batches} />}
        </Panel>

        <Panel pad={18}>
          <Kicker size={9.5}>STEP 2 · WHERE IT GOES</Kicker>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{profile.dest}</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            The schedule leaves our system as a file and arrives on someone’s desk. There is no live endpoint anywhere in this rail — that single fact shapes every timeline in the app.
          </div>

          <div
            style={{
              marginTop: 14, padding: '13px 14px', border: `1px solid ${C.gBorder}`,
              borderRadius: 11, background: C.gTint,
            }}
          >
            <Mono size={10} color={C.g} style={{ display: 'block', letterSpacing: '.1em' }}>DEDUCTION CODE</Mono>
            <Mono size={17} weight={500} style={{ display: 'block', marginTop: 3 }}>{profile.code}</Mono>
            <div style={{ fontSize: 12, lineHeight: 1.5, color: C.mut, marginTop: 5 }}>{profile.codeNote}</div>
          </div>

          {maySend && (
            <>
              <input
                ref={file}
                type="file"
                accept=".csv,text/csv"
                aria-label="Choose a schedule file"
                onChange={(e) => {
                  const chosen = e.target.files?.[0]
                  if (chosen) void choose(chosen)
                }}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                style={{ width: '100%', height: 46, fontSize: 14, gap: 8, marginTop: 16 }}
                onClick={() => file.current?.click()}
              >
                <Icon name="ph ph-upload-simple" size={16} />
                {filename || 'Choose the schedule file'}
              </button>
              {problem && <Problem message={problem} />}
              {parsed && <ParsedSummary parsed={parsed} />}
            </>
          )}

          {maySend && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ width: '100%', height: 46, gap: 8 }}
              disabled={!parsed || upload.isPending}
              onClick={send}
            >
              <Icon name="ph ph-paper-plane-tilt" size={17} />
              {upload.isPending ? 'Sending…' : `Send the schedule to ${profile.destShort}`}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ alignSelf: 'flex-start', height: 46, fontSize: 14, gap: 8 }}
              /* The check is the file as read, as a file: what was parsed —
                 service numbers, names, amounts — so the officer can look it
                 over in a spreadsheet before sending. Nothing to download
                 until a file has been chosen and read. */
              disabled={!parsed}
              title={parsed ? undefined : 'Choose a schedule file first — this downloads what was read, for checking before sending.'}
              onClick={() =>
                parsed &&
                downloadCsv(
                  `schedule-check-${filename || 'parsed.csv'}`,
                  ['service_no', 'name', 'amount (NGN)'],
                  parsed.rows.map((row) => [row.serviceNo, row.name, (row.amountMinor / 100).toFixed(2)]),
                )
              }
            >
              <Icon name="ph ph-download-simple" size={16} />
              Download to check first
            </button>
          </div>
          )}

          {/* The send's result, on this screen, with its next step: a sent
              schedule is step 1 of the month, and step 2 is the payroll
              batch. The button below goes there with the month already
              chosen — a sent schedule used to end in a progress bar and file
              downloads, with nowhere to go next. */}
          {sendResult && sentPeriod && (
            <div
              role="status"
              style={{ marginTop: 12, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>{sendResult}</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
                {sentBatch
                  ? `The ${periodLabel(`${sentPeriod}-01`)} batch is already built — ${sentBatch.status}.`
                  : `Next: build the ${periodLabel(`${sentPeriod}-01`)} payroll batch.`}
              </div>
              {sentBatch ? (
                <button
                  type="button"
                  className="btn btn-md btn-secondary"
                  style={{ height: 42, gap: 8, marginTop: 10 }}
                  onClick={() => openBatch(sentBatch.batchId)}
                >
                  Open the {periodLabel(`${sentPeriod}-01`)} batch
                </button>
              ) : mayBuild ? (
                <button
                  type="button"
                  className="btn btn-md btn-primary"
                  style={{ height: 42, gap: 8, marginTop: 10 }}
                  onClick={() => buildForMonth(sentPeriod)}
                >
                  Build the {periodLabel(`${sentPeriod}-01`)} payroll batch
                </button>
              ) : (
                <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
                  Building the batch is a preparer&apos;s job — an approver picks it up from there.
                </div>
              )}
            </div>
          )}

          {upload.isError && (
            <Problem
              message={
                friendly(upload.error, 'That schedule was refused.')
              }
            />
          )}
          {batch.data && <BatchProgress batch={batch.data} />}
          {batch.data?.state === 'complete' && batchId && (
            <RollFilePanel sponsorId={dash?.sponsor.id ?? ''} batchId={batchId} />
          )}
          {/* Two-person control lives on the payroll batch, not on this file:
              sending the schedule is one officer's job, and a batch is built
              by a maker and authorised by a different checker before it is
              submitted. An internal auditor asks about that control first. */}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 10 }}>
            Sending the schedule file is one officer's job — the two-person control is on the payroll batch below: a maker builds it, a different checker authorises it.
          </div>
        </Panel>
      </div>

      {/* The monthly payroll batch: build, authorise, submit, remittance, reconcile.
          The schedule above is a file that goes out; this is the batch that
          decides what payroll deducts, and it runs on maker–checker. */}
      <MonthTimeline
        key={dash.sponsor.id}
        sponsorId={dash.sponsor.id}
        latestCycle={dash.cycle}
        batches={batchList?.batches}
        selectedBatchId={selectedBatchId}
        onSelectBatch={openBatch}
        onBuildBatchForMonth={mayBuild ? buildForMonth : undefined}
      />
      <div id="payroll-batch-panel">
        <PayrollBatchPanel
          sponsorId={dash.sponsor.id}
          month={month}
          setMonth={setMonth}
          mda={mda}
          register={register}
          selectedBatchId={selectedBatchId}
          onSelectBatch={setPickedBatchId}
          detail={batchDetail}
          build={build}
          authorise={authorise}
          submit={submit}
          exchangeReturn={exchangeReturn}
          reconcile={reconcile}
          batchProblem={batchProblem}
          setBatchProblem={setBatchProblem}
        />
      </div>

      <div style={{ marginTop: 14 }}>
        <BatchStatusChart sponsorId={dash.sponsor.id} />
      </div>

    </>
  )
}

/**
 * One timeline per month — the single list the Schedule screen keeps.
 *
 * Schedule history, batch history and the exchange log were three lists of
 * the same month, with different counts and no bridge between them: a sent
 * schedule never appeared in the batch history, and the exchange log showed
 * two rows per batch once money came back. This merges them into one card
 * per month, newest first, with the seven steps of the month in order —
 * schedule sent → batch built → authorised → instruction sent → return
 * received → reconciled → cycle closed — each with what that step knows
 * (who, when, how much), and the next step named where the month stands.
 * The latest month is open; earlier months open on click. Picking a
 * schedule step shows its load progress and signed record; picking the
 * batch step opens the batch in the panel below.
 */
function MonthTimeline(props: {
  sponsorId: string
  latestCycle: SponsorDashboard['cycle']
  batches: BatchView[] | undefined
  selectedBatchId: string | null
  onSelectBatch: (batchId: string) => void
  onBuildBatchForMonth?: (period: string) => void
}) {
  const { sponsorId, latestCycle, batches, selectedBatchId, onSelectBatch, onBuildBatchForMonth } = props
  const { data: loads, failed: loadsFailed } = useLive(useScheduleLoads(sponsorId))
  const { data: cycleList } = useLive(useCycles(sponsorId))
  const { data: exchangeList } = useLive(useExchanges(sponsorId))
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null)
  const [pickedScheduleId, setPickedScheduleId] = useState<string | null>(null)
  const { data: pickedLoad } = useLive(useScheduleBatch(sponsorId, pickedScheduleId))
  if (!sponsorId) return null

  // The months this sponsor has any record of, newest first: a month
  // appears from its schedule, its batch, or its cycle — whichever came
  // first — so a sent schedule with no batch yet still has a card.
  const months = Array.from(
    new Set([
      ...(loads?.schedules.map((s) => s.period.slice(0, 7)) ?? []),
      ...(batches?.map((b) => b.payrollMonth.slice(0, 7)) ?? []),
      ...(cycleList?.cycles.map((c) => c.period.slice(0, 7)) ?? []),
    ]),
  )
    .sort()
    .reverse()
  const openMonth = expandedMonth ?? months[0] ?? null

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>MONTH TIMELINE · ONE LIST PER MONTH</Kicker>
      <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
        One month, one list: the schedule that went out, the batch that was built from it, the instruction that was
        sent, the return that came back, and whether the month is finished. The latest month is open; earlier months
        open on click.
      </div>
      {loads === undefined && !loadsFailed && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>Loading the months…</div>
      )}
      {loadsFailed && <NotLive what="This timeline" />}
      {loads !== undefined && months.length === 0 && (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          No months yet. Send a schedule from the top of this screen and the month appears here — and stays here for
          every officer who may read this sponsor.
        </div>
      )}
      {months.map((monthKey) => {
        const period = `${monthKey}-01`
        const load = loads?.schedules.find((s) => s.period.slice(0, 7) === monthKey)
        const batch = batches?.find((b) => b.payrollMonth.slice(0, 7) === monthKey && b.batchType === 'deduction')
        const cycle = cycleList?.cycles.find((c) => c.period.slice(0, 7) === monthKey)
        const inbound = exchangeList?.exchanges.find(
          (e) => e.direction === 'inbound' && e.period.slice(0, 7) === monthKey,
        )
        const isOpen = openMonth === monthKey
        const stateWords = cycleStateWords(cycle?.state)
        const steps = monthSteps({ monthKey, period, load, batch, cycle, inbound, latestCycle })
        const nextStep = steps.find((s) => s.state === 'current')
        return (
          <div key={monthKey} style={{ borderTop: `1px solid ${C.line7}`, marginTop: 12, paddingTop: 12 }}>
            <button
              type="button"
              onClick={() => setExpandedMonth(isOpen ? null : monthKey)}
              aria-expanded={isOpen}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left',
                width: '100%', padding: 0,
              }}
            >
              <div style={{ flex: 1, minWidth: 170 }}>
                <div style={{ fontSize: 14.5, fontWeight: 700 }}>
                  {periodLabel(period)} · {stateWords}
                </div>
                <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                  {batch
                    ? `${batch.lineCount.toLocaleString('en-NG')} members · ${naira(batch.totalAmountMinor)} · batch ${batch.status}`
                    : load
                      ? `${load.rowCount.toLocaleString('en-NG')} rows scheduled · no batch yet`
                      : 'Nothing sent yet for this month.'}
                  {nextStep ? ` · Next: ${nextStep.title.toLowerCase()}` : ''}
                </div>
              </div>
              <Icon name={isOpen ? 'ph ph-caret-up' : 'ph ph-caret-down'} size={16} color={C.mut} />
            </button>
            {isOpen && (
              <div style={{ marginTop: 10 }}>
                {steps.map((step, i) => (
                  <div
                    key={step.title}
                    style={{ display: 'flex', gap: 11, padding: '9px 0', borderTop: i === 0 ? 'none' : `1px solid ${C.line7}` }}
                  >
                    <span
                      style={{
                        flex: 'none', width: 20, height: 20, borderRadius: '50%', marginTop: 1,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, fontWeight: 700,
                        background: step.state === 'done' ? C.g : step.state === 'current' ? C.ochreBg : C.white,
                        color: step.state === 'done' ? C.white : step.state === 'current' ? C.ochreInk : C.faint,
                        border: `1.5px solid ${step.state === 'done' ? C.g : step.state === 'current' ? C.ochreBorder : C.line}`,
                      }}
                    >
                      {step.state === 'done' ? '✓' : i + 1}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: step.state === 'todo' ? 500 : 600, color: step.state === 'todo' ? C.mut : C.ink }}>
                        {step.title}
                      </div>
                      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 1 }}>{step.detail}</div>
                      {step.action && (
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          style={{ height: 38, gap: 7, marginTop: 8 }}
                          onClick={step.action.onClick}
                        >
                          {step.action.label}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {pickedScheduleId !== null && load?.batchId === pickedScheduleId && (
                  <>
                    {pickedLoad === undefined && (
                      <div style={{ fontSize: 13, color: C.mut, marginTop: 12 }}>Loading the schedule…</div>
                    )}
                    {pickedLoad && <BatchProgress batch={pickedLoad} />}
                    {pickedLoad?.state === 'complete' && (
                      <RollFilePanel sponsorId={sponsorId} batchId={pickedScheduleId} />
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )
      })}
    </Panel>
  )

  function monthSteps(args: {
    monthKey: string
    period: string
    load: ScheduleLoad | undefined
    batch: BatchView | undefined
    cycle: { state: string } | undefined
    inbound: DataExchange | undefined
    latestCycle: SponsorDashboard['cycle']
  }): { title: string; detail: string; state: 'done' | 'current' | 'todo'; action?: { label: string; onClick: () => void } }[] {
    const { monthKey, period, load, batch, cycle, inbound, latestCycle } = args
    const monthLabel = periodLabel(period)
    const batchStatus = batch?.status ?? null
    const authorised = batchStatus !== null && batchStatus !== 'draft'
    const submitted = batch?.submittedAt != null
    const returnReceived =
      cycle?.state === 'reconciling' || cycle?.state === 'closed' || inbound !== undefined
    const reconciled = batchStatus === 'reconciled'
    const closed = cycle?.state === 'closed'
    const returnedAt =
      latestCycle?.period.slice(0, 7) === monthKey ? latestCycle.returnedAt : null

    const steps: { title: string; detail: string; state: 'done' | 'current' | 'todo'; action?: { label: string; onClick: () => void } }[] = [
      {
        title: 'Schedule sent',
        detail: load
          ? `${load.filename ?? 'schedule.csv'} · sent by ${load.uploadedBy ?? 'an officer'} · ${dayFirst(load.createdAt)} · ${load.rowCount.toLocaleString('en-NG')} rows · ${load.loadedCount.toLocaleString('en-NG')} loaded`
          : 'No schedule sent yet — send it from the top of this screen.',
        state: load ? 'done' : 'todo',
        action: load
          ? {
              label: pickedScheduleId === load.batchId ? 'Hide the load' : 'Open the load and signed record',
              onClick: () => setPickedScheduleId(pickedScheduleId === load.batchId ? null : load.batchId),
            }
          : undefined,
      },
      {
        title: 'Payroll batch built',
        detail: batch
          ? `${batch.lineCount.toLocaleString('en-NG')} members · ${naira(batch.totalAmountMinor)} · built ${dayFirst(batch.createdAt)}${batch.batchId === selectedBatchId ? ' · open in the panel below' : ''}`
          : load
            ? 'Not built yet.'
            : 'Not built yet — the batch is built from the mandate register, once the schedule is sent.',
        state: batch ? 'done' : 'todo',
        action: batch
          ? { label: 'Open the batch in the panel below', onClick: () => onSelectBatch(batch.batchId) }
          : onBuildBatchForMonth
            ? { label: `Build the ${monthLabel} payroll batch`, onClick: () => onBuildBatchForMonth(monthKey) }
            : undefined,
      },
      {
        title: 'Batch authorised',
        detail: authorised
          ? 'Authorised — ready to send.'
          : batch
            ? 'Waiting for authorisation.'
            : 'Waiting for the batch to be built.',
        state: authorised ? 'done' : 'todo',
      },
      {
        title: 'Deduction instruction sent',
        detail: submitted
          ? `Sent ${dayFirst(batch?.submittedAt ?? null)} — waiting for the return file.`
          : 'Not sent yet.',
        state: submitted ? 'done' : 'todo',
      },
      {
        title: 'Return file received',
        detail: returnReceived
          ? [
              returnedAt ? `Received ${dayFirst(returnedAt)}` : null,
              inbound ? `${naira(inbound.totalMinor)} received · ${inbound.lineCount} lines` : null,
              'Ready to reconcile.',
            ]
              .filter(Boolean)
              .join(' · ')
          : 'Waiting for the return file.',
        state: returnReceived ? 'done' : 'todo',
      },
      {
        title: 'Batch reconciled',
        detail: reconciled
          ? 'Reconciled — every line accounted for.'
          : returnReceived
            ? 'Not reconciled yet.'
            : 'Waiting for the return file.',
        state: reconciled ? 'done' : 'todo',
      },
      {
        title: 'Cycle closed',
        detail: closed
          ? 'Closed — every member was told their contribution cleared.'
          : reconciled
            ? 'Ready to finish and close — see the Reconciliation screen.'
            : 'Not closed yet.',
        state: closed ? 'done' : 'todo',
      },
    ]
    // The first step not done is the month's next step.
    const firstTodo = steps.findIndex((s) => s.state === 'todo')
    if (firstTodo >= 0) steps[firstTodo].state = 'current'
    return steps
  }
}

/**
 * The Schedule screen for CSP operations: scheme-wide oversight, read-only.
 *
 * Operations watches the schedule, it does not run it. Building, authorising,
 * submitting and reconciling a batch, and sending a schedule file, are the
 * sponsor officers' job, and this screen offers none of them: no file picker
 * with nowhere to send, no row of buttons that cannot be pressed. What it
 * shows is what operations is for — every sponsor's cycle state, each batch's
 * state and control totals, and the exceptions — from the operations
 * dashboard, plus the same sponsor-scoped reads the sponsor flow uses, with
 * real sponsor ids from that dashboard. The one download that works for
 * operations, the instruction CSV, is kept: it is a read, and the endpoint
 * allows it.
 */
function ScheduleOversight(props: {
  scheme: SchemeDashboard
  batches: BatchView[] | undefined
  batchesFailed: boolean
  selectedBatchId: string | null
  onSelectBatch: (batchId: string) => void
  detail: BatchDetail | undefined
  register: MandateRegister | undefined
  sponsorId: string
}) {
  const { api } = useApi()
  const { scheme, batches, batchesFailed, selectedBatchId, onSelectBatch, detail, register, sponsorId } = props
  const [instructionProblem, setInstructionProblem] = useState<string | null>(null)
  // The MDA under inspection is the working MDA, picked in the sidebar
  // (change 20) — this view keeps no dropdown of its own, so the sidebar
  // picker and this screen can never disagree about which MDA is open.
  const inspected = scheme.sponsors.find((s) => s.sponsor.id === sponsorId) ?? null
  const batch = detail?.batch ?? null
  const steps = ['draft', 'authorised', 'submitted', 'remitted', 'reconciled'] as const
  const stepIndex = batch === null ? -1 : steps.indexOf(batch.status)
  const registerTotal = register?.mandates.reduce((sum, m) => sum + m.contributionMinor, 0) ?? 0

  const downloadInstruction = async () => {
    if (!batch || !api) return
    setInstructionProblem(null)
    try {
      const csv = await api.instructionCsv(sponsorId, batch.batchId)
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `deduction-instruction-${batch.payrollMonth.slice(0, 7)}.csv`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setInstructionProblem(friendly(e, 'That instruction file could not be downloaded.'))
    }
  }

  const stats = [
    { v: String(scheme.totals.sponsors), k: scheme.totals.sponsors === 1 ? 'Sponsor in the scheme' : 'Sponsors in the scheme', tag: 'SPONSORS' },
    { v: scheme.totals.members.toLocaleString('en-NG'), k: 'Members across the scheme', tag: 'MEMBERS' },
    { v: naira(scheme.totals.scheduledMinor), k: 'Scheduled this cycle', tag: 'SCHEDULED' },
    { v: String(scheme.totals.openExceptions), k: 'Exceptions open, all sponsors', tag: 'EXCEPTIONS' },
  ]

  return (
    <>
      <PageTitle>Monthly deduction schedule</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        Scheme oversight — every sponsor's schedule state, read-only. Building, authorising, submitting and reconciling a batch is the sponsor officers' job; operations watches it here.
      </PageSub>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(158px,1fr))', gap: 10, marginTop: 20 }}>
        {stats.map((s) => (
          <Panel key={s.tag} pad={16} style={{ padding: '15px 16px' }}>
            <Mono size={9.5} color={C.faint} style={{ letterSpacing: '.1em' }}>{s.tag}</Mono>
            <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: '-.03em', color: C.ink, marginTop: 8 }}>{s.v}</div>
            <div style={{ fontSize: 12.5, lineHeight: 1.35, color: C.mut, marginTop: 2 }}>{s.k}</div>
          </Panel>
        ))}
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>SPONSORS · CYCLE STATE</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {scheme.sponsors.map((d) => (
          <div
            key={d.sponsor.id}
            style={{
              display: 'flex', alignItems: 'center', gap: 13, padding: '14px 15px',
              border: `1px solid ${C.line}`, borderRadius: 11, background: C.white, flexWrap: 'wrap',
            }}
          >
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{d.sponsor.name}</div>
              <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                {d.sponsor.tag} · {d.roster.members.toLocaleString('en-NG')} members
                {d.cycle ? ` · ${monthName(d.cycle.period)} cycle, ${d.cycle.state}` : ' · no cycle yet'}
              </div>
            </div>
            <div style={{ flex: 'none', textAlign: 'right' }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{d.exceptions.open} open</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>
                {d.exceptions.total} exceptions · {naira(d.cycle?.scheduledMinor ?? 0)} scheduled
              </div>
            </div>
          </div>
        ))}
        {scheme.sponsors.length === 0 && (
          <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
            No sponsors in the scheme yet.
          </div>
        )}
      </div>

      <Panel pad={18} style={{ marginTop: 14 }}>
        <Kicker size={9.5}>MDA · UNDER INSPECTION</Kicker>
        <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{inspected?.sponsor.name ?? 'No MDA selected'}</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
          One MDA at a time — its batches, its mandate register, its instruction file. The MDA is the working MDA, picked in the sidebar; change it there to inspect another.
        </div>

        {inspected === null && (
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
            No sponsors in the scheme yet.
          </div>
        )}
        {inspected !== null && (
          <>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
              {inspected.cycle
                ? `${periodLabel(inspected.cycle.period)} cycle, ${cycleStateWords(inspected.cycle.state)} · ${inspected.cycle.scheduledCount.toLocaleString('en-NG')} scheduled · ${naira(inspected.cycle.scheduledMinor)}${inspected.cycle.sentAt ? ` · sent ${dayFirst(inspected.cycle.sentAt)}` : ''}${inspected.cycle.returnedAt ? ` · return file received ${dayFirst(inspected.cycle.returnedAt)}` : ''}`
                : 'No cycle has been sent yet for this MDA.'}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
              {inspected.exceptions.open} exception(s) open of {inspected.exceptions.total}
              {Object.entries(inspected.exceptions.byKind).map(([kind, count]) => ` · ${kind}: ${count}`).join('')}
            </div>

            <div style={{ marginTop: 14 }}>
              <BatchStatusChart sponsorId={sponsorId} />
            </div>

            {/* The month timeline is the one list here too, read-only for
                operations: it replaces the separate batch list and schedule
                history. Picking a batch step opens the batch detail below.
                Keyed by sponsor: a picked schedule belongs to one MDA, and
                the status endpoint loads by batch id alone — remounting on
                an MDA change drops the pick rather than opening the last
                MDA's load under the new one. */}
            {batchesFailed && <NotLive what="This sponsor's batches" />}
            <MonthTimeline
              key={sponsorId}
              sponsorId={sponsorId}
              latestCycle={inspected.cycle}
              batches={batches}
              selectedBatchId={selectedBatchId}
              onSelectBatch={onSelectBatch}
            />

            {selectedBatchId !== null && batch === null && (
              <div style={{ fontSize: 13, color: C.mut, marginTop: 16 }}>Loading the batch…</div>
            )}
            {batch !== null && (
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${C.line7}` }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>
                    {periodLabel(batch.payrollMonth)} · {batch.mda} · {naira(batch.totalAmountMinor)}
                    {batch.batchType === 'reversal' ? ' · Reversal' : ''}
                  </div>
                  <span
                    style={{
                      fontSize: 12, fontWeight: 600, color: C.gd, background: C.gTint,
                      border: `1px solid ${C.gBorder}`, borderRadius: 99, padding: '3px 10px',
                    }}
                  >
                    {batch.status}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
                  {steps.map((step, i) => (
                    <span
                      key={step}
                      style={{
                        fontSize: 11.5, fontWeight: i <= stepIndex ? 600 : 500,
                        color: i <= stepIndex ? C.gd : C.faint,
                        background: i <= stepIndex ? C.gTint : C.white,
                        border: `1px solid ${i <= stepIndex ? C.gBorder : C.line}`,
                        borderRadius: 99, padding: '3px 9px',
                      }}
                    >
                      {i + 1}. {step}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{batch.lineCount.toLocaleString('en-NG')}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>lines</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(batch.totalAmountMinor)}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>total instructed</div>
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 4, wordBreak: 'break-all' }}>
                      hash {batch.hashTotal}
                    </Mono>
                    <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2, wordBreak: 'break-all' }}>
                      batch {batch.batchId}
                    </Mono>
                  </div>
                </div>
                {detail && detail.lines.length > 0 && (
                  <div style={{ maxHeight: 300, overflowY: 'auto', marginTop: 12, border: `1px solid ${C.line7}`, borderRadius: 10 }}>
                    {detail.lines.map((line: BatchLineView) => (
                      <div
                        key={line.lineId}
                        style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${C.line7}`, fontSize: 13 }}
                      >
                        <Mono size={12} color={C.mut} style={{ flex: 'none', minWidth: 64 }}>{line.serviceNo}</Mono>
                        <span style={{ flex: 1, minWidth: 80 }}>{line.cspId}</span>
                        <span style={{ flex: 'none', minWidth: 74, textAlign: 'right' }}>{naira(line.expectedAmountMinor)}</span>
                        <span style={{ flex: 'none', minWidth: 74, textAlign: 'right', color: C.mut }}>
                          {line.actualAmountMinor === null ? '—' : naira(line.actualAmountMinor)}
                        </span>
                        <span style={{ flex: 'none', minWidth: 64, fontSize: 12, fontWeight: 600, color: line.status === 'rejected' ? C.clay : line.status === 'partial' ? C.ochre : C.mut }}>
                          {line.status}
                        </span>
                        {line.reason && (
                          <span style={{ flex: 'none', maxWidth: 220, fontSize: 12, color: C.faint }}>{line.reason}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
                  Expected is what the instruction asked for; received fills in only when the remittance says so. A partial line posts what arrived and flags the shortfall; a rejected line posts nothing.
                </div>
                <button
                  type="button"
                  className="btn btn-md btn-secondary"
                  style={{ height: 46, gap: 8, marginTop: 12 }}
                  onClick={() => void downloadInstruction()}
                >
                  <Icon name="ph ph-download-simple" size={16} />
                  Instruction CSV
                </button>
                <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
                  The instruction file is what was sent to IPPIS — the record of what payroll was asked to deduct. Operations may read it; changing it is the sponsor officers' job, through a new batch.
                </div>
                {instructionProblem && <Problem message={instructionProblem} />}
              </div>
            )}

            <Kicker size={9.5} style={{ marginTop: 20 }}>MANDATE REGISTER</Kicker>
            <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
              What a batch is built from — members who opted in. Operations reads it; the sponsor's officers build from it.
            </div>
            {register === undefined && (
              <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>Loading the register…</div>
            )}
            {register !== undefined && register.mandates.length === 0 && (
              <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
                No active mandates for this MDA yet — nobody has opted in, so there is nothing to deduct and no batch to build.
              </div>
            )}
            {register !== undefined && register.mandates.length > 0 && (
              <>
                <div style={{ display: 'flex', gap: 18, marginTop: 9, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{register.mandates.length.toLocaleString('en-NG')}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>active mandates</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(registerTotal)}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>a month, if all deduct</div>
                  </div>
                </div>
                <div style={{ maxHeight: 240, overflowY: 'auto', marginTop: 10, border: `1px solid ${C.line7}`, borderRadius: 10 }}>
                  {register.mandates.map((m) => (
                    <div
                      key={m.mandateId}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${C.line7}`, fontSize: 13 }}
                    >
                      <Mono size={12} color={C.mut} style={{ flex: 'none', minWidth: 64 }}>{m.serviceNo ?? '—'}</Mono>
                      <span style={{ flex: 1, minWidth: 120 }}>{m.name}</span>
                      <span style={{ flex: 'none', color: C.mut, fontSize: 12 }}>{m.tierId}</span>
                      <span style={{ flex: 'none', fontWeight: 600, minWidth: 74, textAlign: 'right' }}>{naira(m.contributionMinor)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </Panel>
    </>
  )
}

/**
 * The monthly payroll batch (design §6.1): build, authorise, submit, remittance, reconcile.
 *
 * This is the batch that decides what payroll deducts — the schedule file above
 * is a separate load on a separate rail, and never appears in the history below.
 * Every step is maker–checker: a maker builds and submits, a different checker
 * authorises, and the ledger is posted from the remittance file, never from the
 * instruction. Each button is gated twice — by the role that may press it,
 * which decides whether the button is shown at all, and by the status the
 * batch must be in, which greys it out with the reason when the batch is not
 * there yet. A role that can never press a button does not see it; a role that
 * can press it in the right state sees it disabled with the reason in the
 * wrong one. The maker≠checker disable on Authorise is a control, not a
 * wall: the button stays, and says the checker must be someone else.
 */
function PayrollBatchPanel(props: {
  sponsorId: string
  month: string
  setMonth: (month: string) => void
  mda: string
  register: { mandates: MandateRegisterLine[] } | undefined
  selectedBatchId: string | null
  onSelectBatch: (batchId: string) => void
  detail: BatchDetail | undefined
  build: ReturnType<typeof useBuildBatch>
  authorise: ReturnType<typeof useAuthoriseBatch>
  submit: ReturnType<typeof useSubmitBatch>
  exchangeReturn: ReturnType<typeof useReceiveExchangeReturn>
  reconcile: ReturnType<typeof useReconcileBatch>
  batchProblem: string | null
  setBatchProblem: (problem: string | null) => void
}) {
  const { can, session } = useAuth()
  const { api } = useApi()
  const { go } = useConsole()
  const {
    sponsorId,
    month, setMonth, mda, register, selectedBatchId, onSelectBatch, detail,
    build, authorise, submit, exchangeReturn, reconcile, batchProblem, setBatchProblem,
  } = props
  // What the last action on this batch did, in plain words, keyed by the
  // batch it belongs to: switching to another batch hides a stale result
  // rather than letting it describe the wrong month.
  const [batchResult, setBatchResult] = useState<{ batchId: string; text: string } | null>(null)
  const [ingestResult, setIngestResult] = useState<{ batchId: string; result: IngestResult } | null>(null)
  // The batch this panel just reconciled, by id. The reconcile call answers
  // with the batch's new status, and the header badge shows that answer at
  // once instead of waiting on the detail refetch behind it: a refetch that
  // lags or fails leaves the badge saying "remitted" while the history, the
  // stepper and the exchange trail already say "reconciled". Display only —
  // the batch's status itself still comes from the server, and the id scopes
  // the override to the batch that was actually reconciled.
  const [reconciledBatchId, setReconciledBatchId] = useState<string | null>(null)

  const mayBuild = can('BATCH_BUILD')
  const mayAuthorise = can('BATCH_AUTHORISE')
  const batch = detail?.batch ?? null
  const status = batch?.status ?? null
  const badgeStatus = batch === null ? null : reconciledBatchId === batch.batchId ? 'reconciled' : batch.status
  const builtByMe = batch !== null && session?.userId != null && batch.createdBy === session.userId

  const buildBatch = () => {
    if (!mayBuild || build.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    setIngestResult(null)
    build.mutate(
      { payrollMonth: `${month}-01`, mda },
      {
        onSuccess: (built) => {
          onSelectBatch(built.batchId)
          setBatchResult({
            batchId: built.batchId,
            text: `${periodLabel(built.payrollMonth)} batch built — ${built.lineCount.toLocaleString('en-NG')} members, ${naira(built.totalAmountMinor)}. Next: authorisation.`,
          })
        },
        onError: (e) => setBatchProblem(friendly(e, 'That batch could not be built.')),
      },
    )
  }

  const doAuthorise = () => {
    if (!batch || !mayAuthorise || authorise.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    authorise.mutate(batch.batchId, {
      onSuccess: () => setBatchResult({
        batchId: batch.batchId,
        text: `${periodLabel(batch.payrollMonth)} batch authorised. Next: send the deduction instruction to IPPIS.`,
      }),
      onError: (e) => setBatchProblem(friendly(e, 'That batch could not be authorised.')),
    })
  }

  const doSubmit = () => {
    if (!batch || !mayBuild || submit.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    submit.mutate(batch.batchId, {
      onSuccess: (sent) => {
        const at = sent.submittedAt
          ? new Date(sent.submittedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
          : null
        setBatchResult({
          batchId: batch.batchId,
          text: `Sent to IPPIS${at ? ` at ${at}` : ''} — the batch is now waiting for the return file.`,
        })
      },
      onError: (e) => setBatchProblem(friendly(e, 'That batch could not be submitted.')),
    })
  }

  const doReceiveExchange = () => {
    if (!batch || !mayBuild || exchangeReturn.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    setIngestResult(null)
    exchangeReturn.mutate(batch.batchId, {
      onSuccess: (res) => setIngestResult({ batchId: batch.batchId, result: res }),
      onError: (e) => setBatchProblem(friendly(e, 'Could not pull the IPPIS return extract.')),
    })
  }

  const doReconcile = () => {
    if (!batch || !mayBuild || reconcile.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    reconcile.mutate(batch.batchId, {
      onSuccess: (res) => {
        if (res.status === 'reconciled') setReconciledBatchId(batch.batchId)
        setBatchResult({
          batchId: batch.batchId,
          text: `Reconciled — ${res.rejected} line(s) had no return row and ${res.exceptions} exception(s) were raised. The rows that need a decision are on the Reconciliation screen.`,
        })
      },
      onError: (e) => setBatchProblem(friendly(e, 'That batch could not be reconciled.')),
    })
  }

  const downloadInstruction = async () => {
    if (!batch || !api) return
    setBatchProblem(null)
    try {
      const csv = await api.instructionCsv(sponsorId, batch.batchId)
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `deduction-instruction-${batch.payrollMonth.slice(0, 7)}.csv`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setBatchProblem(friendly(e, 'That instruction file could not be downloaded.'))
    }
  }

  const registerTotal = register?.mandates.reduce((sum, m) => sum + m.contributionMinor, 0) ?? 0
  const steps = ['draft', 'authorised', 'submitted', 'remitted', 'reconciled'] as const
  const stepIndex = status === null ? -1 : steps.indexOf(status)

  // A reversal is a correction, not a deduction instruction: it has its own
  // posting step, and the submit button refuses it with the reason rather
  // than sending it to payroll.
  const isReversal = batch?.batchType === 'reversal'

  // Why a button cannot run, in words on the screen — not only in a hover
  // tip. A button that silently does nothing reads as broken.
  const authoriseReason = builtByMe
    ? 'You built this batch — the checker must be someone else.'
    : status !== 'draft'
      ? `Only a draft batch can be authorised — this one is ${status}.`
      : null
  const submitReason = isReversal
    ? 'Reversal batches are corrections — they are not sent as a deduction instruction.'
    : status !== 'authorised'
      ? status === 'submitted' || status === 'remitted' || status === 'reconciled'
        ? 'This batch is already submitted.'
        : `Only an authorised batch can be sent — this one is ${status}.`
      : null
  const reconcileReason =
    status !== 'remitted'
      ? `Only a batch with a return file can be reconciled — this one is ${status}.`
      : null

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>MONTHLY PAYROLL BATCH · MAKER–CHECKER</Kicker>
      <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>Build, authorise, submit, reconcile</div>
      <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
        One batch per MDA per month, built from the mandate register below. A maker builds it, a different checker authorises it, it is submitted to IPPIS, and the ledger is posted from the remittance file that comes back — never from the instruction. Re-posting the same remittance changes nothing.
      </div>

      {/* Step 1 — the register, for the working MDA. The MDA is picked in
          the sidebar (change 20): this panel keeps no dropdown of its own,
          so there is one picker and one working MDA everywhere. A role
          that cannot build still reads the register below. */}
      <Kicker size={9.5} style={{ marginTop: 18 }}>STEP 1 · MANDATE REGISTER</Kicker>
      <div style={{ fontSize: 14, fontWeight: 600, marginTop: 10 }}>{mda || 'Loading…'}</div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 2 }}>
        The working MDA, picked in the sidebar — change it there to look at another register.
      </div>
      {register === undefined && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>Loading the register…</div>
      )}
      {register !== undefined && register.mandates.length === 0 && (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          No active mandates for this MDA yet — nobody has opted in, so there is nothing to deduct and no batch to build.
        </div>
      )}
      {register !== undefined && register.mandates.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: 18, marginTop: 9, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{register.mandates.length.toLocaleString('en-NG')}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>active mandates</div>
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(registerTotal)}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>a month, if all deduct</div>
            </div>
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
            Only members who opted in appear. A member who declined, or whose consent does not cover the payroll deduction, is not on this list and is never deducted.
          </div>
          <div style={{ maxHeight: 240, overflowY: 'auto', marginTop: 10, border: `1px solid ${C.line7}`, borderRadius: 10 }}>
            {register.mandates.map((m) => (
              <div
                key={m.mandateId}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${C.line7}`, fontSize: 13 }}
              >
                <Mono size={12} color={C.mut} style={{ flex: 'none', minWidth: 64 }}>{m.serviceNo ?? '—'}</Mono>
                <span style={{ flex: 1, minWidth: 120 }}>{m.name}</span>
                <span style={{ flex: 'none', color: C.mut, fontSize: 12 }}>{m.tierId}</span>
                <span style={{ flex: 'none', fontWeight: 600, minWidth: 74, textAlign: 'right' }}>{naira(m.contributionMinor)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Step 2 — build. A builder's section only: a role without BATCH_BUILD
          gets the register above and the batch below, and no build control
          it cannot press. */}
      {mayBuild && (
        <>
      <Kicker size={9.5} style={{ marginTop: 20 }}>STEP 2 · BUILD THE BATCH</Kicker>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10, alignItems: 'end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut }}>
          Payroll month
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            style={{ height: 42, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: C.white, color: C.ink }}
          />
        </label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut, flex: 1, minWidth: 220 }}>
          MDA
          <div style={{ height: 42, display: 'flex', alignItems: 'center', padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: '#FDFDFB', color: C.mut }}>
            {mda || 'Loading…'}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-md btn-primary"
          style={{ height: 46, gap: 8 }}
          disabled={!month || !mda.trim() || build.isPending}
          onClick={buildBatch}
        >
          <Icon name="ph ph-rows" size={16} />
          {build.isPending ? 'Building…' : 'Build batch'}
        </button>
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
        Built once per month and MDA — a second build for the same month is refused, so the same members are never deducted twice. If any active mandate lacks payroll-deduction consent, the whole build is refused rather than leaving that member out silently.
      </div>
        </>
      )}

      {/* Steps 3–6 — the batch itself. */}
      {selectedBatchId !== null && batch === null && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 16 }}>Loading the batch…</div>
      )}
      {batch !== null && (
        <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${C.line7}` }}>
          {/* The batch this panel acts on, named in full at the top — month,
              ministry, amount and status — so no button below can be pressed
              while looking at another month's batch. */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              {periodLabel(batch.payrollMonth)} · {batch.mda} · {naira(batch.totalAmountMinor)}
              {batch.batchType === 'reversal' ? ' · Reversal' : ''}
            </div>
            <span
              style={{
                fontSize: 12, fontWeight: 600, color: C.gd, background: C.gTint,
                border: `1px solid ${C.gBorder}`, borderRadius: 99, padding: '3px 10px',
              }}
            >
              {badgeStatus}
            </span>
          </div>
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 4 }}>
            Acting on this batch — {batch.lineCount.toLocaleString('en-NG')} members
            {batch.reversalOf ? ` · reverses ${batch.reversalOf.slice(0, 8)}…` : ''}.
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap' }}>
            {steps.map((step, i) => (
              <span
                key={step}
                style={{
                  fontSize: 11.5, fontWeight: i <= stepIndex ? 600 : 500,
                  color: i <= stepIndex ? C.gd : C.faint,
                  background: i <= stepIndex ? C.gTint : C.white,
                  border: `1px solid ${i <= stepIndex ? C.gBorder : C.line}`,
                  borderRadius: 99, padding: '3px 9px',
                }}
              >
                {i + 1}. {step}
              </span>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{batch.lineCount.toLocaleString('en-NG')}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>lines</div>
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(batch.totalAmountMinor)}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>total instructed</div>
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 4, wordBreak: 'break-all' }}>
                hash {batch.hashTotal}
              </Mono>
              <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2, wordBreak: 'break-all' }}>
                batch {batch.batchId}
              </Mono>
            </div>
          </div>

          {/* The lines, with what actually arrived once the remittance speaks. */}
          {detail && detail.lines.length > 0 && (
            <div style={{ maxHeight: 300, overflowY: 'auto', marginTop: 12, border: `1px solid ${C.line7}`, borderRadius: 10 }}>
              {detail.lines.map((line: BatchLineView) => (
                <div
                  key={line.lineId}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderBottom: `1px solid ${C.line7}`, fontSize: 13 }}
                >
                  <Mono size={12} color={C.mut} style={{ flex: 'none', minWidth: 64 }}>{line.serviceNo}</Mono>
                  <span style={{ flex: 1, minWidth: 80 }}>{line.cspId}</span>
                  <span style={{ flex: 'none', minWidth: 74, textAlign: 'right' }}>{naira(line.expectedAmountMinor)}</span>
                  <span style={{ flex: 'none', minWidth: 74, textAlign: 'right', color: C.mut }}>
                    {line.actualAmountMinor === null ? '—' : naira(line.actualAmountMinor)}
                  </span>
                  <span style={{ flex: 'none', minWidth: 64, fontSize: 12, fontWeight: 600, color: line.status === 'rejected' ? C.clay : line.status === 'partial' ? C.ochre : C.mut }}>
                    {line.status}
                  </span>
                  {line.reason && (
                    <span style={{ flex: 'none', maxWidth: 220, fontSize: 12, color: C.faint }}>{line.reason}</span>
                  )}
                </div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
            Expected is what the instruction asked for; received fills in only when the remittance says so. A partial line posts what arrived and flags the shortfall; a rejected line posts nothing.
          </div>

          {/* Steps 3–6 — the actions. A role sees only the actions it may
              perform; within that, each button is gated by the status the
              batch must be in, and the reason it cannot run is written under
              the row, not only in a hover tip. The maker≠checker disable on
              Authorise stays: it is a control, not a wall — the checker is
              a different person, and the button says so. */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            {mayAuthorise && (
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ height: 46, gap: 8 }}
              disabled={status !== 'draft' || builtByMe || authorise.isPending}
              title={authoriseReason ?? undefined}
              onClick={doAuthorise}
            >
              <Icon name="ph ph-check-circle" size={16} />
              {authorise.isPending ? 'Authorising…' : 'Authorise'}
            </button>
            )}
            {mayBuild && (
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              disabled={isReversal || status !== 'authorised' || submit.isPending}
              title={submitReason ?? undefined}
              onClick={doSubmit}
            >
              <Icon name="ph ph-paper-plane-tilt" size={16} />
              {submit.isPending ? 'Sending…' : 'Send the deduction instruction to IPPIS'}
            </button>
            )}
            {mayBuild && (
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              disabled={status !== 'remitted' || reconcile.isPending}
              title={reconcileReason ?? undefined}
              onClick={doReconcile}
            >
              <Icon name="ph ph-scales" size={16} />
              {reconcile.isPending ? 'Reconciling…' : 'Reconcile'}
            </button>
            )}
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              onClick={() => void downloadInstruction()}
            >
              <Icon name="ph ph-download-simple" size={16} />
              Instruction CSV
            </button>
          </div>
          {(mayBuild || mayAuthorise) && (
            <div style={{ fontSize: 12.5, lineHeight: 1.6, color: C.mut, marginTop: 8 }}>
              {mayAuthorise && authoriseReason && <div>Authorise — {authoriseReason}</div>}
              {mayBuild && submitReason && <div>Send the deduction instruction — {submitReason}</div>}
              {mayBuild && reconcileReason && <div>Reconcile — {reconcileReason}</div>}
            </div>
          )}
          {batchResult !== null && batchResult.batchId === batch.batchId && (
            <div
              role="status"
              style={{ marginTop: 12, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>{batchResult.text}</div>
            </div>
          )}
          {(mayBuild || mayAuthorise) && (
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
            Authorise is the checker's half — the officer who built this batch can never be the one who authorises it, whatever their role. Send the deduction instruction sends the instruction file to IPPIS; reconcile closes the batch and rejects any line the remittance never mentioned.
          </div>
          )}

          {mayBuild && (
            <>
          <Kicker size={9.5} style={{ marginTop: 18 }}>STEP 5 · INBOUND REMITTANCE RETURN (MDA / IPPIS → CSP)</Kicker>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            Once the batch is submitted to IPPIS, the return file arrives by itself in a couple of minutes — this is a demo simulator playing IPPIS, not a real transmission. The 'Receive from IPPIS exchange' button pulls the same simulated return now if you don't want to wait. Uploading a return CSV by hand is still available on the Remittances page, for when you want a specific return.
          </div>
          <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 6, wordBreak: 'break-all' }}>
            batch UUID: {batch.batchId}
          </Mono>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              disabled={status !== 'submitted' || exchangeReturn.isPending}
              title={
                status !== 'submitted'
                  ? `Available once the batch is submitted outbound — this one is ${status}.`
                  : undefined
              }
              onClick={doReceiveExchange}
            >
              <Icon name="ph ph-arrows-left-right" size={16} />
              {exchangeReturn.isPending ? 'Loading…' : 'Load the return file from IPPIS'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              onClick={() => go('remit')}
            >
              <Icon name="ph ph-upload-simple" size={16} />
              Upload a return file on the Remittances page
            </button>
          </div>
          {status !== 'submitted' && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
              Load the return file — {status === 'draft' || status === 'authorised'
                ? 'available once this batch is sent to IPPIS.'
                : status === 'remitted' || status === 'reconciled'
                  ? 'the return file is already in for this batch.'
                  : `this batch is ${status}.`}
            </div>
          )}
          {ingestResult !== null && ingestResult.batchId === batch.batchId && (
            <div
              role="status"
              style={{ marginTop: 12, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>
                {ingestResultBanner(ingestResult.result)}
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
                Matched means the full amount arrived; partial means some money arrived; rejected means nothing
                arrived. Posted from the remittance, never from the instruction. Re-uploading the same file changes nothing.
              </div>
            </div>
          )}
            </>
          )}
          {batchProblem && <Problem message={batchProblem} />}
        </div>
      )}
    </Panel>
  )
}

/**
 * The last batch, as STEP 1's figures.
 *
 * Members and total are the latest batch's line count and control total. The
 * change is the difference against the batch before it — members and total
 * both — because "what changed" is the question an officer asks before
 * sending the next file, and the history is the only place that knows.
 */
function LatestBatch({ batches }: { batches: BatchView[] }) {
  const latest = batches[0]
  if (!latest) return null
  const previous = batches.find((b) => b.payrollMonth < latest.payrollMonth)
  const memberDelta = previous ? latest.lineCount - previous.lineCount : null
  const totalDelta = previous ? latest.totalAmountMinor - previous.totalAmountMinor : null
  const delta = (n: number | null, noun: string) => {
    if (n === null || n === 0) return null
    return `${n > 0 ? '+' : ''}${n.toLocaleString('en-NG')} ${noun} vs ${previous ? monthName(previous.payrollMonth) : ''}`
  }

  return (
    <div
      style={{
        marginTop: 16, padding: '13px 14px', border: `1px solid ${C.line}`,
        borderRadius: 11, background: C.white,
      }}
    >
      <Kicker size={9.5}>LAST BATCH · {periodLabel(latest.payrollMonth)}</Kicker>
      <div style={{ display: 'flex', gap: 18, marginTop: 9, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{latest.lineCount.toLocaleString('en-NG')}</div>
          <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>members</div>
        </div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(latest.totalAmountMinor)}</div>
          <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>total</div>
        </div>
      </div>
      {(memberDelta !== null || totalDelta !== null) && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
          {[delta(memberDelta, 'members'), delta(totalDelta === null ? null : Math.round(totalDelta / 100), 'naira')]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
        {latest.batchType === 'reversal' ? 'Reversal batch' : 'Deduction batch'} · {latest.status}
        {latest.submittedAt ? ` · sent ${dayFirst(latest.submittedAt)}` : ''}
      </div>
    </div>
  )
}


/** Something is wrong with the file, said plainly enough to fix it. */
function Problem({ message }: { message: string }) {
  return (
    <div
      role="alert"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '11px 12px',
        border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
      }}
    >
      <Icon name="ph-fill ph-warning-circle" size={16} color={C.clay} />
      <span style={{ fontSize: 12.5, lineHeight: 1.45, color: C.clayInk }}>{message}</span>
    </div>
  )
}

/**
 * What we read, before anything is sent.
 *
 * Including which column each field came from. Payroll exports name their
 * columns differently and this guesses; showing the guess is what lets an
 * officer catch it reading the wrong column as the amount.
 */
function ParsedSummary({ parsed }: { parsed: ParseResult }) {
  return (
    <div
      style={{
        marginTop: 12, padding: '12px 13px', border: `1px solid ${C.line}`,
        borderRadius: 10, background: C.white,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 600 }}>
        {parsed.rows.length.toLocaleString('en-NG')} rows ready
      </div>
      <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 4, lineHeight: 1.6 }}>
        service no ← {parsed.usedColumns.serviceNo}
        <br />
        name ← {parsed.usedColumns.name}
        <br />
        amount ← {parsed.usedColumns.amount}
      </Mono>
      {parsed.problems.length > 0 && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.ochre, marginTop: 8 }}>
          {parsed.problems.length} line(s) could not be read and will not be sent — line{' '}
          {parsed.problems[0].line}: {parsed.problems[0].reason}
          {parsed.problems.length > 1 ? `, and ${parsed.problems.length - 1} more.` : '.'}
        </div>
      )}
    </div>
  )
}

/**
 * The signed record of what was sent.
 *
 * Offered here rather than buried in a reports screen, because the moment an
 * officer has just handed over eight thousand salaries is the moment the
 * receipt is worth having. It is a receipt in the strict sense: the file says
 * what arrived and what was taken, and the signature says we cannot have
 * changed our mind about it afterwards.
 */
function RollFilePanel({ sponsorId, batchId }: { sponsorId: string; batchId: string }) {
  const { api } = useApi()
  const rollFile = useRollFile(sponsorId, batchId)
  const [problem, setProblem] = useState<string | null>(null)

  const save = async (part: 'download' | 'signature') => {
    setProblem(null)
    try {
      const { blob, filename } = await api!.rollFileDownload(sponsorId, batchId, part)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      // Revoked on the next tick: revoking immediately races the click on
      // Safari and the file arrives empty.
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setProblem(friendly(e, 'That file could not be downloaded.'))
    }
  }

  const data = rollFile.data
  if (!data) return null

  if (data.error) {
    return (
      <div style={{ marginTop: 10 }}>
        <Problem
          message={
            'The schedule loaded correctly, but the signed record of it could not be written. ' +
            'The deductions are unaffected. Someone should look at this before the cycle closes.'
          }
        />
      </div>
    )
  }

  // Neither a key nor an error: the step has not run yet. The hook is polling.
  if (!data.objectKey) {
    return (
      <div style={{ fontSize: 12.5, color: C.mut, marginTop: 10 }}>Writing the signed record…</div>
    )
  }

  return (
    <div
      style={{
        marginTop: 10, padding: '12px 13px', borderRadius: 10,
        border: `1px solid ${C.line}`, background: C.white,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 600, color: C.ink }}>Signed record</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
        What this payroll sent and what was taken, as one file, signed. Keep it with the month's
        paperwork — it is what answers a query about this schedule in a year's time.
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => save('download')} style={saveButton}>
          <Icon name="ph ph-download-simple" size={14} /> Download
        </button>
        <button type="button" onClick={() => save('signature')} style={saveButton}>
          Signature
        </button>
      </div>
      <Mono size={11} color={C.faint}>
        <div style={{ marginTop: 9, wordBreak: 'break-all' }}>sha256 {data.sha256}</div>
      </Mono>
      {problem && <Problem message={problem} />}
    </div>
  )
}

const saveButton = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '7px 11px', borderRadius: 8, border: `1px solid ${C.line}`,
  background: C.white, color: C.ink, fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
} as const

/**
 * The load, while it runs.
 *
 * The bar is loaded against staged, not matched against staged: matched climbs
 * first and then loaded follows, so a single bar would appear to finish twice.
 */
function BatchProgress({ batch }: { batch: ScheduleBatch }) {
  const done = batch.state === 'complete'
  const rejected = batch.stagedCount - batch.loadedCount
  const pct = batch.stagedCount === 0 ? 0 : Math.round((batch.loadedCount / batch.stagedCount) * 100)

  return (
    <div
      role="status"
      style={{
        marginTop: 12, padding: '12px 13px', borderRadius: 10,
        border: `1px solid ${done ? C.gBorder : C.line}`,
        background: done ? C.gTint : C.white,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
        <span style={{ fontSize: 13.5, fontWeight: 600, color: done ? C.gd : C.ink }}>
          {done ? 'Loaded' : 'Loading…'}
        </span>
        <Mono size={12} color={C.mut}>
          {batch.loadedCount.toLocaleString('en-NG')} of {batch.stagedCount.toLocaleString('en-NG')}
        </Mono>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: C.line8, marginTop: 9, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, background: C.g, transition: 'width .3s' }} />
      </div>
      {done && rejected > 0 && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.ochre, marginTop: 8 }}>
          {rejected.toLocaleString('en-NG')} row(s) matched no member on this sponsor and were not
          loaded. They are listed against the batch with their line numbers.
        </div>
      )}
      {batch.failure && <Problem message={batch.failure} />}
    </div>
  )
}
