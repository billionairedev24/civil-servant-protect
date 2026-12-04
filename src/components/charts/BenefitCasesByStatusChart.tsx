import { useBenefitCaseCounts } from '../../api/charts'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { PipelineFunnel } from './svg'

/**
 * Benefit claims pipeline funnel: Reported -> Verifying -> Approved -> Paid, plus Declined.
 */
const FUNNEL_STAGES: { status: string; label: string; color: string }[] = [
  { status: 'reported', label: 'Reported', color: C.ochreInk },
  { status: 'verifying', label: 'Verifying', color: C.gInk },
  { status: 'approved', label: 'Approved', color: C.g },
  { status: 'paid', label: 'Paid', color: C.gd },
]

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
    return <ChartCard title="BENEFIT CLAIMS FUNNEL" state="loading" />
  }
  if (failed) {
    return <ChartCard title="BENEFIT CLAIMS FUNNEL" state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title="BENEFIT CLAIMS FUNNEL"
        state="empty"
        emptyText={
          scope === 'sponsor'
            ? 'No benefit cases recorded for members here yet.'
            : 'The queue is clear — no open benefit cases.'
        }
      />
    )
  }

  const countOf = (s: string) => data.byStatus.find((c) => c.status === s)?.count ?? 0
  const stages = FUNNEL_STAGES.map((st) => ({
    label: st.label,
    count: countOf(st.status),
    color: st.color,
  }))
  const declined = countOf('declined')

  const sub =
    scope === 'sponsor'
      ? `${data.total} cases across stages · ${data.paidThisYear ?? 0} families paid this year`
      : `${data.total} open cases · ${data.outstandingDocs ?? 0} missing documents`
  const kpi =
    scope === 'sponsor'
      ? { value: String(data.paidThisYear ?? 0), label: 'paid this year', tone: 'green' as const }
      : {
          value: String(data.outstandingDocs ?? 0),
          label: 'missing docs',
          tone: (data.outstandingDocs ?? 0) > 0 ? ('ochre' as const) : ('green' as const),
        }
  const summary = `Benefit claims funnel: ${stages
    .map((s) => `${s.count} ${s.label.toLowerCase()}`)
    .join(', ')}, ${declined} declined.`

  return (
    <ChartCard
      title="BENEFIT CLAIMS FUNNEL"
      sub={sub}
      kpi={kpi}
      note={
        scope === 'scheme'
          ? 'Open queue only — settled (paid/declined) claims leave the assessor queue.'
          : undefined
      }
      state="ready"
    >
      <PipelineFunnel stages={stages} declined={declined} total={data.total} summary={summary} />
    </ChartCard>
  )
}
