import { useMdaComparison } from '../../api/charts'
import { naira } from '../../api/live'
import { ChartCard } from './ChartCard'
import { MdaLeaderboardBars } from './svg'
import { fill, useT } from '../../i18n'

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
  const t = useT()
  const { allowed, loading, failed, data } = useMdaComparison()
  if (!allowed) return null
  if (loading) {
    return <ChartCard title={t.con_ch_mda_comp} state="loading" />
  }
  if (failed) {
    return <ChartCard title={t.con_ch_mda_comp} state="failed" />
  }
  if (!data || data.length <= 1) return null

  const totalMembers = data.reduce((s, m) => s + m.membersCount, 0)
  const totalOpen = data.reduce((s, m) => s + m.openExceptions, 0)
  const totalScheduled = data.reduce((s, m) => s + m.scheduledMinor, 0)

  return (
    <ChartCard
      title={t.con_ch_mda_comp}
      sub={fill(t.con_ch_mda_sub, {
        n: String(data.length),
        members: totalMembers.toLocaleString('en-NG'),
        amount: naira(totalScheduled),
      })}
      kpi={{
        value: fill(t.con_ch_n_open, { n: String(totalOpen) }),
        label: t.con_ch_exc_total,
        tone: totalOpen > 0 ? 'clay' : 'green',
      }}
      note={onSelectSponsor ? t.con_ch_mda_note : undefined}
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
        summary={fill(t.con_ch_mda_summary, {
          n: String(data.length),
          members: String(totalMembers),
          open: String(totalOpen),
        })}
      />
    </ChartCard>
  )
}
