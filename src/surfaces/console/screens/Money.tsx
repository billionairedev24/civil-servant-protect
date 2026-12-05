import { useMemo, useRef, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { DataTable } from '../../../components/DataTable'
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
import type { IngestResult, Remittance } from '../../../api/types'
import { ingestResultBanner } from './Schedule'
import { fill, useT } from '../../../i18n'

/**
 * Remittances. One transfer covers thousands of members, so the credit alone
 * tells you nothing — it only becomes membership once matched to the return file.
 */
export function ConsoleRemit() {
  const t = useT()
  const { profile, activeSponsorId } = useConsole()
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
        <PageTitle>{t.con_mon_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_payments} /> : <PageSub><LoadingLine /></PageSub>}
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
        { v: naira(latest.receivedMinor), k: fill(t.con_mon_received_for, { period: periodLabel(latest.period) }), green: false },
        { v: `${allocated.toFixed(1)}%`, k: t.con_mon_allocated, green: true },
        {
          v: naira(Math.abs(latest.varianceMinor)),
          k: latest.varianceMinor === 0 ? t.con_mon_nothing_unalloc : t.con_mon_still_unalloc,
          alert: latest.varianceMinor !== 0,
        },
      ]
    : []

  const detail = latest
    ? [
        { k: t.con_mon_value_date, v: latest.valueDate ? dayFirst(latest.valueDate) : t.con_mon_not_yet },
        { k: t.con_mon_bank_ref, v: latest.railRef ?? '—' },
        { k: t.con_adm_from, v: profile.dest },
        { k: t.con_mon_scheduled, v: naira(latest.scheduledMinor) },
        {
          k: t.con_mon_variance,
          v: latest.varianceMinor === 0 ? '—' : `−${naira(Math.abs(latest.varianceMinor))}`,
        },
        { k: t.con_mon_members_credited, v: latest.creditedCount.toLocaleString('en-NG') },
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
      onError: (e) => setUploadProblem(friendly(e, t.con_sched_pull_fail)),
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
          onError: (e) => setUploadProblem(friendly(e, t.con_mon_refused)),
        },
      )
    } catch (e) {
      setUploadProblem(friendly(e, t.con_mon_unreadable))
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
      setUploadProblem(friendly(e, t.con_mon_template_fail))
    }
  }

  /* Earlier payments as the shared DataTable: no row opens anything — the
     rows are read-only — so the table's own search, sort and pagination
     fit with nothing lost. The latest payment above stays a Panel: it is
     one record, not a list. */
  const columns = useMemo<ColumnDef<Remittance, unknown>[]>(() => [
    {
      id: 'month',
      accessorFn: (r) => r.period,
      header: t.mw_month_header,
      cell: ({ row }) => <Mono size={12} color={C.faint}>{periodLabel(row.original.period)}</Mono>,
    },
    {
      id: 'received',
      accessorFn: (r) => r.receivedMinor,
      header: t.mw_amount_header,
      meta: { align: 'right' },
      cell: ({ row }) => <Mono size={14} weight={500}>{naira(row.original.receivedMinor)}</Mono>,
    },
    {
      id: 'reference',
      accessorFn: (r) => r.railRef ?? '',
      header: t.mw_reference_header,
      cell: ({ row }) => <Mono size={11.5} color={C.faint}>{row.original.railRef ?? '—'}</Mono>,
    },
    {
      id: 'status',
      accessorFn: (r) => (r.varianceMinor !== 0 ? 1 : 0),
      header: t.mw_status_header,
      cell: ({ row }) => {
        const r = row.original
        const short = r.varianceMinor !== 0
        const skin = tone(short ? 'ochre' : 'green')
        return (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Icon name={short ? 'ph ph-scales' : 'ph-fill ph-check-circle'} size={14} color={skin.ic} />
            <span style={{ fontSize: 12.5, fontWeight: 500, color: skin.ic }}>
              {short ? fill(t.con_mon_short, { amount: naira(Math.abs(r.varianceMinor)) }) : t.con_mon_fully_alloc}
            </span>
          </span>
        )
      },
    },
  ], [t])

  return (
    <>
      <PageTitle>{t.con_mon_title}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 660 }}>
        {t.con_mon_sub}
      </PageSub>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 20 }}>
        {stats.map((s) => (
          <Panel key={s.k} pad={16}>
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
          <Kicker size={9.5}>{t.con_mon_no_remit}</Kicker>
          <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>
            {t.con_mon_no_remit_body}
          </div>
        </Panel>
      )}

      {latest && (
      <Panel pad={18} style={{ marginTop: 22, border: `1.5px solid ${C.gBorder}` }}>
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
                {latest.varianceMinor === 0 ? t.con_mon_fully : t.con_mon_variance_open} ·{' '}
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
              {latest.valueDate
                ? fill(t.con_mon_credited, { date: dayFirst(latest.valueDate), n: latest.creditedCount.toLocaleString('en-NG') })
                : fill(t.con_mon_not_credited, { n: latest.creditedCount.toLocaleString('en-NG') })}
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
          {t.con_mon_foot_a}
          {latest.openExceptions > 0
            ? fill(t.con_mon_foot_open, { amount: naira(Math.abs(latest.varianceMinor)), n: String(latest.openExceptions) })
            : t.con_mon_foot_clear}
        </div>
      </Panel>
      )}

      {mayUpload && submitted !== undefined && (
      <Panel pad={18} style={{ marginTop: 14 }}>
        <Kicker size={9.5}>{t.con_mon_return_upload}</Kicker>
        <div style={{ fontSize: 16, fontWeight: 700, marginTop: 8 }}>{t.con_mon_upload_title}</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6, maxWidth: 640 }}>
          {awaitingBatch
            ? fill(t.con_mon_upload_body, { period: periodLabel(awaitingBatch.payrollMonth), mda: awaitingBatch.mda })
            : t.con_mon_upload_none}
        </div>
        {awaitingBatch && (
          <Mono size={11.5} color={C.mut} style={{ display: 'block', marginTop: 6, wordBreak: 'break-all' }}>
            {fill(t.con_mon_batch_uuid, { id: awaitingBatch.batchId })}
          </Mono>
        )}
        <input
          ref={returnFile}
          type="file"
          accept=".csv,text/csv"
          aria-label={t.con_mon_choose_file}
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
                ? t.con_mon_title_none
                : undefined
            }
            onClick={receiveFromExchange}
          >
            <Icon name="ph ph-arrows-left-right" size={16} />
            {exchangeReturn.isPending && <Spinner size={15} color={C.surface} />}{exchangeReturn.isPending ? t.loading : t.con_sched_load_return}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 44, fontSize: 13.5, gap: 8 }}
            disabled={!awaitingBatch || ingest.isPending}
            title={
              !awaitingBatch
                ? t.con_mon_title_none2
                : undefined
            }
            onClick={() => returnFile.current?.click()}
          >
            <Icon name="ph ph-upload-simple" size={16} />
            {ingest.isPending && <Spinner size={15} />}{ingest.isPending ? t.con_mon_ingesting : returnFileName || t.con_mon_upload_csv}
          </button>
          {awaitingBatch && (
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 44, fontSize: 13.5, gap: 8 }}
              onClick={() => void downloadSampleReturn()}
            >
              <Icon name="ph ph-download-simple" size={16} />
              {t.con_mon_sample}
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
              {t.con_sched_matched_note}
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
      <Kicker size={9.5} style={{ marginTop: 24 }}>{t.con_mon_earlier}</Kicker>
      <DataTable
        columns={columns}
        data={earlier}
        getRowId={(r) => r.cycleId}
        getSearchText={(r) => [periodLabel(r.period), naira(r.receivedMinor), r.railRef ?? ''].join(' ')}
        searchPlaceholder={t.con_audit_dt_search}
        searchAriaLabel={t.con_audit_dt_search_aria}
        columnsLabel={t.con_sched_table_columns}
        columnsAriaLabel={t.con_sched_table_columns_aria}
        noMatchLabel={t.con_audit_dt_no_match}
        clearFiltersLabel={t.con_sched_table_clear_filters}
        sortByTemplate={t.con_sched_table_sort_by}
        sortedAscLabel={t.con_sched_table_sorted_asc}
        sortedDescLabel={t.con_sched_table_sorted_desc}
        defaultPageSize={8}
        pageSizeOptions={[8, 16, 24]}
        noun="payments"
        initialSorting={[{ id: 'month', desc: true }]}
      />
      </>
      )}
    </>
  )
}
