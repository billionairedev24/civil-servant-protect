import { useMdaComparison } from '../../api/charts'
import { naira } from '../../api/live'
import { ChartCard } from './ChartCard'
import { MdaLeaderboardBars } from './svg'

/**
 * Multi-MDA comparative view for CSP back-office staff: enrolment, latest
 * scheduled deductions, batch state, and open exceptions side by side.
 */
export function MdaComparisonChart({
  activeSponsorId,
  onSelectSponsor,
}: {
  activeSponsorId?: string
  onSelectSponsor?: (id: string) => void
}) {
  const { allowed, loading, failed, data } = useMdaComparison()
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="PARTICIPATING MDAS · SCHEME COMPARISON" state="loading" />
  }
  if (failed) {
    return <ChartCard title="PARTICIPATING MDAS · SCHEME COMPARISON" state="failed" />
  }
  if (!data || data.length <= 1) return null

  const totalMembers = data.reduce((s, m) => s + m.membersCount, 0)
  const totalOpen = data.reduce((s, m) => s + m.openExceptions, 0)
  const totalScheduled = data.reduce((s, m) => s + m.scheduledMinor, 0)

  return (
    <ChartCard
      title="PARTICIPATING MDAS · SCHEME COMPARISON"
      sub={`${data.length} Federal MDAs · ${totalMembers.toLocaleString('en-NG')} civil servants · ${naira(totalScheduled)} latest scheduled`}
      kpi={{
        value: `${totalOpen} open`,
        label: 'exceptions total',
        tone: totalOpen > 0 ? 'clay' : 'green',
      }}
      note={onSelectSponsor ? 'Click any MDA row to switch the active workspace to that ministry.' : undefined}
      state="ready"
    >
      <MdaLeaderboardBars
        items={data.map((m) => ({
          id: m.id,
          name: m.name,
          tag: m.tag,
          membersCount: m.membersCount,
          enrolledCount: m.enrolledCount,
          openExceptions: m.openExceptions,
          scheduledMinor: m.scheduledMinor,
          latestBatchStatus: m.latestBatchStatus,
          active: activeSponsorId === m.id,
        }))}
        onSelect={onSelectSponsor}
        summary={`Comparison across ${data.length} participating MDAs, ${totalMembers} members, ${totalOpen} open exceptions.`}
      />
    </ChartCard>
  )
}
