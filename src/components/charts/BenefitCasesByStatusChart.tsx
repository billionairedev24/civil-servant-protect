import { useBenefitCaseCounts } from '../../api/charts'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { PipelineFunnel } from './svg'
import { fill, useT } from '../../i18n'

/**
 * Benefit claims pipeline funnel: Reported -> Verifying -> Approved -> Paid, plus Declined.
 */
const FUNNEL_STAGES: { status: string; color: string }[] = [
  { status: 'reported', color: C.ochreInk },
  { status: 'verifying', color: C.gInk },
  { status: 'approved', color: C.g },
  { status: 'paid', color: C.gd },
]

export function BenefitCasesByStatusChart({
  scope,
  sponsorId,
}: {
  scope: 'sponsor' | 'scheme'
  sponsorId?: string
}) {
  const t = useT()
  const { allowed, loading, failed, data } = useBenefitCaseCounts(scope, sponsorId)
  if (!allowed) return null
  if (loading) {
    return <ChartCard title={t.con_ch_funnel} state="loading" />
  }
  if (failed) {
    return <ChartCard title={t.con_ch_funnel} state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title={t.con_ch_funnel}
        state="empty"
        emptyText={
          scope === 'sponsor'
            ? t.con_ch_no_cases_sponsor
            : t.con_ch_no_cases_scheme
        }
      />
    )
  }

  const countOf = (s: string) => data.byStatus.find((c) => c.status === s)?.count ?? 0
  const stageLabel = (status: string): string => {
    switch (status) {
      case 'reported': return t.con_ppl_case_reported
      case 'verifying': return t.con_ch_verifying
      case 'approved': return t.con_ppl_case_approved
      case 'paid': return t.con_ppl_paid
      default: return status
    }
  }
  const stages = FUNNEL_STAGES.map((st) => ({
    label: stageLabel(st.status),
    count: countOf(st.status),
    color: st.color,
  }))
  const declined = countOf('declined')

  const sub =
    scope === 'sponsor'
      ? fill(t.con_ch_funnel_sub_sponsor, { total: String(data.total), paid: String(data.paidThisYear ?? 0) })
      : fill(t.con_ch_funnel_sub_scheme, { total: String(data.total), docs: String(data.outstandingDocs ?? 0) })
  const kpi =
    scope === 'sponsor'
      ? { value: String(data.paidThisYear ?? 0), label: t.con_ch_paid_year, tone: 'green' as const }
      : {
          value: String(data.outstandingDocs ?? 0),
          label: t.con_ch_missing_docs,
          tone: (data.outstandingDocs ?? 0) > 0 ? ('ochre' as const) : ('green' as const),
        }
  const summary = fill(t.con_ch_funnel_summary, {
    list: stages.map((s) => `${s.count} ${s.label.toLowerCase()}`).join(', '),
    declined: String(declined),
  })

  return (
    <ChartCard
      title={t.con_ch_funnel}
      sub={sub}
      kpi={kpi}
      note={
        scope === 'scheme'
          ? t.con_ch_funnel_note
          : undefined
      }
      state="ready"
    >
      <PipelineFunnel stages={stages} declined={declined} total={data.total} summary={summary} />
    </ChartCard>
  )
}
