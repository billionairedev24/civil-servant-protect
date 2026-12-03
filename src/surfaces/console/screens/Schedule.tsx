import { friendly } from '../../../api/problems'
import { useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { FORMAT_NOTES } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import { useRollFile, usePayrollBatches, useScheduleBatch, useSponsorDashboard, useUploadSchedule } from '../../../api/queries'
import { dayFirst, monthName, naira, periodLabel, useLive } from '../../../api/live'
import { parseSchedule, type ParseResult } from '../../../api/csv'
import type { BatchView, ScheduleBatch } from '../../../api/types'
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
              style={{ width: '100%', height: 50, gap: 8 }}
              disabled={!maySend || !parsed || upload.isPending}
              title={maySend ? undefined : 'Your role cannot send a schedule.'}
              onClick={send}
            >
              <Icon name="ph ph-paper-plane-tilt" size={17} />
              {upload.isPending ? 'Sending…' : `Send to ${profile.destShort}`}
            </button>
            <button type="button" className="btn btn-secondary" style={{ width: '100%', height: 46, fontSize: 14, gap: 8 }}>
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
          {/* Two-person control. An internal auditor asks about this first. */}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 10 }}>
            Sending needs a second approver — no single person can change what payroll deducts.
          </div>
        </Panel>
      </div>

      {/* What went out and what came back, month by month. Newest first, from
          the batch history — a batch that was remitted or reconciled is the
          record of what the payroll office did with it. Nothing renders until
          the history has answered: an empty list and a loading list are not
          the same thing, and "no batches yet" must not flash on a sponsor
          that has them. */}
      <BatchHistory batches={batchList?.batches} />

    </>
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

/** Every batch, newest month first, with what came back for each one. */
function BatchHistory({ batches }: { batches: BatchView[] | undefined }) {
  if (batches === undefined) return null
  if (batches.length === 0) {
    return (
      <Panel pad={18} style={{ marginTop: 14 }}>
        <Kicker size={9.5}>BATCH HISTORY</Kicker>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
          No batches yet. The first schedule sent will appear here, with what came back for it.
        </div>
      </Panel>
    )
  }
  return (
    <Panel pad={18} style={{ marginTop: 14 }}>
      <Kicker size={9.5}>BATCH HISTORY · WHAT WENT OUT AND WHAT CAME BACK</Kicker>
      <div style={{ display: 'flex', flexDirection: 'column', marginTop: 6 }}>
        {batches.map((b) => (
          <div
            key={b.batchId}
            style={{
              display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
              padding: '12px 0', borderBottom: `1px solid ${C.line7}`,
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
          </div>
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
