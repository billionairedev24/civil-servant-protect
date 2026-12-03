import { friendly } from '../../../api/problems'
import { useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { BatchStatusChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { FORMAT_NOTES } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import { useAuthoriseBatch, useBuildBatch, useIngestRemittance, useMandateRegister, usePayrollBatch, usePayrollBatches, useReconcileBatch, useRollFile, useScheduleBatch, useSponsorDashboard, useSubmitBatch, useUploadSchedule } from '../../../api/queries'
import { dayFirst, monthName, naira, periodLabel, useLive } from '../../../api/live'
import { downloadCsv, parseSchedule, type ParseResult } from '../../../api/csv'
import type { BatchDetail, BatchLineView, BatchView, IngestResult, MandateRegisterLine, ScheduleBatch } from '../../../api/types'
import { useApi } from '../../../api/provider'

/**
 * The monthly deduction schedule — the thing this whole product exists to send.
 *
 * It leaves as a file and arrives on someone's desk. There is no live endpoint
 * anywhere in this rail, and that single fact shapes every timeline in the app.
 */
export function ConsoleSchedule() {
  const { profile, format, set } = useConsole()
  const { can } = useAuth()
  const { data: dash } = useLive(useSponsorDashboard())
  /* The batch history, for the STEP 1 figures and the history below. Read
     before the early return, like the dashboard: the sponsor id is not a
     server-issued id until the dashboard has loaded, and the hook stays
     disabled until it is one. */
  const { data: batchList } = useLive(usePayrollBatches(dash?.sponsor.id ?? ''))
  /*
   * Every hook above the early return. The ref, the four state cells and the
   * two schedule hooks used to sit below it, so the loading render called
   * fewer hooks than the loaded render and React threw "rendered more hooks
   * than during the previous render" the moment the dashboard arrived — the
   * whole tree unmounted and the schedule screen went blank. The upload
   * mutation fires only on click, the batch query stays disabled until a
   * batch exists, and the form state starts empty, so calling them before
   * the dashboard loads changes nothing but the hook order.
   */
  const file = useRef<HTMLInputElement>(null)
  const [parsed, setParsed] = useState<ParseResult | null>(null)
  const [filename, setFilename] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [batchId, setBatchId] = useState<string | null>(null)

  const upload = useUploadSchedule(dash?.sponsor.id ?? '')
  const batch = useScheduleBatch(dash?.sponsor.id ?? '', batchId)

  /* The payroll batch panel, below. Its hooks live here, above the early
     return, for the same reason as the ones above: the panel renders only
     once the dashboard has loaded, and a hook called after that return would
     change the count between renders. The month and MDA default to the demo
     batch — December 2026, Federal Ministry of Works. */
  const [month, setMonth] = useState('2026-12')
  const [mda, setMda] = useState('Federal Ministry of Works')
  const [pickedBatchId, setPickedBatchId] = useState<string | null>(null)
  const [batchProblem, setBatchProblem] = useState<string | null>(null)
  // The newest batch is the one being worked, until the officer picks another
  // from the history below — a batch built a minute ago should not need
  // finding in a list to be authorised.
  const selectedBatchId = pickedBatchId ?? batchList?.batches[0]?.batchId ?? null
  const { data: batchDetail } = useLive(usePayrollBatch(dash?.sponsor.id ?? '', selectedBatchId))
  const { data: register } = useLive(useMandateRegister(dash?.sponsor.id ?? '', mda))
  const build = useBuildBatch(dash?.sponsor.id ?? '')
  const authorise = useAuthoriseBatch(dash?.sponsor.id ?? '')
  const submit = useSubmitBatch(dash?.sponsor.id ?? '')
  const ingest = useIngestRemittance(dash?.sponsor.id ?? '')
  const reconcile = useReconcileBatch(dash?.sponsor.id ?? '')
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

  /* Parsed here rather than posted as a file, because the officer should see
     what we read before eight thousand salaries are changed by it — which
     columns were used, how many rows, and which lines we could not read. */
  const choose = async (chosen: File) => {
    setProblem(null)
    setParsed(null)
    setBatchId(null)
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
      { onSuccess: (result) => setBatchId(result.batchId) },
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
            Choose the schedule file for next month's payroll run. What it holds — members, totals, changes — is read from the file itself, before anything is sent.
          </div>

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

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ width: '100%', height: 46, gap: 8 }}
              disabled={!maySend || !parsed || upload.isPending}
              title={maySend ? undefined : 'Your role cannot send a schedule.'}
              onClick={send}
            >
              <Icon name="ph ph-paper-plane-tilt" size={17} />
              {upload.isPending ? 'Sending…' : `Send to ${profile.destShort}`}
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
      <PayrollBatchPanel
        sponsorId={dash.sponsor.id}
        month={month}
        setMonth={setMonth}
        mda={mda}
        setMda={setMda}
        register={register}
        selectedBatchId={selectedBatchId}
        onSelectBatch={setPickedBatchId}
        detail={batchDetail}
        build={build}
        authorise={authorise}
        submit={submit}
        ingest={ingest}
        reconcile={reconcile}
        batchProblem={batchProblem}
        setBatchProblem={setBatchProblem}
      />

      {/* What went out and what came back, month by month. Newest first, from
          the payroll batch history — a batch that was remitted or reconciled is
          the record of what the payroll office did with it. A schedule file
          sent above is a separate load and does not appear here: its progress
          shows beside the send button, and its signed record below it.
          Nothing renders until the history has answered: an empty list and a
          loading list are not the same thing, and "no batches yet" must not
          flash on a sponsor that has them. */}
      {/* Batches by status — the chart owns its role gate, so a role without
          SPONSOR_READ sees nothing here and no query fires. */}
      <div style={{ marginTop: 14 }}>
        <BatchStatusChart sponsorId={dash.sponsor.id} />
      </div>

      <BatchHistory batches={batchList?.batches} onSelectBatch={setPickedBatchId} selectedBatchId={selectedBatchId} />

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
 * instruction. Each button is gated twice — by the role that may press it, and
 * by the status the batch must be in — so a button that cannot work is greyed
 * out with the reason, rather than offered and refused.
 */
function PayrollBatchPanel(props: {
  sponsorId: string
  month: string
  setMonth: (month: string) => void
  mda: string
  setMda: (mda: string) => void
  register: { mandates: MandateRegisterLine[] } | undefined
  selectedBatchId: string | null
  onSelectBatch: (batchId: string) => void
  detail: BatchDetail | undefined
  build: ReturnType<typeof useBuildBatch>
  authorise: ReturnType<typeof useAuthoriseBatch>
  submit: ReturnType<typeof useSubmitBatch>
  ingest: ReturnType<typeof useIngestRemittance>
  reconcile: ReturnType<typeof useReconcileBatch>
  batchProblem: string | null
  setBatchProblem: (problem: string | null) => void
}) {
  const { can, session } = useAuth()
  const { api } = useApi()
  const { sponsorId, month, setMonth, mda, setMda, register, selectedBatchId, onSelectBatch, detail, build, authorise, submit, ingest, reconcile, batchProblem, setBatchProblem } = props
  const remittanceFile = useRef<HTMLInputElement>(null)
  const [remittanceName, setRemittanceName] = useState('')
  const [ingestResult, setIngestResult] = useState<IngestResult | null>(null)

  const mayBuild = can('BATCH_BUILD')
  const mayAuthorise = can('BATCH_AUTHORISE')
  const batch = detail?.batch ?? null
  const status = batch?.status ?? null
  // Maker–checker is a person, not a role: Musa holds BATCH_BUILD as well as
  // BATCH_AUTHORISE, so a role check alone would offer him the button on a
  // batch he built — and the server would refuse him. The batch names its maker.
  const builtByMe = batch !== null && session?.userId != null && batch.createdBy === session.userId

  const buildBatch = () => {
    if (!mayBuild || build.isPending) return
    setBatchProblem(null)
    setIngestResult(null)
    build.mutate(
      { payrollMonth: `${month}-01`, mda: mda.trim() },
      {
        onSuccess: (built) => onSelectBatch(built.batchId),
        onError: (e) => setBatchProblem(friendly(e, 'That batch could not be built.')),
      },
    )
  }

  const doAuthorise = () => {
    if (!batch || !mayAuthorise || authorise.isPending) return
    setBatchProblem(null)
    authorise.mutate(batch.batchId, {
      onError: (e) => setBatchProblem(friendly(e, 'That batch could not be authorised.')),
    })
  }

  const doSubmit = () => {
    if (!batch || !mayBuild || submit.isPending) return
    setBatchProblem(null)
    submit.mutate(batch.batchId, {
      onError: (e) => setBatchProblem(friendly(e, 'That batch could not be submitted.')),
    })
  }

  const doReconcile = () => {
    if (!batch || !mayBuild || reconcile.isPending) return
    setBatchProblem(null)
    reconcile.mutate(batch.batchId, {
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

  const chooseRemittance = async (chosen: File) => {
    if (!batch) return
    setBatchProblem(null)
    setIngestResult(null)
    setRemittanceName(chosen.name)
    try {
      const csv = await chosen.text()
      ingest.mutate(
        { batchId: batch.batchId, csv },
        {
          onSuccess: (result) => setIngestResult(result),
          onError: (e) => setBatchProblem(friendly(e, 'That remittance was refused.')),
        },
      )
    } catch (e) {
      setBatchProblem(friendly(e, 'That file could not be read.'))
    }
  }

  const registerTotal = register?.mandates.reduce((sum, m) => sum + m.contributionMinor, 0) ?? 0
  const steps = ['draft', 'authorised', 'submitted', 'remitted', 'reconciled'] as const
  const stepIndex = status === null ? -1 : steps.indexOf(status)

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>MONTHLY PAYROLL BATCH · MAKER–CHECKER</Kicker>
      <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>Build, authorise, submit, reconcile</div>
      <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
        One batch per MDA per month, built from the mandate register below. A maker builds it, a different checker authorises it, it is submitted to IPPIS, and the ledger is posted from the remittance file that comes back — never from the instruction. Re-posting the same remittance changes nothing.
      </div>

      {/* Step 1 — the register. */}
      <Kicker size={9.5} style={{ marginTop: 18 }}>STEP 1 · MANDATE REGISTER</Kicker>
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

      {/* Step 2 — build. */}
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
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut, flex: 1, minWidth: 220 }}>
          MDA
          <input
            type="text"
            value={mda}
            onChange={(e) => setMda(e.target.value)}
            style={{ height: 42, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: C.white, color: C.ink }}
          />
        </label>
        <button
          type="button"
          className="btn btn-md btn-primary"
          style={{ height: 46, gap: 8 }}
          disabled={!mayBuild || !month || !mda.trim() || build.isPending}
          title={mayBuild ? undefined : 'Your role cannot build a batch.'}
          onClick={buildBatch}
        >
          <Icon name="ph ph-rows" size={16} />
          {build.isPending ? 'Building…' : 'Build batch'}
        </button>
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
        Built once per month and MDA — a second build for the same month is refused, so the same members are never deducted twice. If any active mandate lacks payroll-deduction consent, the whole build is refused rather than leaving that member out silently.
      </div>

      {/* Steps 3–6 — the batch itself. */}
      {selectedBatchId !== null && batch === null && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 16 }}>Loading the batch…</div>
      )}
      {batch !== null && (
        <div style={{ marginTop: 20, paddingTop: 16, borderTop: `1px solid ${C.line7}` }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              {periodLabel(batch.payrollMonth)} · {batch.mda}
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

          {/* Steps 3–6 — the actions, each gated by role and by status. */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ height: 46, gap: 8 }}
              disabled={!mayAuthorise || status !== 'draft' || builtByMe || authorise.isPending}
              title={
                !mayAuthorise
                  ? 'Your role cannot authorise a batch — only an approver can.'
                  : builtByMe
                    ? 'You built this batch — the checker must be someone else.'
                    : status !== 'draft'
                      ? `Only a draft batch can be authorised — this one is ${status}.`
                      : undefined
              }
              onClick={doAuthorise}
            >
              <Icon name="ph ph-check-circle" size={16} />
              {authorise.isPending ? 'Authorising…' : 'Authorise'}
            </button>
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              disabled={!mayBuild || status !== 'authorised' || submit.isPending}
              title={
                !mayBuild
                  ? 'Your role cannot submit a batch.'
                  : status !== 'authorised'
                    ? `Only an authorised batch can be submitted — this one is ${status}.`
                    : undefined
              }
              onClick={doSubmit}
            >
              <Icon name="ph ph-paper-plane-tilt" size={16} />
              {submit.isPending ? 'Submitting…' : 'Submit to IPPIS'}
            </button>
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              disabled={!mayBuild || status !== 'remitted' || reconcile.isPending}
              title={
                !mayBuild
                  ? 'Your role cannot reconcile a batch.'
                  : status !== 'remitted'
                    ? `Only a batch with an ingested remittance can be reconciled — this one is ${status}.`
                    : undefined
              }
              onClick={doReconcile}
            >
              <Icon name="ph ph-scales" size={16} />
              {reconcile.isPending ? 'Reconciling…' : 'Reconcile'}
            </button>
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
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
            Authorise is the checker's half — the officer who built this batch can never be the one who authorises it, whatever their role. Submit sends the instruction file to IPPIS; reconcile closes the batch and rejects any line the remittance never mentioned.
          </div>

          {/* Step 5 — the remittance file. */}
          <Kicker size={9.5} style={{ marginTop: 18 }}>STEP 5 · REMITTANCE FILE</Kicker>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            Upload the remittance CSV that came back from IPPIS. Its <Mono size={11.5}>batch_id</Mono> column must be this batch's UUID —
            the server refuses a file for any other batch rather than applying it to the wrong members. The demo fixture
            <Mono size={11.5}> remittance.csv </Mono> carries <Mono size={11.5}>BATCH-2026-12-WKS-001</Mono>: replace that value on every row with the
            batch UUID above before uploading.
          </div>
          <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 6, wordBreak: 'break-all' }}>
            this batch: {batch.batchId}
          </Mono>
          <input
            ref={remittanceFile}
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose a remittance file"
            onChange={(e) => {
              const chosen = e.target.files?.[0]
              if (chosen) void chooseRemittance(chosen)
            }}
            style={{ display: 'none' }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 46, fontSize: 14, gap: 8, marginTop: 10 }}
            disabled={!mayBuild || status !== 'submitted' || ingest.isPending}
            title={
              !mayBuild
                ? 'Your role cannot ingest a remittance.'
                : status !== 'submitted'
                  ? `A remittance is ingested once the batch is submitted — this one is ${status}.`
                  : undefined
            }
            onClick={() => remittanceFile.current?.click()}
          >
            <Icon name="ph ph-upload-simple" size={16} />
            {ingest.isPending ? 'Ingesting…' : remittanceName || 'Upload remittance CSV'}
          </button>
          {ingestResult !== null && (
            <div
              role="status"
              style={{ marginTop: 12, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>
                Remittance posted — {ingestResult.posted} matched · {ingestResult.partial} partial · {ingestResult.rejected} rejected · {ingestResult.exceptions} exception(s)
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
                Posted from the remittance, never from the instruction. A partial line posted what arrived; a rejected line posted nothing. Re-uploading the same file changes nothing.
              </div>
            </div>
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

/** Every payroll batch, newest month first, with what came back for each one.
 *
 * A row is picked, not just read: picking one opens it in the batch panel above,
 * where it is authorised, submitted, and reconciled. Schedule files sent above
 * are a separate load and never appear here — that is the panel's own note, and
 * this list is deduction batches only. */
function BatchHistory({ batches, onSelectBatch, selectedBatchId }: {
  batches: BatchView[] | undefined
  onSelectBatch: (batchId: string) => void
  selectedBatchId: string | null
}) {
  if (batches === undefined) return null
  if (batches.length === 0) {
    return (
      <Panel pad={18} style={{ marginTop: 14 }}>
        <Kicker size={9.5}>PAYROLL BATCH HISTORY · DEDUCTION BATCHES</Kicker>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          No payroll batches yet. Build the month's batch in the panel above — a schedule file sent above is a separate load and does not appear here.
        </div>
      </Panel>
    )
  }
  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>PAYROLL BATCH HISTORY · DEDUCTION BATCHES</Kicker>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
        Pick a batch to open it in the panel above. Schedule files sent above are a separate load and do not appear here.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
        {batches.map((b) => (
          <button
            key={b.batchId}
            type="button"
            onClick={() => onSelectBatch(b.batchId)}
            title="Open this batch in the panel above"
            style={{
              display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
              padding: '12px 0', borderBottom: `1px solid ${C.line7}`,
              background: 'none', borderTop: 'none', borderLeft: 'none', borderRight: 'none',
              cursor: 'pointer', textAlign: 'left', width: '100%',
              outline: selectedBatchId === b.batchId ? `2px solid ${C.g}` : 'none',
              outlineOffset: -2, borderRadius: 6,
            }}
          >
            <div style={{ flex: 1, minWidth: 150 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {periodLabel(b.payrollMonth)} · {b.batchType === 'reversal' ? 'Reversal' : 'Deduction'}
              </div>
              <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                {b.mda}
                {b.reversalOf ? ` · reverses ${b.reversalOf.slice(0, 8)}…` : ''}
                {b.submittedAt ? ` · sent ${dayFirst(b.submittedAt)}` : ` · created ${dayFirst(b.createdAt)}`}
              </div>
            </div>
            <div style={{ minWidth: 90 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600 }}>{b.lineCount.toLocaleString('en-NG')} members</div>
              <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>{naira(b.totalAmountMinor)}</div>
            </div>
            <span
              style={{
                flex: 'none', fontSize: 12, fontWeight: 600, color: C.gd,
                background: C.gTint, border: `1px solid ${C.gBorder}`, borderRadius: 99, padding: '3px 10px',
              }}
            >
              {b.status}
            </span>
          </button>
        ))}
      </div>
    </Panel>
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
