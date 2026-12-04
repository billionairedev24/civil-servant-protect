import { BATCH_STATUSES, useBatchStatusCounts } from '../../api/charts'
import { titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { Donut } from './svg'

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

export function BatchStatusChart({
  sponsorId,
  from,
  to,
}: {
  sponsorId: string
  from?: string
  to?: string
}) {
  const { allowed, loading, failed, data } = useBatchStatusCounts(sponsorId, { from, to })
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="BATCH PIPELINE BY STAGE" state="loading" />
  }
  if (failed) {
    return <ChartCard title="BATCH PIPELINE BY STAGE" state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title="BATCH PIPELINE BY STAGE"
        state="empty"
        emptyText="No payroll batches inside the selected date range."
      />
    )
  }

  const segments = BATCH_STATUSES.map((status) => ({
    label: titleCase(status),
    value: data.counts.find((c) => c.status === status)?.count ?? 0,
    color: BATCH_COLORS[status] ?? C.mut,
  }))
  const reconciled = data.counts.find((c) => c.status === 'reconciled')?.count ?? 0
  const summary = `Payroll batches by stage: ${segments
    .map((s) => `${s.value} ${s.label.toLowerCase()}`)
    .join(', ')}. ${data.total} batches in range.`

  return (
    <ChartCard
      title="BATCH PIPELINE BY STAGE"
      sub={`${data.total} payroll batches from draft to reconciled`}
      kpi={{
        value: `${reconciled}/${data.total}`,
        label: 'reconciled',
        tone: reconciled === data.total ? 'green' : 'neutral',
      }}
      state="ready"
    >
      <Donut segments={segments} total={data.total} centreLabel="batches" summary={summary} />
    </ChartCard>
  )
}
