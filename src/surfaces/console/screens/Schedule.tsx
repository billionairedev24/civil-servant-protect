import { friendly } from '../../../api/problems'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { Pagination } from '../../../components/Pagination'
import { BatchStatusChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { FORMAT_NOTES } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import {
  useAuthoriseBatch, useBuildBatch, useExchanges, useIngestRemittance,
  useMandateRegister, usePayrollBatch, usePayrollBatches, useReceiveExchangeReturn,
  useReconcileBatch, useRollFile, useScheduleBatch, useScheduleLoads,
  useSchemeDashboard, useSponsorDashboard, useSubmitBatch, useUploadSchedule,
} from '../../../api/queries'
import { dayFirst, monthName, naira, NotLive, periodLabel, useLive } from '../../../api/live'
import { downloadCsv, parseSchedule, type ParseResult } from '../../../api/csv'
import type {
  BatchDetail, BatchLineView, BatchView, DataExchange, IngestResult,
  MandateRegister, MandateRegisterLine, ScheduleBatch, ScheduleLoad, SchemeDashboard, SponsorSummary,
} from '../../../api/types'
import { useApi } from '../../../api/provider'

/**
 * The monthly deduction schedule — the thing this whole product exists to send.
 *
 * It leaves as a file and arrives on someone's desk. There is no live endpoint
 * anywhere in this rail, and that single fact shapes every timeline in the app.
 */
export function ConsoleSchedule() {
  const { profile, format, activeSponsorId, sponsors, isBackOffice, selectSponsor, set } = useConsole()
  const { can, session } = useAuth()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: scheme, failed: schemeFailed } = useLive(useSchemeDashboard())
  const isOps = session?.role === 'csp_admin'

  const mdaOptions = isOps
    ? (scheme?.sponsors.map((s) => s.sponsor.name) ?? [])
    : isBackOffice && sponsors.length > 0
      ? sponsors.map((s) => s.name)
      : (dash ? [dash.sponsor.name] : [])
  const [mdaChoice, setMdaChoice] = useState('')
  const selectedMda = mdaOptions.includes(mdaChoice) ? mdaChoice : (mdaOptions[0] ?? '')
  const oversightSponsorId = isOps
    ? (activeSponsorId || scheme?.sponsors.find((s) => s.sponsor.name === selectedMda)?.sponsor.id || '')
    : (dash?.sponsor.id ?? '')
  const { data: batchList, failed: batchesFailed } = useLive(usePayrollBatches(oversightSponsorId))
  const { data: exchangeList } = useLive(useExchanges(oversightSponsorId))
  const file = useRef<HTMLInputElement>(null)
  const [parsed, setParsed] = useState<ParseResult | null>(null)
  const [filename, setFilename] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [batchId, setBatchId] = useState<string | null>(null)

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
  }, [activeSponsorId])

  const selectMda = (mdaName: string) => {
    setMdaChoice(mdaName)
    setPickedBatchId(null)
    const found =
      scheme?.sponsors.find((s) => s.sponsor.name === mdaName)?.sponsor.id ??
      sponsors.find((s) => s.name === mdaName)?.id
    if (found) selectSponsor(found)
  }

  const mda = isOps ? selectedMda : (dash?.sponsor.name ?? '')
  const selectedBatchId = pickedBatchId ?? batchList?.batches[0]?.batchId ?? null
  const { data: batchDetail } = useLive(usePayrollBatch(oversightSponsorId, selectedBatchId))
  const { data: register } = useLive(useMandateRegister(oversightSponsorId, mda))
  const build = useBuildBatch(oversightSponsorId)
  const authorise = useAuthoriseBatch(oversightSponsorId)
  const submit = useSubmitBatch(oversightSponsorId)
  const ingest = useIngestRemittance(oversightSponsorId)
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
        mdaOptions={mdaOptions}
        selectedMda={selectedMda}
        onSelectMda={selectMda}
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
      <ScheduleHistory key={dash.sponsor.id} sponsorId={dash.sponsor.id} />
      <PayrollBatchPanel
        sponsorId={dash.sponsor.id}
        sponsors={sponsors}
        isBackOffice={isBackOffice}
        selectSponsor={selectSponsor}
        month={month}
        setMonth={setMonth}
        mdas={mdaOptions}
        mda={mda}
        setMda={selectMda}
        register={register}
        selectedBatchId={selectedBatchId}
        onSelectBatch={setPickedBatchId}
        detail={batchDetail}
        build={build}
        authorise={authorise}
        submit={submit}
        ingest={ingest}
        exchangeReturn={exchangeReturn}
        reconcile={reconcile}
        batchProblem={batchProblem}
        setBatchProblem={setBatchProblem}
      />

      <DataExchangeLog exchanges={exchangeList?.exchanges} mdaName={mda} />
      <div style={{ marginTop: 14 }}>
        <BatchStatusChart sponsorId={dash.sponsor.id} />
      </div>

      <BatchHistory batches={batchList?.batches} onSelectBatch={setPickedBatchId} selectedBatchId={selectedBatchId} />

    </>
  )
}

/**
 * Every schedule sent, newest first — the shared home for an upload.
 *
 * The upload answers with a batch to watch, but that reference lived only in
 * the uploader's session: send() keeps it in a useState, and the status query
 * only fires while that state is set. So a schedule Amina sent was invisible
 * to operations — and to the next shift — until this list existed. Each row
 * opens the load's progress and, once complete, its signed record, through
 * the same reads the uploader's own flow uses. Any role that may read this
 * sponsor may open any row; the list itself is polled, so a schedule sent
 * in another session appears here within a minute.
 */
function ScheduleHistory({ sponsorId }: { sponsorId: string }) {
  const { data: list, failed } = useLive(useScheduleLoads(sponsorId))
  const [pickedId, setPickedId] = useState<string | null>(null)
  const { data: load } = useLive(useScheduleBatch(sponsorId, pickedId))
  if (!sponsorId) return null
  const schedules = list?.schedules

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>SCHEDULE HISTORY · SENT SCHEDULES</Kicker>
      <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
        Every schedule sent for this sponsor, newest first — including one another officer sent. Pick one to see its load progress and signed record.
      </div>
      {schedules === undefined && !failed && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>Loading the history…</div>
      )}
      {failed && <NotLive what="This history" />}
      {schedules !== undefined && schedules.length === 0 && (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          No schedules sent yet. One appears here the moment an officer sends it — and stays here for every officer who may read this sponsor.
        </div>
      )}
      {schedules !== undefined && schedules.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
          {schedules.map((s: ScheduleLoad) => (
            <button
              key={s.batchId}
              type="button"
              onClick={() => setPickedId(s.batchId)}
              title="Open this schedule's load progress and signed record"
              style={{
                display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                padding: '12px 0', borderBottom: `1px solid ${C.line7}`,
                background: 'none', borderTop: 'none', borderLeft: 'none', borderRight: 'none',
                cursor: 'pointer', textAlign: 'left', width: '100%',
                outline: pickedId === s.batchId ? `2px solid ${C.g}` : 'none',
                outlineOffset: -2, borderRadius: 6,
              }}
            >
              <div style={{ flex: 1, minWidth: 150 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  {periodLabel(s.period)} · {s.filename ?? 'schedule.csv'}
                </div>
                <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                  {s.uploadedBy ? `sent by ${s.uploadedBy} · ` : ''}created {dayFirst(s.createdAt)}
                </div>
              </div>
              <div style={{ minWidth: 90 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>{s.rowCount.toLocaleString('en-NG')} rows</div>
                <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>
                  {s.loadedCount.toLocaleString('en-NG')} loaded of {s.stagedCount.toLocaleString('en-NG')}
                </div>
              </div>
              <span
                style={{
                  flex: 'none', fontSize: 12, fontWeight: 600,
                  color: s.state === 'failed' ? C.clay : C.gd,
                  background: s.state === 'failed' ? C.clayBg : C.gTint,
                  border: `1px solid ${s.state === 'failed' ? C.clayBorder2 : C.gBorder}`,
                  borderRadius: 99, padding: '3px 10px',
                }}
              >
                {s.state}
              </span>
            </button>
          ))}
        </div>
      )}

      {pickedId !== null && load === undefined && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 16 }}>Loading the schedule…</div>
      )}
      {load && <BatchProgress batch={load} />}
      {load?.state === 'complete' && pickedId && (
        <RollFilePanel sponsorId={sponsorId} batchId={pickedId} />
      )}
    </Panel>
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
  mdaOptions: string[]
  selectedMda: string
  onSelectMda: (mda: string) => void
  batches: BatchView[] | undefined
  batchesFailed: boolean
  selectedBatchId: string | null
  onSelectBatch: (batchId: string) => void
  detail: BatchDetail | undefined
  register: MandateRegister | undefined
  sponsorId: string
}) {
  const { api } = useApi()
  const { scheme, mdaOptions, selectedMda, onSelectMda, batches, batchesFailed, selectedBatchId, onSelectBatch, detail, register, sponsorId } = props
  const [instructionProblem, setInstructionProblem] = useState<string | null>(null)
  const inspected = scheme.sponsors.find((s) => s.sponsor.name === selectedMda) ?? null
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
        <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>One MDA at a time</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
          Pick the MDA to inspect — its batches, its mandate register, its instruction file. The list is every sponsor in the scheme, from the operations dashboard.
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut, marginTop: 14, maxWidth: 420 }}>
          MDA
          <select
            value={selectedMda}
            onChange={(e) => onSelectMda(e.target.value)}
            style={{ height: 46, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: C.white, color: C.ink }}
          >
            {mdaOptions.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>

        {inspected === null && (
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
            No sponsors in the scheme yet.
          </div>
        )}
        {inspected !== null && (
          <>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
              {inspected.cycle
                ? `${periodLabel(inspected.cycle.period)} cycle, ${inspected.cycle.state} · ${inspected.cycle.scheduledCount.toLocaleString('en-NG')} scheduled · ${naira(inspected.cycle.scheduledMinor)}${inspected.cycle.sentAt ? ` · sent ${dayFirst(inspected.cycle.sentAt)}` : ''}${inspected.cycle.returnedAt ? ` · return file received ${dayFirst(inspected.cycle.returnedAt)}` : ''}`
                : 'No cycle has been sent yet for this MDA.'}
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
              {inspected.exceptions.open} exception(s) open of {inspected.exceptions.total}
              {Object.entries(inspected.exceptions.byKind).map(([kind, count]) => ` · ${kind}: ${count}`).join('')}
            </div>

            <div style={{ marginTop: 14 }}>
              <BatchStatusChart sponsorId={sponsorId} />
            </div>

            <Kicker size={9.5} style={{ marginTop: 20 }}>PAYROLL BATCHES · READ-ONLY</Kicker>
            {batches === undefined && !batchesFailed && (
              <div style={{ fontSize: 13, color: C.mut, marginTop: 8 }}>Loading the batches…</div>
            )}
            {batchesFailed && <NotLive what="This sponsor's batches" />}
            {batches !== undefined && batches.length === 0 && (
              <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
                No payroll batches yet for this MDA. A batch appears here once the sponsor's officers build one — operations does not build them.
              </div>
            )}
            {batches !== undefined && batches.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
                {batches.map((b) => (
                  <button
                    key={b.batchId}
                    type="button"
                    onClick={() => onSelectBatch(b.batchId)}
                    title="Open this batch below"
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
            )}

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

      {/* Keyed by sponsor: a picked schedule belongs to one MDA, and the
          status endpoint loads by batch id alone — remounting on an MDA
          change drops the pick rather than opening the last MDA's load
          under the new one. */}
      <ScheduleHistory key={sponsorId} sponsorId={sponsorId} />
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
  sponsors: SponsorSummary[]
  isBackOffice: boolean
  selectSponsor: (id: string) => void
  month: string
  setMonth: (month: string) => void
  mdas: string[]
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
  exchangeReturn: ReturnType<typeof useReceiveExchangeReturn>
  reconcile: ReturnType<typeof useReconcileBatch>
  batchProblem: string | null
  setBatchProblem: (problem: string | null) => void
}) {
  const { can, session } = useAuth()
  const { api } = useApi()
  const {
    sponsorId, sponsors, isBackOffice, selectSponsor,
    month, setMonth, mdas, mda, setMda, register, selectedBatchId, onSelectBatch, detail,
    build, authorise, submit, ingest, exchangeReturn, reconcile, batchProblem, setBatchProblem,
  } = props
  const remittanceFile = useRef<HTMLInputElement>(null)
  const [remittanceName, setRemittanceName] = useState('')
  const [ingestResult, setIngestResult] = useState<IngestResult | null>(null)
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
    setIngestResult(null)
    build.mutate(
      { payrollMonth: `${month}-01`, mda },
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

  const doReceiveExchange = () => {
    if (!batch || !mayBuild || exchangeReturn.isPending) return
    setBatchProblem(null)
    setIngestResult(null)
    exchangeReturn.mutate(batch.batchId, {
      onSuccess: (res) => setIngestResult(res),
      onError: (e) => setBatchProblem(friendly(e, 'Could not pull the IPPIS return extract.')),
    })
  }

  const doReconcile = () => {
    if (!batch || !mayBuild || reconcile.isPending) return
    setBatchProblem(null)
    reconcile.mutate(batch.batchId, {
      onSuccess: (res) => {
        if (res.status === 'reconciled') setReconciledBatchId(batch.batchId)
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

  const downloadSampleReturn = async () => {
    if (!batch || !api) return
    setBatchProblem(null)
    try {
      const csv = await api.sampleRemittanceCsv(sponsorId, batch.batchId)
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `ippis-return-${batch.payrollMonth.slice(0, 7)}.csv`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setBatchProblem(friendly(e, 'That return template could not be downloaded.'))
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

      {/* Step 1 — the register. The MDA picker lives here, with the register
          it selects: it is a read control, not a build control, so a role
          that cannot build still uses it to look at a register. */}
      <Kicker size={9.5} style={{ marginTop: 18 }}>STEP 1 · MANDATE REGISTER</Kicker>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut, marginTop: 10, maxWidth: 420 }}>
        MDA
        {/* A choice, not a typed name: the backend matches the MDA string
            exactly, so a typo showed an empty register and built a wrong
            batch. The options are the MDAs the session can see, from the
            API — one, for a sponsor officer; every sponsor in the scheme,
            for operations — so the list grows as MDAs are added. */}
        <select
          value={mda}
          onChange={(e) => setMda(e.target.value)}
          style={{ height: 42, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: C.white, color: C.ink }}
        >
          {mdas.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
      </label>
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
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 600, color: C.mut, flex: 1, minWidth: 220 }}>
          MDA
          {isBackOffice && sponsors.length > 0 ? (
            <select
              value={sponsorId}
              onChange={(e) => selectSponsor(e.target.value)}
              style={{ height: 42, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: C.white, color: C.ink, fontFamily: 'inherit' }}
            >
              {sponsors.map((s) => (
                <option key={s.id} value={s.id}>{s.name} ({s.railCode})</option>
              ))}
            </select>
          ) : mdas.length > 1 && setMda ? (
            <select
              value={mda}
              onChange={(e) => setMda(e.target.value)}
              style={{ height: 42, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: C.white, color: C.ink, fontFamily: 'inherit' }}
            >
              {mdas.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              readOnly
              value={mda}
              style={{ height: 42, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.line}`, fontSize: 14, background: '#FDFDFB', color: C.mut }}
            />
          )}
        </label>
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
              {badgeStatus}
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

          {/* Steps 3–6 — the actions. A role sees only the actions it may
              perform; within that, each button is gated by the status the
              batch must be in, and greyed out with the reason when the batch
              is not there yet. The maker≠checker disable on Authorise stays:
              it is a control, not a wall — the checker is a different person,
              and the button says so. */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
            {mayAuthorise && (
            <button
              type="button"
              className="btn btn-md btn-primary"
              style={{ height: 46, gap: 8 }}
              disabled={status !== 'draft' || builtByMe || authorise.isPending}
              title={
                builtByMe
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
            )}
            {mayBuild && (
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              disabled={status !== 'authorised' || submit.isPending}
              title={
                status !== 'authorised'
                  ? `Only an authorised batch can be submitted — this one is ${status}.`
                  : undefined
              }
              onClick={doSubmit}
            >
              <Icon name="ph ph-paper-plane-tilt" size={16} />
              {submit.isPending ? 'Submitting…' : 'Submit to IPPIS'}
            </button>
            )}
            {mayBuild && (
            <button
              type="button"
              className="btn btn-md btn-secondary"
              style={{ height: 46, gap: 8 }}
              disabled={status !== 'remitted' || reconcile.isPending}
              title={
                status !== 'remitted'
                  ? `Only a batch with an ingested remittance can be reconciled — this one is ${status}.`
                  : undefined
              }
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
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
            Authorise is the checker's half — the officer who built this batch can never be the one who authorises it, whatever their role. Submit sends the instruction file to IPPIS; reconcile closes the batch and rejects any line the remittance never mentioned.
          </div>
          )}

          {mayBuild && (
            <>
          <Kicker size={9.5} style={{ marginTop: 18 }}>STEP 5 · INBOUND REMITTANCE RETURN (MDA / IPPIS → CSP)</Kicker>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
            Once the batch is submitted outbound to IPPIS, receive the return remittance either directly through the IPPIS exchange feed or by uploading the return CSV stamped with this batch's UUID. The same upload is on the Remittances page, for the latest submitted batch.
          </div>
          <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 6, wordBreak: 'break-all' }}>
            batch UUID: {batch.batchId}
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
              {exchangeReturn.isPending ? 'Receiving…' : 'Receive from IPPIS exchange'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              disabled={status !== 'submitted' || ingest.isPending}
              title={
                status !== 'submitted'
                  ? `A remittance is ingested once the batch is submitted — this one is ${status}.`
                  : undefined
              }
              onClick={() => remittanceFile.current?.click()}
            >
              <Icon name="ph ph-upload-simple" size={16} />
              {ingest.isPending ? 'Ingesting…' : remittanceName || 'Upload return CSV'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              onClick={() => void downloadSampleReturn()}
            >
              <Icon name="ph ph-download-simple" size={16} />
              Sample return CSV
            </button>
          </div>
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

/** Every payroll batch, newest month first, with what came back for each one.
 *
 * A row is picked, not just read: picking one opens it in the batch panel above,
 * where it is authorised, submitted, and reconciled. Schedule files sent above
 * are a separate load and never appear here — that is the panel's own note, and
 * this list is deduction batches only. */
function DataExchangeLog({
  exchanges,
  mdaName,
}: {
  exchanges: DataExchange[] | undefined
  mdaName: string
}) {
  const [page, setPage] = useState(0)
  const pageSize = 6
  if (!exchanges) return null
  const totalPages = Math.max(1, Math.ceil(exchanges.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const slice = exchanges.slice(safePage * pageSize, (safePage + 1) * pageSize)

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>DATA EXCHANGE TRAIL · {mdaName.toUpperCase()}</Kicker>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
        Two-way movement between Civil Servant Protect and the MDA / IPPIS unit: outbound deduction instructions sent to payroll and inbound remittance returns credited to members.
      </div>
      {exchanges.length === 0 ? (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 12 }}>No file exchanges recorded yet for this ministry.</div>
      ) : (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', marginTop: 10 }}>
            {slice.map((ex, i) => {
              const inbound = ex.direction === 'inbound'
              return (
                <div
                  key={`${ex.id}-${ex.direction}-${i}`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
                    padding: '11px 0', borderBottom: `1px solid ${C.line7}`,
                  }}
                >
                  <span
                    style={{
                      flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 5,
                      padding: '4px 9px', borderRadius: 99, fontSize: 11, fontWeight: 700,
                      background: inbound ? C.gTint : C.ochreBg,
                      color: inbound ? C.gd : C.ochreInk,
                      border: `1px solid ${inbound ? C.gBorder : C.ochreBorder}`,
                    }}
                  >
                    <Icon name={inbound ? 'ph ph-arrow-down-left' : 'ph ph-arrow-up-right'} size={12} />
                    {ex.channel}
                  </span>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{periodLabel(ex.period)} · {ex.note}</div>
                    <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                      {dayFirst(ex.occurredAt)} · hash {ex.hashTotal.slice(0, 12)}…
                    </Mono>
                  </div>
                  <div style={{ flex: 'none', textAlign: 'right', minWidth: 110 }}>
                    <Mono size={12.5} weight={600}>{naira(ex.totalMinor)}</Mono>
                    <div style={{ fontSize: 11.5, color: C.faint }}>{ex.lineCount} lines · {ex.status}</div>
                  </div>
                </div>
              )
            })}
          </div>
          {exchanges.length > pageSize && (
            <Pagination page={safePage} pageSize={pageSize} total={exchanges.length} noun="exchanges" onPageChange={setPage} />
          )}
        </>
      )}
    </Panel>
  )
}

function BatchHistory({ batches, onSelectBatch, selectedBatchId }: {
  batches: BatchView[] | undefined
  onSelectBatch: (batchId: string) => void
  selectedBatchId: string | null
}) {
  const [page, setPage] = useState(0)
  const pageSize = 8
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
  const totalPages = Math.max(1, Math.ceil(batches.length / pageSize))
  const safePage = Math.min(page, totalPages - 1)
  const pagedBatches = batches.slice(safePage * pageSize, (safePage + 1) * pageSize)

  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>PAYROLL BATCH HISTORY · DEDUCTION BATCHES</Kicker>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 6 }}>
        Pick a batch to open it in the panel above. Schedule files sent above are a separate load and do not appear here.
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
        {pagedBatches.map((b) => (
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
      {batches.length > pageSize && (
        <Pagination page={safePage} pageSize={pageSize} total={batches.length} noun="batches" onPageChange={setPage} />
      )}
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
