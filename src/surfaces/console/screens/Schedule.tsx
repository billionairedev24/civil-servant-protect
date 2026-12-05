import { friendly } from '../../../api/problems'
import { ApiError } from '../../../api/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { BatchStatusChart } from '../../../components/charts'
import { DataTable, tableFilterSelectStyle } from '../../../components/DataTable'
import { Sheet } from '../../../components/Sheet'
import type { ColumnDef, ExpandedState } from '@tanstack/react-table'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { formatNotes } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import {
  useAuthoriseBatch, useBuildBatch, useCreateReversalBatch, useCycles, useExchanges, useMandateRegister,
  usePayrollBatch, usePayrollBatches, usePostReversal, useReceiveExchangeReturn, useReconcileBatch,
  useRollFile, useScheduleBatch, useScheduleLoads, useSchemeDashboard,
  useSponsorDashboard, useSubmitBatch, useUploadSchedule,
} from '../../../api/queries'
import { dayFirst, monthName, naira, NotLive, periodLabel, useLive } from '../../../api/live'
import { downloadCsv, parseSchedule, type ParseResult } from '../../../api/csv'
import type {
  BatchDetail, BatchLineView, BatchView, DataExchange, IngestResult,
  MandateRegister, MandateRegisterLine, ScheduleBatch, ScheduleLoad, SchemeDashboard,
  SponsorDashboard,
} from '../../../api/types'
import { useApi } from '../../../api/provider'
import { fill, useT } from '../../../i18n'
import type { Strings } from '../../../i18n/strings'
import { batchStatusLabel, cycleStateWords, exceptionKindLabel } from '../cycleWords'

/**
 * The upload result, in the one meaning of "matched" the console uses: the
 * full amount arrived. `posted` counts every line that received money —
 * matched in full plus partial — so the matched-in-full count is posted less
 * partial, and the banner says so rather than counting the partial line as
 * a match as well. (The same wording lives in Money.tsx for the Remittances
 * page.)
 */
export function ingestResultBanner(result: IngestResult, t: Strings): string {
  const matchedInFull = Math.max(0, result.posted - result.partial)
  const lines = result.posted === 1 ? t.con_sched_ingest_one : fill(t.con_sched_ingest_lines, {posted: String(result.posted)})
  return fill(t.con_sched_ingest_summary, {lines, matched: String(matchedInFull), partial: String(result.partial), rejected: String(result.rejected), exceptions: String(result.exceptions)})
}

/**
 * What the officer is told when a schedule send is refused.
 *
 * A 409 is a business-rule refusal — the month's state refuses another
 * schedule — so the server's own message (month, state, why) is shown, plus
 * the pointer to the correction, because the server cannot know this screen
 * offers a reversal batch. Anything else (a network blip, a 400) keeps the
 * plain refusal: a reversal pointer on a failure the month's state did not
 * cause would send the officer to the wrong fix. Matched on the status, not
 * on an error code, so it holds whatever code the guard carries.
 */
function uploadRefusalMessage(error: unknown, t: Strings): string {
  if (error instanceof ApiError && error.status === 409) {
    return `${friendly(error, t.con_sched_refused)} ${t.con_sched_refused_reversal_hint}`
  }
  return friendly(error, t.con_sched_refused)
}

/**
 * ₦ with kobo, for a correction: the app's naira() rounds to whole naira,
 * and a reversal must not round the money it returns.
 */
function nairaExact(minor: number | null | undefined): string {
  if (minor == null) return '—'
  return `₦${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Naira as typed ("2500", "1234.56") to kobo, or null when it is not an amount. */
function nairaTextToMinor(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null
  const minor = Math.round(parseFloat(trimmed) * 100)
  return minor > 0 ? minor : null
}

/**
 * The monthly deduction schedule — the thing this whole product exists to send.
 *
 * It leaves as a file and arrives on someone's desk. There is no live endpoint
 * anywhere in this rail, and that single fact shapes every timeline in the app.
 */
export function ConsoleSchedule() {
  const t = useT()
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
  const postReversal = usePostReversal(oversightSponsorId)

  if (session == null) {
    return (
      <>
        <PageTitle>{t.con_sched_title}</PageTitle>
        <PageSub><LoadingLine /></PageSub>
      </>
    )
  }
  if (session.role === 'assessor') {
    return (
      <>
        <PageTitle>{t.con_sched_title}</PageTitle>
        <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
          {t.con_sched_assessor_refusal}
        </PageSub>
      </>
    )
  }
  if (isOps) {
    if (!scheme) {
      return (
        <>
          <PageTitle>{t.con_sched_title}</PageTitle>
          {schemeFailed ? <NotLive what={t.sh_notlive_what_overview} /> : <PageSub><LoadingLine /></PageSub>}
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
        <PageTitle>{t.con_sched_title}</PageTitle>
        <PageSub><LoadingLine /></PageSub>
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
      setProblem(friendly(e, t.con_sched_file_unreadable))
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
            fill(t.con_sched_sent, {period: periodLabel(`${period}-01`), members: result.rowCount.toLocaleString('en-NG'), amount: naira(totalMinor)}),
          )
        },
      },
    )
  }

  return (
    <>
      <PageTitle>{t.con_sched_title}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        {t.con_sched_sub}
      </PageSub>

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(290px,1fr))',
          gap: 14, marginTop: 20, alignItems: 'start',
        }}
      >
        <Panel pad={18}>
          <Kicker size={9.5}>{t.con_sched_step1_what}</Kicker>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{t.con_sched_next_schedule}</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            {maySend
              ? t.con_sched_choose_next
              : t.con_sched_choose_readonly}
          </div>

          {/* The upload flow — format, file, send — is one permission. A role
              without SCHEDULE_UPLOAD gets the figures below and nothing that
              invites work it cannot finish: a file picker with a disabled Send
              is a dead end, not a gate. */}
          {maySend && (
            <>
          <Kicker size={9.5} style={{ marginTop: 18 }}>{t.con_sched_file_format}</Kicker>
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
            {formatNotes(t)[Math.min(format, formatNotes(t).length - 1)]}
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
          <Kicker size={9.5}>{t.con_sched_step2_where}</Kicker>
          <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{profile.dest}</div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            {t.con_sched_where_note}
          </div>

          <div
            style={{
              marginTop: 14, padding: '13px 14px', border: `1px solid ${C.gBorder}`,
              borderRadius: 11, background: C.gTint,
            }}
          >
            <Mono size={10} color={C.g} style={{ display: 'block', letterSpacing: '.1em' }}>{t.con_sched_deduction_code}</Mono>
            <Mono size={17} weight={500} style={{ display: 'block', marginTop: 3 }}>{profile.code}</Mono>
            <div style={{ fontSize: 12, lineHeight: 1.5, color: C.mut, marginTop: 5 }}>{profile.codeNote}</div>
          </div>

          {maySend && (
            <>
              <input
                ref={file}
                type="file"
                accept=".csv,text/csv"
                aria-label={t.con_sched_choose_file}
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
                {filename || t.con_sched_choose_file}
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
              {upload.isPending && <Spinner size={16} color={C.surface} />}{upload.isPending ? t.con_sched_sending : fill(t.con_sched_send_to, {dest: profile.destShort})}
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
              title={parsed ? undefined : t.con_sched_choose_first}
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
              {t.con_sched_download_check}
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
                  ? fill(t.con_sched_batch_built, {period: periodLabel(`${sentPeriod}-01`), status: batchStatusLabel(sentBatch.status, t)})
                  : fill(t.con_sched_next_build, {period: periodLabel(`${sentPeriod}-01`)})}
              </div>
              {sentBatch ? (
                <button
                  type="button"
                  className="btn btn-md btn-secondary"
                  style={{ height: 42, gap: 8, marginTop: 10 }}
                  onClick={() => openBatch(sentBatch.batchId)}
                >
                  {fill(t.con_sched_open_batch, {period: periodLabel(`${sentPeriod}-01`)})}
                </button>
              ) : mayBuild ? (
                <button
                  type="button"
                  className="btn btn-md btn-primary"
                  style={{ height: 42, gap: 8, marginTop: 10 }}
                  onClick={() => buildForMonth(sentPeriod)}
                >
                  {fill(t.con_sched_build_batch, {period: periodLabel(`${sentPeriod}-01`)})}
                </button>
              ) : (
                <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
                  {t.con_sched_build_preparer}
                </div>
              )}
            </div>
          )}

          {upload.isError && (
            <Problem message={uploadRefusalMessage(upload.error, t)} />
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
            {t.con_sched_send_note}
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
          postReversal={postReversal}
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
 * One month as the table sees it: every fact the old month card showed, as
 * a sortable/filterable value plus the text the cell shows, and the
 * load/batch/cycle the expanded detail and the actions dialog need.
 */
type MonthRow = {
  monthKey: string
  period: string
  label: string
  stateKey: string
  stateWords: string
  members: number | null
  membersText: string
  totalMinor: number | null
  totalText: string
  batchStatusKey: string | null
  batchStatus: string
  nextStep: string | null
  load: ScheduleLoad | undefined
  batch: BatchView | undefined
  cycle: { state: string } | undefined
  steps: MonthStep[]
  closed: boolean
}

type MonthStep = {
  title: string
  detail: string
  state: 'done' | 'current' | 'todo'
  action?: { label: string; onClick: () => void }
}

/** Numeric sort with empty months last, whichever direction the sort runs. */
function sortNullsLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a - b
}

/**
 * One timeline per month — the single list the Schedule screen keeps.
 *
 * Schedule history, batch history and the exchange log were three lists of
 * the same month, with different counts and no bridge between them: a sent
 * schedule never appeared in the batch history, and the exchange log showed
 * two rows per batch once money came back. This merges them into one row
 * per month in a table, newest first, with the seven steps of the month in order —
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
  const t = useT()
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
  const [actionsRow, setActionsRow] = useState<MonthRow | null>(null)
  // The month a reversal batch is being built for, if the officer opened the
  // correction form from the actions dialog. Keyed by batch below, so the
  // form resets when another month is picked.
  const [reversalRow, setReversalRow] = useState<MonthRow | null>(null)

  // One row per month, for the table: every fact the old card showed, as a
  // value the table can sort and filter on plus the text the cell shows. The
  // seven-step detail is not a column — it is the row's expanded content.
  const rows: MonthRow[] = months.map((monthKey) => {
    const period = `${monthKey}-01`
    const load = loads?.schedules.find((s) => s.period.slice(0, 7) === monthKey)
    const batch = batches?.find((b) => b.payrollMonth.slice(0, 7) === monthKey && b.batchType === 'deduction')
    const cycle = cycleList?.cycles.find((c) => c.period.slice(0, 7) === monthKey)
    const inbound = exchangeList?.exchanges.find(
      (e) => e.direction === 'inbound' && e.period.slice(0, 7) === monthKey,
    )
    const steps = monthSteps({ monthKey, period, load, batch, cycle, inbound, latestCycle })
    const nextStep = steps.find((s) => s.state === 'current')
    return {
      monthKey,
      period,
      label: periodLabel(period),
      stateKey: cycle?.state ?? 'none',
      stateWords: cycleStateWords(cycle?.state, t),
      members: batch ? batch.lineCount : load ? load.rowCount : null,
      membersText: batch
        ? batch.lineCount.toLocaleString('en-NG')
        : load
          ? load.rowCount.toLocaleString('en-NG')
          : '—',
      totalMinor: batch ? batch.totalAmountMinor : null,
      totalText: batch ? naira(batch.totalAmountMinor) : '—',
      batchStatusKey: batch?.status ?? null,
      batchStatus: batch ? batchStatusLabel(batch.status, t) : '—',
      nextStep: nextStep ? nextStep.title.toLowerCase() : null,
      load,
      batch,
      cycle,
      steps,
      closed: cycle?.state === 'closed',
    }
  })

  const columns = useMemo<ColumnDef<MonthRow, unknown>[]>(() => [
    {
      id: 'month',
      header: t.con_sched_table_col_month,
      accessorFn: (row) => row.monthKey,
      filterFn: (row, _columnId, value) => value === 'all' || row.original.stateKey === value,
      enableHiding: false,
      cell: ({ row }) => (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 150 }}>
          <Icon
            name={row.getIsExpanded() ? 'ph ph-caret-up' : 'ph ph-caret-down'}
            size={15}
            color={C.mut}
          />
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{row.original.label}</div>
            <div style={{ fontSize: 12, color: C.faint, marginTop: 1 }}>{row.original.stateWords}</div>
          </div>
        </div>
      ),
    },
    {
      id: 'members',
      header: t.con_sched_table_col_members,
      accessorFn: (row) => row.members,
      sortingFn: (a, b, columnId) => sortNullsLast(
        a.getValue(columnId) as number | null,
        b.getValue(columnId) as number | null,
      ),
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.original.membersText}</span>
      ),
    },
    {
      id: 'total',
      header: t.con_sched_table_col_total,
      accessorFn: (row) => row.totalMinor,
      sortingFn: (a, b, columnId) => sortNullsLast(
        a.getValue(columnId) as number | null,
        b.getValue(columnId) as number | null,
      ),
      meta: { align: 'right' },
      cell: ({ row }) => (
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>{row.original.totalText}</span>
      ),
    },
    {
      id: 'batchStatus',
      header: t.con_sched_table_col_batch,
      accessorFn: (row) => row.batchStatus,
      filterFn: (row, _columnId, value) => value === 'all' || row.original.batchStatusKey === value,
      cell: ({ row }) => row.original.batchStatus,
    },
    {
      id: 'nextStep',
      header: t.con_sched_table_col_next,
      accessorFn: (row) => row.nextStep ?? '',
      cell: ({ row }) => row.original.nextStep ?? '—',
    },
    {
      id: 'actions',
      header: t.con_sched_table_col_actions,
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => (
        <button
          type="button"
          aria-label={fill(t.con_sched_act_open, { month: row.original.label })}
          onClick={(e) => {
            e.stopPropagation()
            setActionsRow(row.original)
          }}
          style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 34, height: 34, borderRadius: 8, border: `1px solid ${C.line}`,
            background: C.white, color: C.mut, cursor: 'pointer',
          }}
        >
          <Icon name="ph ph-dots-three-vertical" size={18} />
        </button>
      ),
    },
  ], [t])

  // The filter options are the values actually present, in the workflow's
  // own order — a status no month has is not offered as a filter.
  const batchStatusKeys = ['draft', 'authorised', 'submitted', 'remitted', 'reconciled']
    .filter((key) => rows.some((r) => r.batchStatusKey === key))
  const cycleStateKeys = ['draft', 'sent', 'awaiting_return', 'reconciling', 'closed', 'none']
    .filter((key) => rows.some((r) => r.stateKey === key))

  // The table owns one open month at a time, as the card list did: the
  // newest month is open until another is picked.
  const expanded: ExpandedState = openMonth ? { [openMonth]: true } : {}
  const onExpandedChange = (next: ExpandedState) => {
    const nextMap = next === true ? {} : next
    const current = openMonth ? { [openMonth]: true } : {}
    const newlyOpened = Object.keys(nextMap).find((k) => nextMap[k] && !current[k])
    if (newlyOpened) {
      setExpandedMonth(newlyOpened)
      return
    }
    const stillOpen = Object.keys(nextMap).find((k) => nextMap[k])
    setExpandedMonth(stillOpen ?? null)
  }

  // The expanded month detail — the seven steps and their actions —
  // re-housed under the table row, content and actions unchanged.
  const renderMonthDetail = (row: MonthRow) => (
    <div style={{ marginTop: 10 }}>
      {row.steps.map((step, i) => (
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
      {pickedScheduleId !== null && row.load?.batchId === pickedScheduleId && (
        <>
          {pickedLoad === undefined && (
            <div style={{ fontSize: 13, color: C.mut, marginTop: 12 }}>{t.con_sched_loading_schedule}</div>
          )}
          {pickedLoad && <BatchProgress batch={pickedLoad} />}
          {pickedLoad?.state === 'complete' && (
            <RollFilePanel sponsorId={sponsorId} batchId={pickedScheduleId} />
          )}
        </>
      )}
    </div>
  )

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>{t.con_sched_timeline_kicker}</Kicker>
      <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
        {t.con_sched_timeline_explainer}
      </div>
      {loads === undefined && !loadsFailed && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>{t.con_sched_loading_months}</div>
      )}
      {loadsFailed && <NotLive what={t.sh_notlive_what_timeline} />}
      {loads !== undefined && months.length === 0 && (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          {t.con_sched_no_months}
        </div>
      )}
      {months.length > 0 && (
        <DataTable
          columns={columns}
          data={rows}
          getRowId={(row) => row.monthKey}
          getSearchText={(row) => [row.label, row.stateWords, row.batchStatus, row.nextStep ?? '', row.membersText, row.totalText].join(' ')}
          searchPlaceholder={t.con_sched_table_search}
          searchAriaLabel={t.con_sched_table_search_aria}
          filterControls={(table) => (
            <>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: C.mut, whiteSpace: 'nowrap' }}>
                {t.con_sched_table_col_batch}
                <select
                  aria-label={t.con_sched_table_col_batch}
                  value={(table.getColumn('batchStatus')?.getFilterValue() as string | undefined) ?? 'all'}
                  onChange={(e) => table.getColumn('batchStatus')?.setFilterValue(e.target.value)}
                  style={tableFilterSelectStyle()}
                >
                  <option value="all">{t.con_sched_table_filter_all}</option>
                  {batchStatusKeys.map((key) => (
                    <option key={key} value={key}>{batchStatusLabel(key, t)}</option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: C.mut, whiteSpace: 'nowrap' }}>
                {t.con_sched_table_filter_state}
                <select
                  aria-label={t.con_sched_table_filter_state}
                  value={(table.getColumn('month')?.getFilterValue() as string | undefined) ?? 'all'}
                  onChange={(e) => table.getColumn('month')?.setFilterValue(e.target.value)}
                  style={tableFilterSelectStyle()}
                >
                  <option value="all">{t.con_sched_table_filter_all}</option>
                  {cycleStateKeys.map((key) => (
                    <option key={key} value={key}>{cycleStateWords(key === 'none' ? null : key, t)}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          columnsLabel={t.con_sched_table_columns}
          columnsAriaLabel={t.con_sched_table_columns_aria}
          noMatchLabel={t.con_sched_table_no_match}
          clearFiltersLabel={t.con_sched_table_clear_filters}
          sortByTemplate={t.con_sched_table_sort_by}
          sortedAscLabel={t.con_sched_table_sorted_asc}
          sortedDescLabel={t.con_sched_table_sorted_desc}
          expanded={expanded}
          onExpandedChange={onExpandedChange}
          renderExpanded={renderMonthDetail}
          noun="months"
          initialSorting={[{ id: 'month', desc: true }]}
        />
      )}
      <MonthActionsDialog
        row={actionsRow}
        onClose={() => setActionsRow(null)}
        onView={(row) => {
          setExpandedMonth(row.monthKey)
          setActionsRow(null)
        }}
        onOpenLoad={(row) => {
          if (row.load) setPickedScheduleId(row.load.batchId)
          setExpandedMonth(row.monthKey)
          setActionsRow(null)
        }}
        onOpenBatch={(row) => {
          if (row.batch) onSelectBatch(row.batch.batchId)
          setActionsRow(null)
        }}
        onBuildBatch={onBuildBatchForMonth
          ? (row) => {
              onBuildBatchForMonth(row.monthKey)
              setActionsRow(null)
            }
          : undefined}
        onReverse={(row) => {
          setReversalRow(row)
          setActionsRow(null)
        }}
      />
      {reversalRow !== null && reversalRow.batch && (
        <ReversalSheet
          key={reversalRow.batch.batchId}
          row={reversalRow}
          sponsorId={sponsorId}
          onClose={() => setReversalRow(null)}
          onOpenBatch={onSelectBatch}
        />
      )}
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
  }): MonthStep[] {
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

    const steps: MonthStep[] = [
      {
        title: t.con_cycle_sent,
        detail: load
          ? fill(t.con_sched_load_line, {file: load.filename ?? 'schedule.csv', by: load.uploadedBy ?? t.con_sched_officer, date: dayFirst(load.createdAt), rows: load.rowCount.toLocaleString('en-NG'), loaded: load.loadedCount.toLocaleString('en-NG')})
          : t.con_sched_no_schedule_yet,
        state: load ? 'done' : 'todo',
        action: load
          ? {
              label: pickedScheduleId === load.batchId ? t.con_sched_hide_load : t.con_sched_open_load,
              onClick: () => setPickedScheduleId(pickedScheduleId === load.batchId ? null : load.batchId),
            }
          : undefined,
      },
      {
        title: t.con_sched_batch_built_title,
        detail: batch
          ? fill(t.con_sched_batch_line, {members: batch.lineCount.toLocaleString('en-NG'), amount: naira(batch.totalAmountMinor), date: dayFirst(batch.createdAt), open: batch.batchId === selectedBatchId ? t.con_sched_open_panel_suffix : ''})
          : load
            ? t.con_sched_not_built
            : t.con_sched_not_built_long,
        state: batch ? 'done' : 'todo',
        action: batch
          ? { label: t.con_sched_open_batch_panel, onClick: () => onSelectBatch(batch.batchId) }
          : onBuildBatchForMonth
            ? { label: fill(t.con_sched_build_month_batch, {month: monthLabel}), onClick: () => onBuildBatchForMonth(monthKey) }
            : undefined,
      },
      {
        title: t.con_sched_batch_auth_title,
        detail: authorised
          ? t.con_sched_auth_ready
          : batch
            ? t.con_sched_waiting_auth
            : t.con_sched_waiting_build,
        state: authorised ? 'done' : 'todo',
      },
      {
        title: t.con_sched_instr_sent_title,
        detail: submitted
          ? fill(t.con_sched_instr_sent, {date: dayFirst(batch?.submittedAt ?? null)})
          : t.con_sched_not_sent,
        state: submitted ? 'done' : 'todo',
      },
      {
        title: t.con_sched_return_title,
        detail: returnReceived
          ? [
              returnedAt ? fill(t.con_sched_return_received, {date: dayFirst(returnedAt)}) : null,
              inbound ? fill(t.con_sched_return_lines, {amount: naira(inbound.totalMinor), n: String(inbound.lineCount)}) : null,
              t.con_sched_ready_recon,
            ]
              .filter(Boolean)
              .join(' · ')
          : t.con_sched_waiting_return,
        state: returnReceived ? 'done' : 'todo',
      },
      {
        title: t.con_sched_batch_recon_title,
        detail: reconciled
          ? t.con_sched_recon_done
          : returnReceived
            ? t.con_sched_not_recon
            : t.con_sched_waiting_return,
        state: reconciled ? 'done' : 'todo',
      },
      {
        title: t.con_sched_cycle_closed_title,
        detail: closed
          ? t.con_sched_cycle_closed_done
          : reconciled
            ? t.con_sched_ready_close
            : t.con_sched_not_closed,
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
 * The row's operations, in one dialog — the CRUD surface for a month.
 *
 * What a month genuinely supports is small, and the dialog says so rather
 * than offering dead buttons. View is always there; the load and the batch
 * open where they already live; Build appears only for a role that may
 * build, and only while no batch exists. There is no edit or delete
 * endpoint for a schedule or a batch anywhere in the API — a closed month
 * is part of the auditable record, so edit and delete stay disabled with
 * the plain reason — and a correction to a reconciled month is a reversal
 * batch, built here from the batch's own lines: a maker builds it, a
 * different checker authorises it in the batch panel, and then it is posted
 * to the ledger. The reversal is offered only where it is valid (a
 * reconciled batch, a role that may build); elsewhere it is disabled with
 * the reason. Nothing here is destructive, so there is nothing to confirm;
 * a discard/delete, if one is ever added, confirms inside this dialog
 * before firing.
 */
function MonthActionsDialog(props: {
  row: MonthRow | null
  onClose: () => void
  onView: (row: MonthRow) => void
  onOpenLoad: (row: MonthRow) => void
  onOpenBatch: (row: MonthRow) => void
  onBuildBatch?: (row: MonthRow) => void
  onReverse: (row: MonthRow) => void
}) {
  const t = useT()
  const { can } = useAuth()
  const { row, onClose, onView, onOpenLoad, onOpenBatch, onBuildBatch, onReverse } = props
  if (row === null) return null
  // The reversal is a build: only a preparer or approver may start one.
  const mayBuild = can('BATCH_BUILD')
  return (
    <Sheet
      open
      onClose={onClose}
      kicker={t.con_sched_act_kicker}
      title={`${row.label} · ${row.stateWords}`}
      subtitle={
        row.batch
          ? fill(t.con_sched_month_batch, {members: row.batch.lineCount.toLocaleString('en-NG'), amount: naira(row.batch.totalAmountMinor), status: batchStatusLabel(row.batch.status, t)})
          : row.load
            ? fill(t.con_sched_month_nobatch, {rows: row.load.rowCount.toLocaleString('en-NG')})
            : t.con_sched_nothing_sent
      }
    >
      <div style={{ marginTop: 2 }}>
        <DialogOption label={t.con_sched_act_view} onClick={() => onView(row)} />
        {row.load && (
          <DialogOption label={t.con_sched_open_load} onClick={() => onOpenLoad(row)} divided />
        )}
        {row.batch && (
          <DialogOption label={t.con_sched_open_batch_panel} onClick={() => onOpenBatch(row)} divided />
        )}
        <DialogOption
          label={fill(t.con_sched_build_month_batch, {month: row.label})}
          reason={row.batch ? t.con_sched_act_build_hasbatch : onBuildBatch ? undefined : t.con_sched_act_build_noperm}
          disabled={Boolean(row.batch) || !onBuildBatch}
          onClick={onBuildBatch ? () => onBuildBatch(row) : undefined}
          divided
        />
        <DialogOption
          label={t.con_sched_act_edit}
          reason={row.closed ? t.con_sched_act_edit_closed : t.con_sched_act_edit_sent}
          disabled
          divided
        />
        <DialogOption
          label={t.con_sched_act_delete}
          reason={t.con_sched_act_delete_reason}
          disabled
          divided
        />
        {row.batch && (
          <DialogOption
            label={t.con_sched_act_reversal}
            reason={
              !mayBuild
                ? t.con_sched_act_reversal_noperm
                : row.batch.status !== 'reconciled'
                  ? fill(t.con_sched_act_reversal_reason, {status: batchStatusLabel(row.batch.status, t)})
                  : undefined
            }
            disabled={!mayBuild || row.batch.status !== 'reconciled'}
            onClick={() => onReverse(row)}
            divided
          />
        )}
      </div>
    </Sheet>
  )
}

/** One option in the actions dialog: a working action, or a disabled one with the plain reason why. */
function DialogOption(props: {
  label: string
  reason?: string
  disabled?: boolean
  onClick?: () => void
  divided?: boolean
}) {
  const { label, reason, disabled, onClick, divided } = props
  return (
    <div style={{ borderTop: divided ? `1px solid ${C.line7}` : 'none', padding: '4px 0' }}>
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        style={{
          display: 'block', width: '100%', textAlign: 'left', background: 'none',
          border: 'none', padding: '10px 2px', cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        <div style={{ fontSize: 14.5, fontWeight: 600, color: disabled ? C.ghost2 : C.ink }}>{label}</div>
        {reason && (
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 2 }}>{reason}</div>
        )}
      </button>
    </div>
  )
}

/**
 * Correct a reconciled month with a reversal batch.
 *
 * The correction path for a closed month: a reversal returns money already
 * deducted, as a batch of its own — never a quiet edit, never a re-upload.
 * One line per member: the member, the amount to return (no more than was
 * posted for them), and why. Only members with a posted contribution can be
 * reversed — a rejected line posted nothing, so there is nothing to return.
 * The sheet builds the draft; authorisation and posting happen in the batch
 * panel below, where the maker–checker buttons already live. The sheet is
 * keyed by batch in the timeline, so opening another month starts a fresh
 * form rather than carrying the last month's lines.
 */
type ReversalDraftLine = {
  key: number
  memberId: string
  amountText: string
  reason: string
}

/** One shared grid for the lines — member, amount, reason, remove — so every row's fields share a top edge and a width, as the Settings amounts table does. */
const reversalGrid = {
  display: 'grid',
  gridTemplateColumns: 'minmax(140px, 1.15fr) minmax(104px, 0.85fr) minmax(130px, 1fr) 30px',
  gap: 8,
  alignItems: 'start',
} as const

const reversalField = {
  width: '100%',
  boxSizing: 'border-box',
  height: 44,
  padding: '0 10px',
  border: `1.5px solid ${C.line}`,
  borderRadius: 10,
  fontSize: 14,
  background: C.white,
  color: C.ink,
} as const

const reversalHeader = {
  fontSize: 12,
  fontWeight: 600,
  color: C.mut,
} as const

function ReversalSheet(props: {
  row: MonthRow
  sponsorId: string
  onClose: () => void
  onOpenBatch: (batchId: string) => void
}) {
  const t = useT()
  const { can } = useAuth()
  const { row, sponsorId, onClose, onOpenBatch } = props
  const batch = row.batch
  const { data: detail } = useLive(usePayrollBatch(sponsorId, batch?.batchId ?? null))
  const create = useCreateReversalBatch(sponsorId)
  const [lines, setLines] = useState<ReversalDraftLine[]>([{ key: 0, memberId: '', amountText: '', reason: '' }])
  const [nextKey, setNextKey] = useState(1)
  const [problem, setProblem] = useState<string | null>(null)
  const [created, setCreated] = useState<BatchView | null>(null)
  if (!batch) return null
  const mayBuild = can('BATCH_BUILD')

  // A line can be reversed only where money was actually posted: matched and
  // partial lines carry the posted amount in actualAmountMinor, and that is
  // exactly the contribution the server checks the reversal against; a
  // rejected line posted nothing.
  const reversible = (detail?.lines ?? []).filter((l) => (l.actualAmountMinor ?? 0) > 0)
  const postedFor = (memberId: string) =>
    reversible.find((l) => l.memberId === memberId)?.actualAmountMinor ?? 0
  const totalMinor = lines.reduce((sum, l) => sum + (nairaTextToMinor(l.amountText) ?? 0), 0)

  const updateLine = (key: number, patch: Partial<ReversalDraftLine>) =>
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))

  const validate = (): string | null => {
    if (lines.length === 0) return t.con_sched_rev_need_line
    for (const line of lines) {
      if (!line.memberId) return t.con_sched_rev_need_member
      const minor = nairaTextToMinor(line.amountText)
      if (minor === null || minor > postedFor(line.memberId)) return t.con_sched_rev_need_amount
      if (!line.reason.trim()) return t.con_sched_rev_need_reason
    }
    return null
  }

  const buildReversal = () => {
    if (!mayBuild || create.isPending) return
    const error = validate()
    if (error) {
      setProblem(error)
      return
    }
    setProblem(null)
    create.mutate(
      {
        batchId: batch.batchId,
        lines: lines.map((l) => ({
          memberId: l.memberId,
          amountMinor: nairaTextToMinor(l.amountText) ?? 0,
          reason: l.reason.trim(),
        })),
      },
      {
        onSuccess: (built) => setCreated(built),
        onError: (e) => setProblem(friendly(e, t.con_sched_rev_fail)),
      },
    )
  }

  return (
    <Sheet
      open
      onClose={onClose}
      kicker={t.con_sched_act_kicker}
      title={fill(t.con_sched_rev_title, { month: row.label })}
      subtitle={fill(t.con_sched_month_batch, { members: batch.lineCount.toLocaleString('en-NG'), amount: naira(batch.totalAmountMinor), status: batchStatusLabel(batch.status, t) })}
    >
      {created !== null ? (
        <>
          <div
            role="status"
            style={{ marginTop: 2, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>
              {fill(t.con_sched_rev_created, { members: String(created.lineCount), amount: nairaExact(created.totalAmountMinor) })}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
              {t.con_sched_rev_next}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-md btn-primary"
            style={{ height: 46, gap: 8, marginTop: 14 }}
            onClick={() => {
              onOpenBatch(created.batchId)
              onClose()
            }}
          >
            <Icon name="ph ph-rows" size={16} />
            {t.con_sched_rev_open}
          </button>
        </>
      ) : (
        <>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 2 }}>
            {t.con_sched_rev_explainer}
          </div>
          {detail === undefined && (
            <div style={{ fontSize: 13, color: C.mut, marginTop: 14 }}>
              <LoadingLine /> {t.con_sched_rev_loading_lines}
            </div>
          )}
          {detail !== undefined && reversible.length === 0 && (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 14 }}>
              {t.con_sched_rev_no_lines}
            </div>
          )}
          {detail !== undefined && reversible.length > 0 && (
            <>
              <div style={{ ...reversalGrid, marginTop: 16 }}>
                <div style={reversalHeader}>{t.con_sched_rev_member}</div>
                <div style={reversalHeader}>{t.con_sched_rev_amount}</div>
                <div style={reversalHeader}>{t.con_sched_rev_reason}</div>
                <span />
              </div>
              {lines.map((line) => {
                const posted = postedFor(line.memberId)
                const taken = lines.filter((l) => l.key !== line.key).map((l) => l.memberId)
                return (
                  <div key={line.key} style={{ ...reversalGrid, marginTop: 8 }}>
                    <select
                      aria-label={t.con_sched_rev_member}
                      value={line.memberId}
                      disabled={create.isPending}
                      onChange={(e) => updateLine(line.key, { memberId: e.target.value })}
                      style={reversalField}
                    >
                      <option value="">{t.con_sched_rev_choose_member}</option>
                      {reversible
                        .filter((l) => !taken.includes(l.memberId))
                        .map((l) => (
                          <option key={l.lineId} value={l.memberId}>
                            {l.serviceNo} · {l.cspId} · {nairaExact(l.actualAmountMinor)}
                          </option>
                        ))}
                    </select>
                    <div style={{ minWidth: 0 }}>
                      <ReversalAmountInput
                        label={t.con_sched_rev_amount}
                        value={line.amountText}
                        disabled={create.isPending}
                        onChange={(text) => updateLine(line.key, { amountText: text })}
                      />
                      {line.memberId && (
                        <div style={{ fontSize: 11, lineHeight: 1.4, color: C.faint, marginTop: 3 }}>
                          {fill(t.con_sched_rev_posted_cap, { amount: nairaExact(posted) })}
                        </div>
                      )}
                    </div>
                    <input
                      aria-label={t.con_sched_rev_reason}
                      value={line.reason}
                      disabled={create.isPending}
                      onChange={(e) => updateLine(line.key, { reason: e.target.value })}
                      style={reversalField}
                    />
                    <button
                      type="button"
                      aria-label={t.con_sched_rev_remove_line}
                      title={t.con_sched_rev_remove_line}
                      disabled={lines.length <= 1 || create.isPending}
                      onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                      style={{
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        width: 30, height: 30, borderRadius: 8, border: `1px solid ${C.line}`,
                        background: C.white, color: C.mut,
                        cursor: lines.length <= 1 ? 'not-allowed' : 'pointer', marginTop: 7,
                      }}
                    >
                      <Icon name="ph ph-x" size={15} />
                    </button>
                  </div>
                )
              })}
              <button
                type="button"
                className="btn btn-secondary"
                style={{ height: 42, gap: 7, marginTop: 10 }}
                disabled={create.isPending || lines.length >= reversible.length}
                onClick={() => {
                  setLines((prev) => [...prev, { key: nextKey, memberId: '', amountText: '', reason: '' }])
                  setNextKey((k) => k + 1)
                }}
              >
                <Icon name="ph ph-plus" size={15} />
                {t.con_sched_rev_add_line}
              </button>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 14, paddingTop: 12, borderTop: `1px solid ${C.line7}` }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{t.con_sched_rev_total}</span>
                <span style={{ fontSize: 17, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{nairaExact(totalMinor)}</span>
              </div>
              <button
                type="button"
                className="btn btn-md btn-primary"
                style={{ width: '100%', height: 46, gap: 8, marginTop: 14 }}
                disabled={!mayBuild || create.isPending}
                onClick={buildReversal}
              >
                <Icon name="ph ph-arrow-counter-clockwise" size={16} />
                {create.isPending && <Spinner size={15} color={C.surface} />}{create.isPending ? t.con_sched_rev_creating : t.con_sched_rev_create}
              </button>
              {problem && <Problem message={problem} />}
            </>
          )}
        </>
      )}
    </Sheet>
  )
}

/**
 * Naira in, plain digits while typing — the Settings AmountInput shape, but
 * the value here is text the officer typed (kobo allowed), parsed on submit.
 */
function ReversalAmountInput(props: {
  label: string
  value: string
  onChange: (text: string) => void
  disabled: boolean
}) {
  const { label, value, onChange, disabled } = props
  return (
    <span style={{ position: 'relative', display: 'block' }}>
      <span
        style={{
          position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)',
          fontSize: 14, color: C.mut, pointerEvents: 'none',
        }}
      >
        ₦
      </span>
      <input
        inputMode="decimal"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ''))}
        disabled={disabled}
        placeholder="0.00"
        style={{
          width: '100%', boxSizing: 'border-box', padding: '11px 12px',
          paddingLeft: 27, border: `1.5px solid ${C.line}`, borderRadius: 10,
          fontSize: 14, background: C.white, color: C.ink,
        }}
      />
    </span>
  )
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
  const t = useT()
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
      setInstructionProblem(friendly(e, t.con_sched_instr_dl_fail))
    }
  }

  const stats = [
    { v: String(scheme.totals.sponsors), k: scheme.totals.sponsors === 1 ? t.con_sched_stat_sponsor_one : t.con_sched_stat_sponsor_many, tag: t.con_sched_tag_sponsors },
    { v: scheme.totals.members.toLocaleString('en-NG'), k: t.con_sched_stat_members, tag: t.con_sched_tag_members },
    { v: naira(scheme.totals.scheduledMinor), k: t.con_sched_stat_sched, tag: t.con_sched_tag_sched },
    { v: String(scheme.totals.openExceptions), k: t.con_sched_stat_exc, tag: t.con_sched_tag_exc },
  ]

  return (
    <>
      <PageTitle>{t.con_sched_title}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        {t.con_sched_oversight_sub}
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

      <Kicker size={9.5} style={{ marginTop: 26 }}>{t.con_sched_sponsors_kicker}</Kicker>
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
                {d.sponsor.tag} · {d.roster.members.toLocaleString('en-NG')} {t.con_sched_latest_members}
                {d.cycle ? fill(t.con_sched_sponsor_cycle, {month: monthName(d.cycle.period), state: cycleStateWords(d.cycle.state, t)}) : t.con_sched_no_cycle}
              </div>
            </div>
            <div style={{ flex: 'none', textAlign: 'right' }}>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{fill(t.con_sched_open_count, {n: String(d.exceptions.open)})}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>
                {fill(t.con_sched_sponsor_totals, {total: String(d.exceptions.total), amount: naira(d.cycle?.scheduledMinor ?? 0)})}
              </div>
            </div>
          </div>
        ))}
        {scheme.sponsors.length === 0 && (
          <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
            {t.con_sched_no_sponsors}
          </div>
        )}
      </div>

      <Panel pad={18} style={{ marginTop: 14 }}>
        <Kicker size={9.5}>{t.con_sched_mda_kicker}</Kicker>
        <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{inspected?.sponsor.name ?? t.con_sched_no_mda}</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
          {t.con_sched_mda_explainer}
        </div>

        {inspected === null && (
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
            {t.con_sched_no_sponsors}
          </div>
        )}
        {inspected !== null && (
          <>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
              {inspected.cycle
                ? fill(t.con_sched_inspected_cycle, {period: periodLabel(inspected.cycle.period), state: cycleStateWords(inspected.cycle.state, t), n: inspected.cycle.scheduledCount.toLocaleString('en-NG'), amount: naira(inspected.cycle.scheduledMinor), sent: inspected.cycle.sentAt ? fill(t.con_sched_sent_suffix, {date: dayFirst(inspected.cycle.sentAt)}) : '', returned: inspected.cycle.returnedAt ? fill(t.con_sched_return_suffix, {date: dayFirst(inspected.cycle.returnedAt)}) : ''})
                : t.con_sched_no_cycle_mda}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
              {fill(t.con_sched_exc_open, {open: String(inspected.exceptions.open), total: String(inspected.exceptions.total)})}
              {Object.entries(inspected.exceptions.byKind).map(([kind, count]) => fill(t.con_sched_kind_count, {kind: exceptionKindLabel(kind, t), count: String(count)})).join('')}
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
            {batchesFailed && <NotLive what={t.sh_notlive_what_sponsor_batches} />}
            <MonthTimeline
              key={sponsorId}
              sponsorId={sponsorId}
              latestCycle={inspected.cycle}
              batches={batches}
              selectedBatchId={selectedBatchId}
              onSelectBatch={onSelectBatch}
            />

            {selectedBatchId !== null && batch === null && (
              <div style={{ fontSize: 13, color: C.mut, marginTop: 16 }}>{t.con_sched_loading_batch}</div>
            )}
            {batch !== null && (
              <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${C.line7}` }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>
                    {periodLabel(batch.payrollMonth)} · {batch.mda} · {naira(batch.totalAmountMinor)}
                    {batch.batchType === 'reversal' ? t.con_sched_reversal_suffix : ''}
                  </div>
                  <span
                    style={{
                      fontSize: 12, fontWeight: 600, color: C.gd, background: C.gTint,
                      border: `1px solid ${C.gBorder}`, borderRadius: 99, padding: '3px 10px',
                    }}
                  >
                    {batchStatusLabel(batch.status, t)}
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
                      {i + 1}. {batchStatusLabel(step, t)}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{batch.lineCount.toLocaleString('en-NG')}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_lines_label}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(batch.totalAmountMinor)}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_total_instr}</div>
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
                  {t.con_sched_line_note}
                </div>
                <button
                  type="button"
                  className="btn btn-md btn-secondary"
                  style={{ height: 46, gap: 8, marginTop: 12 }}
                  onClick={() => void downloadInstruction()}
                >
                  <Icon name="ph ph-download-simple" size={16} />
                  {t.con_sched_instr_csv}
                </button>
                <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
                  {t.con_sched_instr_note}
                </div>
                {instructionProblem && <Problem message={instructionProblem} />}
              </div>
            )}

            <Kicker size={9.5} style={{ marginTop: 20 }}>{t.con_sched_mandate_kicker}</Kicker>
            <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
              {t.con_sched_mandate_sub}
            </div>
            {register === undefined && (
              <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>{t.con_sched_loading_register}</div>
            )}
            {register !== undefined && register.mandates.length === 0 && (
              <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
                {t.con_sched_no_mandates}
              </div>
            )}
            {register !== undefined && register.mandates.length > 0 && (
              <>
                <div style={{ display: 'flex', gap: 18, marginTop: 9, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{register.mandates.length.toLocaleString('en-NG')}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_active_mandates}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(registerTotal)}</div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_per_month}</div>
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
  postReversal: ReturnType<typeof usePostReversal>
  batchProblem: string | null
  setBatchProblem: (problem: string | null) => void
}) {
  const t = useT()
  const { can, session } = useAuth()
  const { api } = useApi()
  const { go } = useConsole()
  const {
    sponsorId,
    month, setMonth, mda, register, selectedBatchId, onSelectBatch, detail,
    build, authorise, submit, exchangeReturn, reconcile, postReversal, batchProblem, setBatchProblem,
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
  // A reversal is a correction, not a deduction instruction: it has its own
  // posting step, and the submit button refuses it with the reason rather
  // than sending it to payroll.
  const isReversal = batch?.batchType === 'reversal'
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
            text: fill(t.con_sched_built_msg, {period: periodLabel(built.payrollMonth), members: built.lineCount.toLocaleString('en-NG'), amount: naira(built.totalAmountMinor)}),
          })
        },
        onError: (e) => setBatchProblem(friendly(e, t.con_sched_build_fail)),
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
        // A reversal is never sent to IPPIS: authorising one points at the
        // posting step, not the instruction.
        text: isReversal
          ? fill(t.con_sched_rev_auth_msg, {period: periodLabel(batch.payrollMonth)})
          : fill(t.con_sched_auth_msg, {period: periodLabel(batch.payrollMonth)}),
      }),
      onError: (e) => setBatchProblem(friendly(e, t.con_sched_auth_fail)),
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
          text: fill(t.con_sched_sent_msg, {at: at ? fill(t.con_sched_sent_at, {time: at}) : ''}),
        })
      },
      onError: (e) => setBatchProblem(friendly(e, t.con_sched_submit_fail)),
    })
  }

  const doReceiveExchange = () => {
    if (!batch || !mayBuild || exchangeReturn.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    setIngestResult(null)
    exchangeReturn.mutate(batch.batchId, {
      onSuccess: (res) => setIngestResult({ batchId: batch.batchId, result: res }),
      onError: (e) => setBatchProblem(friendly(e, t.con_sched_pull_fail)),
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
          text: fill(t.con_sched_recon_msg, {rejected: String(res.rejected), exceptions: String(res.exceptions)}),
        })
      },
      onError: (e) => setBatchProblem(friendly(e, t.con_sched_recon_fail)),
    })
  }

  // Post an authorised reversal batch to the ledger: the money goes back,
  // and the batch ends reconciled. Posting is idempotent server-side, so a
  // retry after a dropped connection returns nothing twice.
  const doPostReversal = () => {
    if (!batch || !mayBuild || !isReversal || postReversal.isPending) return
    setBatchProblem(null)
    setBatchResult(null)
    postReversal.mutate(batch.batchId, {
      onSuccess: (posted) => {
        if (posted.status === 'reconciled') setReconciledBatchId(batch.batchId)
        setBatchResult({
          batchId: batch.batchId,
          text: fill(t.con_sched_rev_posted_msg, {amount: nairaExact(posted.totalAmountMinor), members: String(posted.lineCount)}),
        })
      },
      onError: (e) => setBatchProblem(friendly(e, t.con_sched_rev_post_fail)),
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
      setBatchProblem(friendly(e, t.con_sched_instr_dl_fail))
    }
  }

  const registerTotal = register?.mandates.reduce((sum, m) => sum + m.contributionMinor, 0) ?? 0
  const steps = ['draft', 'authorised', 'submitted', 'remitted', 'reconciled'] as const
  const stepIndex = status === null ? -1 : steps.indexOf(status)

  // Why a button cannot run, in words on the screen — not only in a hover
  // tip. A button that silently does nothing reads as broken.
  const authoriseReason = builtByMe
    ? t.con_sched_gate_maker
    : status !== 'draft'
      ? fill(t.con_sched_gate_draft, {status: batchStatusLabel(status, t)})
      : null
  const submitReason = isReversal
    ? t.con_sched_gate_reversal
    : status !== 'authorised'
      ? status === 'submitted' || status === 'remitted' || status === 'reconciled'
        ? t.con_sched_gate_submitted
        : fill(t.con_sched_gate_auth, {status: batchStatusLabel(status, t)})
      : null
  const reconcileReason =
    status !== 'remitted'
      ? fill(t.con_sched_gate_return, {status: batchStatusLabel(status, t)})
      : null
  const postReason = isReversal
    ? status !== 'authorised'
      ? fill(t.con_sched_rev_post_reason, {status: batchStatusLabel(status, t)})
      : null
    : null

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>{t.con_sched_panel_kicker}</Kicker>
      <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{t.con_sched_panel_steps}</div>
      <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
        {t.con_sched_panel_explainer}
      </div>

      {/* Step 1 — the register, for the working MDA. The MDA is picked in
          the sidebar (change 20): this panel keeps no dropdown of its own,
          so there is one picker and one working MDA everywhere. A role
          that cannot build still reads the register below. */}
      <Kicker size={9.5} style={{ marginTop: 18 }}>{t.con_sched_step1}</Kicker>
      <div style={{ fontSize: 14, fontWeight: 600, marginTop: 10 }}>{mda || t.loading}</div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 2 }}>
        {t.con_sched_working_mda_note}
      </div>
      {register === undefined && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>{t.con_sched_loading_register}</div>
      )}
      {register !== undefined && register.mandates.length === 0 && (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          {t.con_sched_no_mandates}
        </div>
      )}
      {register !== undefined && register.mandates.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: 18, marginTop: 9, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{register.mandates.length.toLocaleString('en-NG')}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_active_mandates}</div>
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(registerTotal)}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_per_month}</div>
            </div>
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
            {t.con_sched_optin_note}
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
      <Kicker size={9.5} style={{ marginTop: 20 }}>{t.con_sched_step2}</Kicker>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10, alignItems: 'end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut }}>
          {t.con_sched_payroll_month}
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
            {mda || t.loading}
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
          {build.isPending && <Spinner size={16} color={C.surface} />}{build.isPending ? t.con_sched_building : t.con_sched_build_batch_btn}
        </button>
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
        {t.con_sched_build_note}
      </div>
        </>
      )}

      {/* Steps 3–6 — the batch itself. */}
      {selectedBatchId !== null && batch === null && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 16 }}>{t.con_sched_loading_batch}</div>
      )}
      {batch !== null && (
        <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${C.line7}` }}>
          {/* The batch this panel acts on, named in full at the top — month,
              ministry, amount and status — so no button below can be pressed
              while looking at another month's batch. */}
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              {periodLabel(batch.payrollMonth)} · {batch.mda} · {naira(batch.totalAmountMinor)}
              {batch.batchType === 'reversal' ? t.con_sched_reversal_suffix : ''}
            </div>
            <span
              style={{
                fontSize: 12, fontWeight: 600, color: C.gd, background: C.gTint,
                border: `1px solid ${C.gBorder}`, borderRadius: 99, padding: '3px 10px',
              }}
            >
              {batchStatusLabel(badgeStatus, t)}
            </span>
          </div>
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 4 }}>
            {fill(t.con_sched_acting, {n: batch.lineCount.toLocaleString('en-NG')})}
            {batch.reversalOf ? fill(t.con_sched_reverses, {id: batch.reversalOf.slice(0, 8)}) : ''}.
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
                {i + 1}. {batchStatusLabel(step, t)}
              </span>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{batch.lineCount.toLocaleString('en-NG')}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_lines_label}</div>
            </div>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(batch.totalAmountMinor)}</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_total_instr}</div>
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
            {t.con_sched_line_note}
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
              {authorise.isPending && <Spinner size={15} color={C.surface} />}{authorise.isPending ? t.con_sched_authorising : t.con_sched_authorise}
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
              {submit.isPending && <Spinner size={15} color={C.surface} />}{submit.isPending ? t.con_sched_sending : t.con_sched_send_instr}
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
              {reconcile.isPending && <Spinner size={15} color={C.surface} />}{reconcile.isPending ? t.con_sched_reconciling_btn : t.con_sched_reconcile}
            </button>
            )}
            {mayBuild && isReversal && (
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ height: 46, gap: 8 }}
              disabled={status !== 'authorised' || postReversal.isPending}
              title={postReason ?? undefined}
              onClick={doPostReversal}
            >
              <Icon name="ph ph-arrow-counter-clockwise" size={16} />
              {postReversal.isPending && <Spinner size={15} color={C.surface} />}{postReversal.isPending ? t.con_sched_rev_posting : t.con_sched_rev_post}
            </button>
            )}
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              onClick={() => void downloadInstruction()}
            >
              <Icon name="ph ph-download-simple" size={16} />
              {t.con_sched_instr_csv}
            </button>
          </div>
          {(mayBuild || mayAuthorise) && (
            <div style={{ fontSize: 12.5, lineHeight: 1.6, color: C.mut, marginTop: 8 }}>
              {mayAuthorise && authoriseReason && <div>{t.con_sched_reason_auth} {authoriseReason}</div>}
              {mayBuild && submitReason && <div>{t.con_sched_reason_send} {submitReason}</div>}
              {mayBuild && reconcileReason && <div>{t.con_sched_reason_recon} {reconcileReason}</div>}
              {mayBuild && isReversal && postReason && <div>{t.con_sched_reason_post} {postReason}</div>}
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
            {t.con_sched_action_note}
          </div>
          )}

          {mayBuild && (
            <>
          <Kicker size={9.5} style={{ marginTop: 18 }}>{t.con_sched_step5}</Kicker>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            {t.con_sched_step5_explainer}
          </div>
          <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 6, wordBreak: 'break-all' }}>
            {t.con_sched_batch_uuid} {batch.batchId}
          </Mono>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              disabled={status !== 'submitted' || exchangeReturn.isPending}
              title={
                status !== 'submitted'
                  ? fill(t.con_sched_step5_disabled, {status: batchStatusLabel(status, t)})
                  : undefined
              }
              onClick={doReceiveExchange}
            >
              <Icon name="ph ph-arrows-left-right" size={16} />
              {exchangeReturn.isPending && <Spinner size={15} color={C.surface} />}{exchangeReturn.isPending ? t.loading : t.con_sched_load_return}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              onClick={() => go('remit')}
            >
              <Icon name="ph ph-upload-simple" size={16} />
              {t.con_sched_upload_return}
            </button>
          </div>
          {status !== 'submitted' && (
            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
              {fill(t.con_sched_load_return_line, {reason: status === 'draft' || status === 'authorised' ? t.con_sched_load_reason_sent : status === 'remitted' || status === 'reconciled' ? t.con_sched_load_reason_in : fill(t.con_sched_load_reason_status, {status: batchStatusLabel(status, t)})})}
            </div>
          )}
          {ingestResult !== null && ingestResult.batchId === batch.batchId && (
            <div
              role="status"
              style={{ marginTop: 12, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>
                {ingestResultBanner(ingestResult.result, t)}
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
                {t.con_sched_matched_note}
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
  const t = useT()
  const latest = batches[0]
  if (!latest) return null
  const previous = batches.find((b) => b.payrollMonth < latest.payrollMonth)
  const memberDelta = previous ? latest.lineCount - previous.lineCount : null
  const totalDelta = previous ? latest.totalAmountMinor - previous.totalAmountMinor : null
  const delta = (n: number | null, noun: string) => {
    if (n === null || n === 0) return null
    return fill(t.con_sched_latest_diff, {sign: n > 0 ? '+' : '', n: n.toLocaleString('en-NG'), noun, month: previous ? monthName(previous.payrollMonth) : ''})
  }

  return (
    <div
      style={{
        marginTop: 16, padding: '13px 14px', border: `1px solid ${C.line}`,
        borderRadius: 11, background: C.white,
      }}
    >
      <Kicker size={9.5}>{fill(t.con_sched_last_batch, {period: periodLabel(latest.payrollMonth)})}</Kicker>
      <div style={{ display: 'flex', gap: 18, marginTop: 9, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{latest.lineCount.toLocaleString('en-NG')}</div>
          <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_latest_members}</div>
        </div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 700 }}>{naira(latest.totalAmountMinor)}</div>
          <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{t.con_sched_latest_total}</div>
        </div>
      </div>
      {(memberDelta !== null || totalDelta !== null) && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 8 }}>
          {[delta(memberDelta, t.con_sched_latest_members), delta(totalDelta === null ? null : Math.round(totalDelta / 100), t.con_sched_latest_naira)]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
        {latest.batchType === 'reversal' ? t.con_sched_reversal_batch : t.con_sched_deduction_batch} · {batchStatusLabel(latest.status, t)}
        {latest.submittedAt ? fill(t.con_sched_latest_sent, {date: dayFirst(latest.submittedAt)}) : ''}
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
  const t = useT()
  return (
    <div
      style={{
        marginTop: 12, padding: '12px 13px', border: `1px solid ${C.line}`,
        borderRadius: 10, background: C.white,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 600 }}>
        {fill(t.con_sched_rows_ready, {n: parsed.rows.length.toLocaleString('en-NG')})}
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
          {fill(t.con_sched_unreadable, {n: String(parsed.problems.length), line: String(parsed.problems[0].line), reason: parsed.problems[0].reason, more: parsed.problems.length > 1 ? fill(t.con_sched_unreadable_more, {m: String(parsed.problems.length - 1)}) : '.'})}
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
  const t = useT()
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
      setProblem(friendly(e, t.con_sched_file_dl_fail))
    }
  }

  const data = rollFile.data
  if (!data) return null

  if (data.error) {
    return (
      <div style={{ marginTop: 10 }}>
        <Problem message={t.con_sched_signed_fail} />
      </div>
    )
  }

  // Neither a key nor an error: the step has not run yet. The hook is polling.
  if (!data.objectKey) {
    return (
      <div style={{ fontSize: 12.5, color: C.mut, marginTop: 10 }}>{t.con_sched_writing_signed}</div>
    )
  }

  return (
    <div
      style={{
        marginTop: 10, padding: '12px 13px', borderRadius: 10,
        border: `1px solid ${C.line}`, background: C.white,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 600, color: C.ink }}>{t.con_sched_signed_record}</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
        {t.con_sched_signed_note}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        <button type="button" onClick={() => save('download')} style={saveButton}>
          <Icon name="ph ph-download-simple" size={14} /> {t.con_sched_download}
        </button>
        <button type="button" onClick={() => save('signature')} style={saveButton}>
          {t.con_sched_signature}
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
  const t = useT()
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
          {done ? t.con_sched_loaded : <LoadingLine />}
        </span>
        <Mono size={12} color={C.mut}>
          {fill(t.con_sched_progress_of, {loaded: batch.loadedCount.toLocaleString('en-NG'), staged: batch.stagedCount.toLocaleString('en-NG')})}
        </Mono>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: C.line8, marginTop: 9, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, background: C.g, transition: 'width .3s' }} />
      </div>
      {done && rejected > 0 && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.ochre, marginTop: 8 }}>
          {fill(t.con_sched_unmatched_rows, {n: rejected.toLocaleString('en-NG')})}
        </div>
      )}
      {batch.failure && <Problem message={batch.failure} />}
    </div>
  )
}
