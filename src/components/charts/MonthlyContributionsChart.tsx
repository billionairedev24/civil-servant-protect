import { useMonthlyContributions } from '../../api/charts'
import { monthName, naira } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { GroupedBars, SwatchLegend } from './svg'

/**
 * Contributions received by month, against what was scheduled.
 *
 * Two bars per month: scheduled and received. "Received" is what the ledger
 * credited to members, not what a bank statement quoted — see the remittances
 * endpoint. Roles: Amina, Musa, Ngozi, Ibrahim (their own sponsor) and Ops (a
 * sponsor the wiring passes in). The assessor holds no `SPONSOR_READ`, so this
 * renders nothing for them and fires no query.
 */
export function MonthlyContributionsChart({ sponsorId }: { sponsorId: string }) {
  const { allowed, loading, failed, data } = useMonthlyContributions(sponsorId)
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="CONTRIBUTIONS BY MONTH" state="loading" />
  }
  if (failed) {
    return <ChartCard title="CONTRIBUTIONS BY MONTH" state="failed" />
  }
  if (!data) return null
  if (data.length === 0) {
    return (
      <ChartCard
        title="CONTRIBUTIONS BY MONTH"
        state="empty"
        emptyText="No collection cycles yet — nothing has been received."
      />
    )
  }

  const receivedTotal = data.reduce((sum, m) => sum + m.receivedMinor, 0)
  const scheduledTotal = data.reduce((sum, m) => sum + m.scheduledMinor, 0)
  const rate =
    scheduledTotal > 0 ? Math.round((receivedTotal / scheduledTotal) * 1000) / 10 : null
  const first = data[0]
  const last = data[data.length - 1]
  const range = `${monthName(first.period)} ${new Date(first.period).getUTCFullYear()} – ${monthName(last.period)} ${new Date(last.period).getUTCFullYear()}`

  return (
    <ChartCard
      title="CONTRIBUTIONS BY MONTH"
      sub={`${naira(receivedTotal)} received of ${naira(scheduledTotal)} scheduled · ${range}`}
      kpi={
        rate !== null
          ? { value: `${rate}%`, label: 'collected', tone: rate >= 95 ? 'green' : 'ochre' }
          : undefined
      }
      state="ready"
    >
      <GroupedBars
        groups={data.map((m) => ({
          label: monthName(m.period).slice(0, 3).toUpperCase(),
          detailLabel: `${monthName(m.period)} ${new Date(m.period).getUTCFullYear()}`,
          a: m.scheduledMinor,
          b: m.receivedMinor,
          aTitle: naira(m.scheduledMinor),
          bTitle: naira(m.receivedMinor),
        }))}
        aLabel="Scheduled"
        bLabel="Received"
        aColor={C.gSoft}
        bColor={C.g}
        summary={`Contributions by month, ${range}: ${naira(receivedTotal)} received of ${naira(scheduledTotal)} scheduled.`}
      />
      <SwatchLegend
        items={[
          { label: 'Scheduled', color: C.gSoft, hint: 'on file' },
          { label: 'Received', color: C.g, hint: 'credited to members' },
        ]}
      />
    </ChartCard>
  )
}
