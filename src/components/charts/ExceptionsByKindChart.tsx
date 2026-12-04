import { useRangeExceptions } from '../../api/charts'
import { titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { StackedSplitBars, SwatchLegend } from './svg'

const KIND_META: Record<string, { label: string; color: string }> = {
  unmatched: { label: 'No matching member', color: C.clay },
  no_deduction: { label: 'No deduction taken', color: C.ochreInk },
  wrong_amount: { label: 'Wrong amount deducted', color: C.ochre },
  left_service: { label: 'Left civil service', color: C.mut },
}

/**
 * Stacked Open vs. Resolved exceptions over the chosen date range `[from, to]`.
 */
export function ExceptionsByKindChart({
  sponsorId,
  from,
  to,
}: {
  sponsorId: string
  from?: string
  to?: string
}) {
  const { allowed, loading, failed, data } = useRangeExceptions(sponsorId, { from, to })
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="EXCEPTION RESOLUTION BY KIND" state="loading" />
  }
  if (failed) {
    return <ChartCard title="EXCEPTION RESOLUTION BY KIND" state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title="EXCEPTION RESOLUTION BY KIND"
        state="empty"
        emptyText="Zero exceptions raised across the selected range."
      />
    )
  }

  const rows = data.byKind.map((k) => {
    const meta = KIND_META[k.kind]
    return {
      label: meta?.label ?? titleCase(k.kind),
      resolved: k.resolved,
      open: k.open,
      color: meta?.color ?? C.clay,
    }
  })

  const clearancePct = Math.round((data.resolved / data.total) * 100)
  const summary = `Exception resolution over range: ${data.resolved} resolved, ${data.open} still open of ${data.total}.`

  return (
    <ChartCard
      title="EXCEPTION RESOLUTION BY KIND"
      sub={`${data.resolved} resolved · ${data.open} still open of ${data.total} total`}
      kpi={{
        value: `${clearancePct}%`,
        label: 'cleared',
        tone: data.open > 0 ? 'clay' : 'green',
      }}
      state="ready"
    >
      <StackedSplitBars rows={rows} summary={summary} />
      <SwatchLegend
        items={[
          { label: 'Resolved', color: C.gSoft },
          { label: 'Still open', color: C.clay },
        ]}
      />
    </ChartCard>
  )
}
