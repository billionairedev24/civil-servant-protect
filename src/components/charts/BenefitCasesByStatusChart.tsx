import { BENEFIT_CASE_STATUSES, useBenefitCaseCounts } from '../../api/charts'
import { titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { HBars } from './svg'

/**
 * Benefit cases by status, in one of two scopes — never both, never mixed.
 */
const STATUS_COLORS: Record<string, string> = {
  reported: C.ochre,
  verifying: C.gBright2,
  approved: C.g,
  paid: C.gd,
  declined: C.clay,
}

export function BenefitCasesByStatusChart({
  scope,
  sponsorId,
}: {
  scope: 'sponsor' | 'scheme'
  sponsorId?: string
}) {
  const { allowed, loading, failed, data } = useBenefitCaseCounts(scope, sponsorId)
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="BENEFIT CASES BY STATUS" state="loading" />
  }
  if (failed) {
    return <ChartCard title="BENEFIT CASES BY STATUS" state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title="BENEFIT CASES BY STATUS"
        state="empty"
        emptyText={
          scope === 'sponsor'
            ? 'No benefit cases on this sponsor’s members.'
            : 'The queue is clear — no open benefit cases.'
        }
      />
    )
  }

  const rows = BENEFIT_CASE_STATUSES.map((status) => ({
    label: titleCase(status),
    value: data.byStatus.find((c) => c.status === status)?.count ?? 0,
    color: STATUS_COLORS[status] ?? C.mut,
  }))
  const sub =
    scope === 'sponsor'
      ? `${data.total} cases · ${data.paidThisYear ?? 0} families paid this year`
      : `${data.total} open cases · ${data.outstandingDocs ?? 0} documents still outstanding`
  const kpi =
    scope === 'sponsor'
      ? { value: String(data.paidThisYear ?? 0), label: 'paid this year', tone: 'green' as const }
      : {
          value: String(data.outstandingDocs ?? 0),
          label: 'missing docs',
          tone: (data.outstandingDocs ?? 0) > 0 ? ('ochre' as const) : ('green' as const),
        }
  const summary = `Benefit cases by status: ${rows
    .map((r) => `${r.value} ${r.label.toLowerCase()}`)
    .join(', ')}.`

  return (
    <ChartCard
      title="BENEFIT CASES BY STATUS"
      sub={sub}
      kpi={kpi}
      note={
        scope === 'scheme'
          ? 'Open queue only — a paid case leaves the queue, so paid is always 0 here.'
          : undefined
      }
      state="ready"
    >
      <HBars rows={rows} summary={summary} />
    </ChartCard>
  )
}
