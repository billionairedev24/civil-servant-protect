import { BATCH_STATUSES, useBatchStatusCounts } from '../../api/charts'
import { titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { Donut } from './svg'

/**
 * Payroll batches by lifecycle status.
 *
 * A donut over the batch history the schedule screen already lists:
 * draft → authorised → submitted → remitted → reconciled. The colour
 * deepens as a batch moves through the lifecycle; a draft is grey because
 * nothing has been asked of payroll yet. Reversal batches are counted with
 * the rest — they carry a status like any other batch. Roles: Amina, Musa,
 * Ngozi, Ibrahim (their own sponsor) and Ops (a sponsor the wiring passes
 * in). The assessor holds no `SPONSOR_READ`, so this renders nothing for
 * them and fires no query.
 *
 * Wiring: Schedule (`src/surfaces/console/screens/Schedule.tsx`,
 * `ConsoleSchedule`) above the batch history, and/or Reports
 * (`src/surfaces/console/screens/Admin.tsx`, `ConsoleReports`) —
 * `sponsorId` is the dashboard's `dash.sponsor.id`.
 */
const BATCH_COLORS: Record<string, string> = {
  draft: C.ghost2,
  authorised: C.ochre,
  submitted: C.gSoft,
  remitted: C.gBright2,
  reconciled: C.g,
}

export function BatchStatusChart({ sponsorId }: { sponsorId: string }) {
  const { allowed, loading, failed, data } = useBatchStatusCounts(sponsorId)
  if (!allowed) return null
  if (loading) {
    return <ChartCard title="BATCHES BY STATUS" state="loading" />
  }
  if (failed) {
    return <ChartCard title="BATCHES BY STATUS" state="failed" />
  }
  if (!data) return null
  if (data.total === 0) {
    return (
      <ChartCard
        title="BATCHES BY STATUS"
        state="empty"
        emptyText="No batches built yet — the first batch appears here once a preparer builds it."
      />
    )
  }

  const segments = BATCH_STATUSES.map((status) => ({
    label: titleCase(status),
    value: data.counts.find((c) => c.status === status)?.count ?? 0,
    color: BATCH_COLORS[status] ?? C.mut,
  }))
  const summary = `Payroll batches by status: ${segments
    .map((s) => `${s.value} ${s.label.toLowerCase()}`)
    .join(', ')}. ${data.total} batches in total.`

  return (
    <ChartCard
      title="BATCHES BY STATUS"
      sub={`${data.total} batches in the history, from draft to reconciled`}
      state="ready"
    >
      <Donut segments={segments} total={data.total} centreLabel="batches" summary={summary} />
    </ChartCard>
  )
}
