import { useMonthlyContributions } from '../../api/charts'
import { monthName, naira } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { SwatchLegend, TrendAreaChart } from './svg'
import { fill, useT } from '../../i18n'

/**
 * Contributions received vs. scheduled over the selected date range `[from, to]`.
 *
 * Rendered as a combo trend chart: smooth shaded area + line for actual member
 * credits overlaid on subtle reference bars for scheduled payroll deductions.
 */
export function MonthlyContributionsChart({
  sponsorId,
  from,
  to,
}: {
  sponsorId: string
  from?: string
  to?: string
}) {
  const t = useT()
  const { allowed, loading, failed, data } = useMonthlyContributions(sponsorId, { from, to })
  if (!allowed) return null
  if (loading) {
    return <ChartCard title={t.con_ch_collections} state="loading" />
  }
  if (failed) {
    return <ChartCard title={t.con_ch_collections} state="failed" />
  }
  if (!data) return null
  if (data.length === 0) {
    return (
      <ChartCard
        title={t.con_ch_collections}
        state="empty"
        emptyText={t.con_ch_no_cycles}
      />
    )
  }

  const receivedTotal = data.reduce((sum, m) => sum + m.receivedMinor, 0)
  const scheduledTotal = data.reduce((sum, m) => sum + m.scheduledMinor, 0)
  const rate =
    scheduledTotal > 0 ? Math.round((receivedTotal / scheduledTotal) * 1000) / 10 : null
  const first = data[0]
  const last = data[data.length - 1]
  const range =
    first.period === last.period
      ? `${monthName(first.period)} ${new Date(first.period).getUTCFullYear()}`
      : `${monthName(first.period)} ${new Date(first.period).getUTCFullYear()} – ${monthName(last.period)} ${new Date(last.period).getUTCFullYear()}`

  return (
    <ChartCard
      title={t.con_ch_collections}
      sub={fill(t.con_ch_coll_sub, {
        received: naira(receivedTotal),
        scheduled: naira(scheduledTotal),
        range,
      })}
      kpi={
        rate !== null
          ? { value: `${rate}%`, label: t.con_ch_collected, tone: rate >= 95 ? 'green' : 'ochre' }
          : undefined
      }
      state="ready"
    >
      <TrendAreaChart
        points={data.map((m) => ({
          label: `${monthName(m.period).slice(0, 3).toUpperCase()} '${String(new Date(m.period).getUTCFullYear()).slice(2)}`,
          detailLabel: `${monthName(m.period)} ${new Date(m.period).getUTCFullYear()}`,
          scheduled: m.scheduledMinor,
          received: m.receivedMinor,
          variance: m.varianceMinor,
          state: m.state,
        }))}
        summary={fill(t.con_ch_coll_summary, {
          range,
          received: naira(receivedTotal),
          scheduled: naira(scheduledTotal),
        })}
      />
      <SwatchLegend
        items={[
          { label: t.con_ch_credited, color: C.gd, hint: t.con_ch_credited_hint },
          { label: t.con_ch_sched_file, color: C.gTint2, hint: t.con_ch_sched_hint },
        ]}
      />
    </ChartCard>
  )
}
