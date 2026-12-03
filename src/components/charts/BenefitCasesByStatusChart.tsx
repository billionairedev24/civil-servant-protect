import { BENEFIT_CASE_STATUSES, useBenefitCaseCounts } from '../../api/charts'
import { titleCase } from '../../api/live'
import { C } from '../../theme/tokens'
import { ChartCard } from './ChartCard'
import { HBars } from './svg'

/**
 * Benefit cases by status, in one of two scopes — never both, never mixed.
 *
 * Sponsor scope (`scope="sponsor"`) counts the sponsor's own cases from the
 * thin projection (`GET /v1/sponsors/{id}/benefit-cases`): no amount, no
 * cause, no documents — so the chart is counts only, and the caption names
 * how many families were paid this year as a count, never as money. Roles:
 * Amina, Musa, Ngozi, Ibrahim (their own sponsor) and Ops (a sponsor the
 * wiring passes in).
 *
 * Scheme-wide scope (`scope="scheme"`) counts the benefit officer's queue
 * across every MDA (`GET /v1/benefit-cases`): case volumes only, never money
 * — the queue carries no amounts at all. Roles: assessor, Ops. The queue
 * lists open cases only: a paid case leaves it, so the paid bar is always
 * zero here and the note below says so, rather than implying no family was
 * ever paid.
 *
 * A role without the scope's permission renders nothing and fires no query:
 * a sponsor officer mounted on the scheme scope sees nothing, and an
 * assessor mounted on the sponsor scope sees nothing.
 *
 * Wiring: sponsor scope — Reports (`src/surfaces/console/screens/Admin.tsx`,
 * `ConsoleReports`), `sponsorId` is the dashboard's `dash.sponsor.id`.
 * Scheme scope — Assessing (`src/surfaces/console/screens/Assessing.tsx`,
 * `ConsoleAssessing`) above the queue, with no `sponsorId`.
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
  const summary = `Benefit cases by status: ${rows
    .map((r) => `${r.value} ${r.label.toLowerCase()}`)
    .join(', ')}.`

  return (
    <ChartCard title="BENEFIT CASES BY STATUS" sub={sub} state="ready">
      <HBars rows={rows} summary={summary} />
      {scope === 'scheme' && (
        <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 10 }}>
          Open queue only — a paid case leaves the queue, so paid is always 0 here.
        </div>
      )}
    </ChartCard>
  )
}
