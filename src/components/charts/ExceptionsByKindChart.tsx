import { useLatestCycleExceptions } from '../../api/charts'
import { monthName, titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { HBars } from './svg'

/**
 * Exceptions on the latest cycle, by kind.
 *
 * The bars count every exception raised in the cycle, resolved or not; the
 * caption says how many are still open. The kinds are the server's own
 * (`unmatched`, `no_deduction`, `wrong_amount`, `left_service`), labelled in
 * plain words — an unknown kind falls back to its wire name rather than
 * being dropped. Roles: Amina, Musa, Ngozi, Ibrahim (their own sponsor) and
 * Ops (a sponsor the wiring passes in). The assessor holds no
 * `SPONSOR_READ`, so this renders nothing for them and fires no query.
 *
 * Wiring: Dashboard (`src/surfaces/console/screens/Dashboard.tsx`,
 * `ConsoleDashboard`) beside the deduction-cycle panel, and/or Recon
 * (`src/surfaces/console/screens/Recon.tsx`, `ConsoleRecon`) above the
 * exceptions queue — `sponsorId` is the dashboard's `dash.sponsor.id`.
 */
const KIND_LABELS: Record<string, string> = {
  unmatched: 'No matching member',
  no_deduction: 'No deduction taken',
  wrong_amount: 'Wrong amount',
  left_service: 'Left service',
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

  const rows = data.byKind.map((k) => ({
    label: KIND_LABELS[k.kind] ?? titleCase(k.kind),
    value: k.count,
    color: C.ochre,
  }))
  const summary = `Exceptions in the ${monthName(data.cyclePeriod)} cycle, by kind: ${rows
    .map((r) => `${r.value} ${r.label.toLowerCase()}`)
    .join(', ')}. ${data.open} of ${data.total} still open.`

  return (
    <ChartCard
      title="EXCEPTIONS BY KIND"
      sub={`${data.open} still open of ${data.total} raised · ${monthName(data.cyclePeriod)} cycle`}
      state="ready"
    >
      <HBars rows={rows} summary={summary} />
    </ChartCard>
  )
}
