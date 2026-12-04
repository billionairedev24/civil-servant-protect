import { BATCH_STATUSES, useBatchStatusCounts } from '../../api/charts'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { Donut } from './svg'
import { fill, useT, type Strings } from '../../i18n'

/**
 * Payroll batches by lifecycle status: draft -> authorised -> submitted -> remitted -> reconciled.
 */
const BATCH_COLORS: Record<string, string> = {
  draft: C.line9,
  authorised: C.ochre,
  submitted: C.gSoft,
  remitted: C.gBright2,
  reconciled: C.g,
}

/** The status word, in the active locale — the raw enum is not a label. */
function statusLabel(t: Strings, status: string): string {
  switch (status) {
    case 'draft': return t.con_status_draft
    case 'authorised': return t.con_status_authorised
    case 'submitted': return t.con_status_submitted
    case 'remitted': return t.con_status_remitted
    case 'reconciled': return t.con_status_reconciled
    default: return status
  }
}

export function BatchStatusChart({
  sponsorId,
  from,
  to,
}: {
  sponsorId: string
  from?: string
  to?: string
}) {
  const t = useT()
  const { allowed, loading, failed, data } = useBatchStatusCounts(sponsorId, { from, to })
  if (!allowed) return null
  if (loading) {
    return <ChartCard title={t.con_ch_batch_pipeline} state="loading" />
  }
  if (failed) {
    return <ChartCard title={t.con_ch_batch_pipeline} state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title={t.con_ch_batch_pipeline}
        state="empty"
        emptyText={t.con_ch_no_batches}
      />
    )
  }

  const segments = BATCH_STATUSES.map((status) => ({
    label: statusLabel(t, status),
    value: data.counts.find((c) => c.status === status)?.count ?? 0,
    color: BATCH_COLORS[status] ?? C.mut,
  }))
  const reconciled = data.counts.find((c) => c.status === 'reconciled')?.count ?? 0
  const summary = fill(t.con_ch_batch_summary, {
    list: segments.map((s) => `${s.value} ${s.label.toLowerCase()}`).join(', '),
    total: String(data.total),
  })

  return (
    <ChartCard
      title={t.con_ch_batch_pipeline}
      sub={fill(t.con_ch_batch_sub, { total: String(data.total) })}
      kpi={{
        value: `${reconciled}/${data.total}`,
        label: t.con_ch_reconciled,
        tone: reconciled === data.total ? 'green' : 'neutral',
      }}
      state="ready"
    >
      <Donut segments={segments} total={data.total} centreLabel={t.con_att_noun_batch_many} summary={summary} />
    </ChartCard>
  )
}
