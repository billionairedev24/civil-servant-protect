import { useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { Pagination } from '../../../components/Pagination'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import { useAuth } from '../../../api/auth'
import { useApi } from '../../../api/provider'
import { friendly } from '../../../api/problems'
import {
  useIngestRemittance, usePayrollBatches, useReceiveExchangeReturn,
  useRemittances, useSponsorDashboard,
} from '../../../api/queries'
import { NotLive, dayFirst, naira, periodLabel, useLive } from '../../../api/live'
import type { IngestResult } from '../../../api/types'
import { ingestResultBanner } from './Schedule'
import { useT } from '../../../i18n'

/**
 * Remittances. One transfer covers thousands of members, so the credit alone
 * tells you nothing — it only becomes membership once matched to the return file.
 */
export function ConsoleRemit() {
  const t = useT()
  const { profile, activeSponsorId } = useConsole()
  const [page, setPage] = useState(0)
  const pageSize = 8
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: paid, failed } = useLive(useRemittances(dash?.sponsor.id ?? '', { limit: 24 }))
  const { can } = useAuth()
  const { api } = useApi()
  /*
   * The return file's upload lives here too, not only on the Schedule
   * page's Step 5: the batch waiting for a return is the latest submitted
   * deduction batch for this sponsor (a reversal batch takes no remittance,
   * hence the type filter). The list read is gated on the upload
   * permission, so a role that cannot upload never fires it — the same
   * pattern as the dashboard's drafts read. The ingest itself reuses the
   * Schedule Step 5 hooks and endpoints; nothing about the ingest is
   * re-implemented here.
   */
  const mayUpload = can('BATCH_BUILD')
  const sponsorId = dash?.sponsor.id ?? ''
  const { data: submitted } = useLive(usePayrollBatches(sponsorId, { status: 'submitted', type: 'deduction' }, mayUpload))
  const ingest = useIngestRemittance(sponsorId)
  const exchangeReturn = useReceiveExchangeReturn(sponsorId)
  const returnFile = useRef<HTMLInputElement>(null)
  const [returnFileName, setReturnFileName] = useState('')
  const [ingestResult, setIngestResult] = useState<IngestResult | null>(null)
  const [uploadProblem, setUploadProblem] = useState<string | null>(null)
  const awaitingBatch = submitted?.batches[0] ?? null
  if (!paid) {
    return (
      <>
        <PageTitle>Remittances and receipts</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_payments} /> : <PageSub>{t.loading}</PageSub>}
      </>
    )
  }

  /*
   * Only months a return actually arrived for: the endpoint lists one row
   * per cycle, including cycles whose file has not come back yet, and a
   * row with nothing received is not a payment — "Received ₦0 · 0.0%
   * allocated · ₦148,500 still unallocated" reads as money that arrived
   * and was never allocated, when nothing arrived at all.
   */
  const returned = paid.remittances.filter((r) => r.valueDate != null)
  const [latest, ...earlier] = returned
  const allocated =
    latest && latest.scheduledMinor > 0
      ? (latest.receivedMinor / latest.scheduledMinor) * 100
      : 100

  const stats = latest
    ? [
        { v: naira(latest.receivedMinor), k: `Received for ${periodLabel(latest.period)}`, green: false },
        { v: `${allocated.toFixed(1)}%`, k: 'Allocated to members', green: true },
        {
          v: naira(Math.abs(latest.varianceMinor)),
          k: latest.varianceMinor === 0 ? 'Nothing unallocated' : 'Still unallocated',
          alert: latest.varianceMinor !== 0,
        },
      ]
    : []

  const detail = latest
    ? [
        { k: 'Value date', v: latest.valueDate ? dayFirst(latest.valueDate) : 'Not yet' },
        { k: 'Bank reference', v: latest.railRef ?? '—' },
        { k: 'From', v: profile.dest },
        { k: 'Scheduled', v: naira(latest.scheduledMinor) },
        {
          k: 'Variance',
          v: latest.varianceMinor === 0 ? '—' : `−${naira(Math.abs(latest.varianceMinor))}`,
        },
        { k: 'Members credited', v: latest.creditedCount.toLocaleString('en-NG') },
      ]
    : []

  /* The inbound half of Step 5, repeated here so the return file can be
     received where the money is read: same hooks, same endpoint, same
     gating — the upload is shown only to a role that may ingest, and the
     buttons are disabled with the reason when no batch is waiting. */
  const receiveFromExchange = () => {
    if (!awaitingBatch || exchangeReturn.isPending) return
    setUploadProblem(null)
    setIngestResult(null)
    exchangeReturn.mutate(awaitingBatch.batchId, {
      onSuccess: (res) => setIngestResult(res),
      onError: (e) => setUploadProblem(friendly(e, 'Could not pull the IPPIS return extract.')),
    })
  }

  const chooseReturnFile = async (chosen: File) => {
    if (!awaitingBatch) return
    setUploadProblem(null)
    setIngestResult(null)
    setReturnFileName(chosen.name)
    try {
      const csv = await chosen.text()
      ingest.mutate(
        { batchId: awaitingBatch.batchId, csv },
        {
          onSuccess: (result) => setIngestResult(result),
          onError: (e) => setUploadProblem(friendly(e, 'That remittance was refused.')),
        },
      )
    } catch (e) {
      setUploadProblem(friendly(e, 'That file could not be read.'))
    }
  }

  const downloadSampleReturn = async () => {
    if (!awaitingBatch || !api) return
    setUploadProblem(null)
    try {
      const csv = await api.sampleRemittanceCsv(sponsorId, awaitingBatch.batchId)
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `ippis-return-${awaitingBatch.payrollMonth.slice(0, 7)}.csv`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setUploadProblem(friendly(e, 'That return template could not be downloaded.'))
    }
  }

  return (
    <>
      <PageTitle>Remittances and receipts</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 660 }}>
        One transfer covers thousands of members, so the credit alone tells you nothing. It only becomes real membership once it is matched to the return file, member by member.
      </PageSub>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 20 }}>
        {stats.map((s) => (
          <Panel key={s.k} pad={16} style={{ padding: '15px 16px' }}>
            <div
              style={{
                fontSize: 24, fontWeight: 700, letterSpacing: '-.03em',
                color: s.alert ? C.clay : s.green ? C.gd : C.ink,
              }}
            >
              {s.v}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.35, color: C.mut, marginTop: 3 }}>{s.k}</div>
          </Panel>
        ))}
      </div>

      {failed && <NotLive what={t.sh_notlive_what_payments} />}

      {!latest && !failed && (
        <Panel pad={18} style={{ marginTop: 20 }}>
          <Kicker size={9.5}>NO REMITTANCE YET</Kicker>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            No remittance has arrived yet. Nothing has come back from IPPIS for this sponsor — the
            months below appear here once a return file arrives and is matched to members.
          </div>
        </Panel>
      )}

      {latest && (
      <div style={{ marginTop: 22, padding: 18, border: `1.5px solid ${C.gBorder}`, borderRadius: 12, background: C.white }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Icon
                name={latest.varianceMinor === 0 ? 'ph-fill ph-check-circle' : 'ph ph-scales'}
                size={16}
                color={latest.varianceMinor === 0 ? C.g : C.ochre}
              />
              {/* "Fully allocated" only when it is. The variance is the reason
                  somebody opens this screen, and a green tick over a shortfall
                  is the screen lying to the person who has to explain it. */}
              <Mono
                size={9.5}
                color={latest.varianceMinor === 0 ? C.g : C.ochre}
                style={{ letterSpacing: '.12em' }}
              >
                {latest.varianceMinor === 0 ? 'FULLY ALLOCATED' : 'VARIANCE OPEN'} ·{' '}
                {periodLabel(latest.period)}
              </Mono>
            </div>
            <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-.03em', marginTop: 7 }}>
              {naira(latest.receivedMinor)}
            </div>
            <div style={{ fontSize: 13, color: C.mut, marginTop: 2 }}>
              {/* One string, not text either side of an expression: this line read
                  "allocated to0members" live, and a single string leaves no room
                  for JSX whitespace handling to eat the spaces. */}
              {`${latest.valueDate ? `Credited ${dayFirst(latest.valueDate)}` : 'Not yet credited'} · allocated to ${latest.creditedCount.toLocaleString('en-NG')} members`}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))',
            gap: '0 20px', marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.line7}`,
          }}
        >
          {detail.map((d) => (
            <div key={d.k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0' }}>
              <span style={{ fontSize: 12.5, color: C.mut }}>{d.k}</span>
              <Mono size={12.5} weight={500} style={{ textAlign: 'right' }}>{d.v}</Mono>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 12 }}>
          The credit and the return file are reconciled separately.{' '}
          {latest.openExceptions > 0
            ? `${naira(Math.abs(latest.varianceMinor))} stays unallocated until the ${latest.openExceptions} open row(s) are cleared.`
            : 'Every row on this file has been accounted for.'}
        </div>
      </div>
      )}

      {mayUpload && submitted !== undefined && (
      <Panel pad={18} style={{ marginTop: 14 }}>
        <Kicker size={9.5}>RETURN FILE · UPLOAD</Kicker>
        <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>Upload the return file</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
          {awaitingBatch
            ? `The return file for ${periodLabel(awaitingBatch.payrollMonth)} · ${awaitingBatch.mda} — submitted, waiting for what IPPIS actually deducted. In the demo it arrives by itself a couple of minutes after submit (a simulator playing IPPIS). Upload a return CSV here only if you want a specific return instead.`
            : 'No batch is waiting for a return file — one appears here once a batch is submitted.'}
        </div>
        {awaitingBatch && (
          <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 6, wordBreak: 'break-all' }}>
            batch UUID: {awaitingBatch.batchId}
          </Mono>
        )}
        <input
          ref={returnFile}
          type="file"
          accept=".csv,text/csv"
          aria-label="Choose a remittance file"
          onChange={(e) => {
            const chosen = e.target.files?.[0]
            if (chosen) void chooseReturnFile(chosen)
          }}
          style={{ display: 'none' }}
        />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ height: 44, fontSize: 13.5, gap: 8 }}
            disabled={!awaitingBatch || exchangeReturn.isPending}
            title={
              !awaitingBatch
                ? 'Available once a batch is submitted outbound — none is waiting for a return file.'
                : undefined
            }
            onClick={receiveFromExchange}
          >
            <Icon name="ph ph-arrows-left-right" size={16} />
            {exchangeReturn.isPending ? t.loading : 'Load the return file from IPPIS'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 44, fontSize: 13.5, gap: 8 }}
            disabled={!awaitingBatch || ingest.isPending}
            title={
              !awaitingBatch
                ? 'A remittance is ingested once a batch is submitted — none is waiting for a return file.'
                : undefined
            }
            onClick={() => returnFile.current?.click()}
          >
            <Icon name="ph ph-upload-simple" size={16} />
            {ingest.isPending ? 'Ingesting…' : returnFileName || 'Upload return CSV'}
          </button>
          {awaitingBatch && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              onClick={() => void downloadSampleReturn()}
            >
              <Icon name="ph ph-download-simple" size={16} />
              Sample return CSV
            </button>
          )}
        </div>
        {ingestResult !== null && (
          <div
            role="status"
            style={{ marginTop: 12, padding: '12px 13px', borderRadius: 10, border: `1px solid ${C.gBorder}`, background: C.gTint }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 600, color: C.gd }}>
              {ingestResultBanner(ingestResult, t)}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
              Matched means the full amount arrived; partial means some money arrived; rejected means nothing
              arrived. Posted from the remittance, never from the instruction. Re-uploading the same file changes nothing.
            </div>
          </div>
        )}
        {uploadProblem && (
          <div
            role="alert"
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '11px 12px',
              border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
            }}
          >
            <Icon name="ph-fill ph-warning-circle" size={16} color={C.clay} />
            <span style={{ fontSize: 12.5, lineHeight: 1.45, color: C.clayInk }}>{uploadProblem}</span>
          </div>
        )}
      </Panel>
      )}

      {earlier.length > 0 && (
      <>
      <Kicker size={9.5} style={{ marginTop: 24 }}>EARLIER PAYMENTS</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 7 }}>
        {earlier.slice(page * pageSize, (page + 1) * pageSize).map((r) => {
          const short = r.varianceMinor !== 0
          const skin = tone(short ? 'ochre' : 'green')
          return (
            <div
              key={r.cycleId}
              style={{
                display: 'flex', alignItems: 'center', gap: 13, padding: '13px 15px',
                border: `1px solid ${C.line}`, borderRadius: 11, background: C.white, flexWrap: 'wrap',
              }}
            >
              <Mono size={12} color={C.faint} style={{ minWidth: 62 }}>{periodLabel(r.period)}</Mono>
              <Mono size={14} weight={500} style={{ minWidth: 104 }}>{naira(r.receivedMinor)}</Mono>
              <Mono size={11.5} color={C.faint} style={{ flex: 1, minWidth: 130 }}>{r.railRef ?? '—'}</Mono>
              <span style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, minWidth: 126 }}>
                <Icon name={short ? 'ph ph-scales' : 'ph-fill ph-check-circle'} size={14} color={skin.ic} />
                <span style={{ fontSize: 12.5, fontWeight: 500, color: skin.ic }}>
                  {short ? `${naira(Math.abs(r.varianceMinor))} short` : 'Fully allocated'}
                </span>
              </span>
            </div>
          )
        })}
      </div>
      {earlier.length > pageSize && (
        <Pagination page={page} pageSize={pageSize} total={earlier.length} noun="payments" onPageChange={setPage} />
      )}
      </>
      )}
    </>
  )
}
