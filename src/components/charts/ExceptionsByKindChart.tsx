import { useLatestCycleExceptions } from '../../api/charts'
import { monthName, titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { HBars } from './svg'

/**
 * Exceptions on the latest cycle, by kind.
 */
const KIND_META: Record<string, { label: string; color: string }> = {
  unmatched: { label: 'No matching member', color: C.clay },
  no_deduction: { label: 'No deduction taken', color: C.ochre },
  wrong_amount: { label: 'Wrong amount', color: C.ochreInk },
  left_service: { label: 'Left service', color: C.mut },
}

export function ExceptionsByKindChart({ sponsorId }: { sponsorId: string }) {
  const { allowed, loading, failed, data } = useLatestCycleExceptions(sponsorId)
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="EXCEPTIONS BY KIND" state="loading" />
  }
  if (failed) {
    return <ChartCard title="EXCEPTIONS BY KIND" state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title="EXCEPTIONS BY KIND"
        sub={`${monthName(data.cyclePeriod)} cycle`}
        state="empty"
        emptyText={`No exceptions raised in the ${monthName(data.cyclePeriod)} cycle.`}
      />
    )
  }

  const rows = data.byKind.map((k) => {
    const meta = KIND_META[k.kind]
    return {
      label: meta?.label ?? titleCase(k.kind),
      value: k.count,
      color: meta?.color ?? C.ochre,
    }
  })
  const summary = `Exceptions in the ${monthName(data.cyclePeriod)} cycle, by kind: ${rows
    .map((r) => `${r.value} ${r.label.toLowerCase()}`)
    .join(', ')}. ${data.open} of ${data.total} still open.`

  return (
    <ChartCard
      title="EXCEPTIONS BY KIND"
      sub={`${data.open} still open of ${data.total} raised · ${monthName(data.cyclePeriod)} cycle`}
      kpi={{
        value: String(data.open),
        label: 'still open',
        tone: data.open > 0 ? 'clay' : 'green',
      }}
      state="ready"
    >
      <HBars rows={rows} summary={summary} />
    </ChartCard>
  )
}
