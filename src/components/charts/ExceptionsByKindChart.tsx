import { useRangeExceptions } from '../../api/charts'
import { titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { StackedSplitBars, SwatchLegend } from './svg'
import { fill, useT, type Strings } from '../../i18n'

const KIND_COLORS: Record<string, string> = {
  unmatched: C.clay,
  no_deduction: C.ochreInk,
  wrong_amount: C.ochre,
  left_service: C.mut,
}

/** The kind word, in the active locale — the raw kind code is not a label. */
function kindLabel(t: Strings, kind: string): string {
  switch (kind) {
    case 'unmatched': return t.con_ch_kind_unmatched
    case 'no_deduction': return t.con_ch_kind_no_ded
    case 'wrong_amount': return t.con_ch_kind_wrong
    case 'left_service': return t.con_ch_kind_left
    default: return titleCase(kind)
  }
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
  const t = useT()
  const { allowed, loading, failed, data } = useRangeExceptions(sponsorId, { from, to })
  if (!allowed) return null
  if (loading) {
    return <ChartCard title={t.con_ch_exc_kind} state="loading" />
  }
  if (failed) {
    return <ChartCard title={t.con_ch_exc_kind} state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title={t.con_ch_exc_kind}
        state="empty"
        emptyText={t.con_ch_no_exc}
      />
    )
  }

  const rows = data.byKind.map((k) => {
    return {
      label: kindLabel(t, k.kind),
      resolved: k.resolved,
      open: k.open,
      color: KIND_COLORS[k.kind] ?? C.clay,
    }
  })

  const clearancePct = Math.round((data.resolved / data.total) * 100)
  const summary = fill(t.con_ch_exc_summary, {
    resolved: String(data.resolved),
    open: String(data.open),
    total: String(data.total),
  })

  return (
    <ChartCard
      title={t.con_ch_exc_kind}
      sub={fill(t.con_ch_exc_sub, {
        resolved: String(data.resolved),
        open: String(data.open),
        total: String(data.total),
      })}
      kpi={{
        value: `${clearancePct}%`,
        label: t.con_ch_cleared,
        tone: data.open > 0 ? 'clay' : 'green',
      }}
      state="ready"
    >
      <StackedSplitBars rows={rows} summary={summary} />
      <SwatchLegend
        items={[
          { label: t.con_ch_resolved, color: C.gSoft },
          { label: t.con_ch_still_open, color: C.clay },
        ]}
      />
    </ChartCard>
  )
}
