import { useQuery } from '@tanstack/react-query'
import { useAuth } from './auth'
import { periodLabel } from './format'
import { useApi } from './provider'
import {
  keys,
  useCycles,
  useExceptionsSummary,
  usePayrollBatches,
  useRemittances,
  useSponsorBenefitCases,
  useSponsors,
} from './queries'
import type { SponsorSummary } from './types'

/**
 * Chart data, read through the same endpoints the screens already use.
 *
 * Every hook here is gated twice: the component renders nothing when the
 * signed-in role may not see the data (`allowed` is false), and the query
 * itself never fires in that case — a sponsor-scoped read is passed an empty
 * sponsor id, which disables it, and a scheme-wide read is passed
 * `enabled: false`. A chart a role cannot see must not produce a 403 in the
 * network log, only an absence on screen.
 *
 * No value here is computed from anything but an API response. Where the
 * server gives a summary (exceptions by kind, paid-this-year counts) the
 * chart shows the server's figure; where it gives rows (remittances, batches,
 * cases) the chart counts those rows. Nothing is invented to fill a gap — a
 * chart whose endpoint does not exist is left out, not faked.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ChartData<T> {
  /**
   * False when the signed-in role may not see this data at all. The component
   * renders nothing and no query fires. This is a permission answer, not a
   * loading state — so it is separate from `data` being undefined, which means
   * the read has not answered yet.
   */
  allowed: boolean
  loading: boolean
  failed: boolean
  data: T | undefined
}

function chart<T>(
  allowed: boolean,
  loading: boolean,
  failed: boolean,
  data: T | undefined,
): ChartData<T> {
  return { allowed, loading, failed, data }
}

/**
 * The sponsor id a read may be fired with.
 *
 * An empty id disables every sponsor-scoped hook in `queries.ts` (they test
 * for a UUID before enabling), so passing '' is how a chart says "do not ask".
 */
function gatedSponsorId(sponsorId: string, allowed: boolean): string {
  return allowed && UUID.test(sponsorId) ? sponsorId : ''
}

/**
 * A query that is disabled has `isPending` true and `fetchStatus` 'idle'.
 * "Loading" is only the state where a request is actually in flight — a
 * disabled query is not loading, it is not asked.
 */
function isLoading(isPending: boolean, fetchStatus: string): boolean {
  return isPending && fetchStatus === 'fetching'
}

// ── Contributions by month ───────────────────────────────────────────────────

/**
 * One month's money, as the ledger has it.
 *
 * `receivedMinor` is what was actually credited to members, not what a bank
 * statement quoted — see the remittances endpoint. Oldest first, because a
 * bar chart reads left to right.
 */
export interface MonthContribution {
  period: string
  label: string
  scheduledMinor: number
  receivedMinor: number
  varianceMinor: number
  state: string
}

/**
 * Contributions received by month, for one sponsor.
 *
 * Source: `GET /v1/sponsors/{id}/remittances` (`PERM_SPONSOR_READ`, sponsor
 * scope asserted — `csp_admin` reads a sponsor through the scope bypass).
 * The endpoint returns the last 12 cycles, newest first; the chart reverses
 * them. Roles: Amina, Musa, Ngozi, Ibrahim (their own sponsor); Ops (a
 * sponsor the wiring passes in). The assessor holds no `SPONSOR_READ`, so
 * `allowed` is false and nothing fires.
 */
export interface ChartRange {
  from?: string
  to?: string
}

export function useMonthlyContributions(
  sponsorId: string,
  range: ChartRange = {},
): ChartData<MonthContribution[]> {
  const { can } = useAuth()
  const { live } = useApi()
  const allowed = can('SPONSOR_READ')
  const query = useRemittances(gatedSponsorId(sponsorId, allowed), {
    from: range.from || undefined,
    to: range.to || undefined,
    limit: 24,
  })
  const months = query.data?.remittances
    .slice()
    .sort((a, b) => a.period.localeCompare(b.period))
    .map((r) => ({
      period: r.period,
      label: periodLabel(r.period),
      scheduledMinor: r.scheduledMinor,
      receivedMinor: r.receivedMinor,
      varianceMinor: r.varianceMinor,
      state: r.state,
    }))
  return chart(
    allowed,
    allowed && isLoading(query.isPending, query.fetchStatus),
    allowed && live && query.isError,
    allowed ? months : undefined,
  )
}

// ── Batches by lifecycle status ──────────────────────────────────────────────

/** The batch lifecycle, in the order a batch moves through it. */
export const BATCH_STATUSES = ['draft', 'authorised', 'submitted', 'remitted', 'reconciled'] as const

export interface StatusCount {
  status: string
  count: number
}

export interface BatchStatusCounts {
  total: number
  counts: StatusCount[]
}

/**
 * Payroll batches by lifecycle status, for one sponsor.
 *
 * Source: `GET /v1/sponsors/{id}/payroll-batches` (`PERM_SPONSOR_READ`). The
 * list the schedule screen already reads; the chart counts the batches it
 * returns, newest month first, including reversal batches (they carry their
 * own status like any other). Roles: as `useMonthlyContributions`.
 */
export function useBatchStatusCounts(
  sponsorId: string,
  range: ChartRange = {},
): ChartData<BatchStatusCounts> {
  const { can } = useAuth()
  const { live } = useApi()
  const allowed = can('SPONSOR_READ')
  const query = usePayrollBatches(gatedSponsorId(sponsorId, allowed))
  const allBatches = query.data?.batches ?? []
  const batches = allBatches.filter(
    (b) =>
      (!range.from || b.payrollMonth >= range.from) &&
      (!range.to || b.payrollMonth <= range.to),
  )
  const data =
    query.data === undefined
      ? undefined
      : {
          total: batches.length,
          counts: BATCH_STATUSES.map((status) => ({
            status,
            count: batches.filter((b) => b.status === status).length,
          })),
        }
  return chart(
    allowed,
    allowed && isLoading(query.isPending, query.fetchStatus),
    allowed && live && query.isError,
    allowed ? data : undefined,
  )
}

export interface RangeExceptionRow {
  kind: string
  total: number
  open: number
  resolved: number
}

export interface RangeExceptionsSummary {
  open: number
  resolved: number
  total: number
  byKind: RangeExceptionRow[]
}

/** Exceptions aggregated over an explicit `[from, to]` date range, split open vs resolved. */
export function useRangeExceptions(
  sponsorId: string,
  range: ChartRange = {},
): ChartData<RangeExceptionsSummary> {
  const { can } = useAuth()
  const { live } = useApi()
  const allowed = can('SPONSOR_READ')
  const query = useExceptionsSummary(gatedSponsorId(sponsorId, allowed), {
    from: range.from || undefined,
    to: range.to || undefined,
  })
  const d = query.data
  const data: RangeExceptionsSummary | undefined = d
    ? {
        total: d.total,
        open: d.open,
        resolved: d.resolved,
        byKind: Object.entries(d.byKind)
          .map(([kind, total]) => ({
            kind,
            total: Number(total),
            open: Number(d.openByKind?.[kind] ?? 0),
            resolved: Number(d.resolvedByKind?.[kind] ?? 0),
          }))
          .sort((a, b) => b.total - a.total),
      }
    : undefined
  return chart(
    allowed,
    allowed && isLoading(query.isPending, query.fetchStatus),
    allowed && live && query.isError,
    allowed ? data : undefined,
  )
}

/** Multi-MDA comparison for CSP back-office staff. */
export function useMdaComparison(): ChartData<SponsorSummary[]> {
  const { can } = useAuth()
  const { live } = useApi()
  const allowed = can('SPONSOR_READ')
  const query = useSponsors()
  const data = query.data?.sponsors
    .slice()
    .sort((a, b) => b.scheduledMinor - a.scheduledMinor || b.membersCount - a.membersCount)
  return chart(
    allowed,
    allowed && isLoading(query.isPending, query.fetchStatus),
    allowed && live && query.isError,
    allowed ? data : undefined,
  )
}

// ── Exceptions by kind ───────────────────────────────────────────────────────

/**
 * Exceptions on the latest cycle, by kind.
 *
 * `byKind` counts every exception raised in the cycle, resolved or not — the
 * `cycle_exception_summary` view aggregates all of them, while `open` counts
 * only the unresolved ones. So the chart shows what went wrong and the
 * caption says how much of it is still open.
 */
export interface ExceptionsByKind {
  cyclePeriod: string
  open: number
  total: number
  byKind: { kind: string; count: number }[]
}

/**
 * Exceptions by kind on the latest cycle, for one sponsor.
 *
 * Source: `GET /v1/sponsors/{id}/cycles` for the latest cycle, then
 * `GET /v1/sponsors/{id}/reconciliation/{cycleId}` for its summary — both
 * `PERM_SPONSOR_READ`. The reconciliation read reuses the same query key the
 * Recon screen uses, so it dedupes with that screen's fetch rather than
 * asking twice. Roles: as `useMonthlyContributions`; Ops reads a sponsor
 * through the scope bypass, so this works for Ops where a dashboard-derived
 * chart would not (the dashboard endpoint refuses an unscoped session).
 */
export function useLatestCycleExceptions(sponsorId: string): ChartData<ExceptionsByKind> {
  const { can } = useAuth()
  const { api, live } = useApi()
  const allowed = can('SPONSOR_READ')
  const gated = gatedSponsorId(sponsorId, allowed)
  const cycles = useCycles(gated)
  const latest = cycles.data?.cycles[0]
  // The same key `useReconciliation` uses, so this read and the Recon
  // screen's share one fetch. Disabled until a cycle id exists — a request
  // for `/reconciliation/` with no id would be a 404 nobody caused.
  const recon = useQuery({
    queryKey: keys.reconciliation(gated, latest?.cycleId ?? ''),
    queryFn: () => api!.reconciliation(gated, latest!.cycleId),
    staleTime: 15_000,
    enabled: api !== null && UUID.test(gated) && latest !== undefined,
  })
  const summary = recon.data?.summary
  const data =
    summary === undefined || latest === undefined
      ? undefined
      : {
          cyclePeriod: latest.period,
          open: summary.open,
          total: summary.total,
          byKind: Object.entries(summary.byKind)
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .map(([kind, count]) => ({ kind, count: Number(count) })),
        }
  return chart(
    allowed,
    allowed &&
      (isLoading(cycles.isPending, cycles.fetchStatus) ||
        isLoading(recon.isPending, recon.fetchStatus)),
    allowed && live && (cycles.isError || recon.isError),
    allowed ? data : undefined,
  )
}

// ── Benefit cases by status ──────────────────────────────────────────────────

/** The benefit-case lifecycle, in the order a case moves through it. */
export const BENEFIT_CASE_STATUSES = ['reported', 'verifying', 'approved', 'paid', 'declined'] as const

export interface BenefitCaseCounts {
  total: number
  byStatus: StatusCount[]
  /** Sponsor scope only: families paid this year, as the server counts them. */
  paidThisYear?: number
  /** Scheme-wide queue only: documents the queue is still waiting on. */
  outstandingDocs?: number
}

/**
 * Benefit cases by status, in one of two scopes — never both, never mixed.
 *
 * Sponsor scope (`scope: 'sponsor'`) reads
 * `GET /v1/sponsors/{id}/benefit-cases` (`PERM_SPONSOR_READ`): the thin
 * projection, no amount, no cause, no documents — so the chart is counts
 * only. Roles: Amina, Musa, Ngozi, Ibrahim (their own sponsor); Ops (a
 * sponsor the wiring passes in).
 *
 * Scheme-wide scope (`scope: 'scheme'`) reads `GET /v1/benefit-cases`
 * (`PERM_BENEFIT_CASE_READ_ANY`): the benefit officer's queue across every
 * MDA. The queue carries no amounts at all, so this chart is case volumes
 * only — never money. Roles: assessor, Ops. Note the queue lists open cases
 * only: a paid case leaves the queue, so `paid` is always 0 here and the
 * chart says so rather than implying no family was ever paid.
 */
export function useBenefitCaseCounts(
  scope: 'sponsor' | 'scheme',
  sponsorId?: string,
): ChartData<BenefitCaseCounts> {
  const { can } = useAuth()
  const { api, live } = useApi()
  const sponsorAllowed = scope === 'sponsor' && can('SPONSOR_READ')
  const schemeAllowed = scope === 'scheme' && can('BENEFIT_CASE_READ_ANY')
  const allowed = sponsorAllowed || schemeAllowed
  const sponsorQuery = useSponsorBenefitCases(gatedSponsorId(sponsorId ?? '', sponsorAllowed))
  const queueQuery = useQuery({
    queryKey: keys.benefitCaseQueue(),
    queryFn: () => api!.benefitCaseQueue(),
    staleTime: 30_000,
    enabled: api !== null && schemeAllowed,
  })

  let data: BenefitCaseCounts | undefined
  if (sponsorAllowed && sponsorQuery.data !== undefined) {
    const cases = sponsorQuery.data.cases
    data = {
      total: cases.length,
      byStatus: BENEFIT_CASE_STATUSES.map((status) => ({
        status,
        count: cases.filter((c) => c.status === status).length,
      })),
      paidThisYear: sponsorQuery.data.paidThisYear,
    }
  } else if (schemeAllowed && queueQuery.data !== undefined) {
    const cases = queueQuery.data.cases
    data = {
      total: cases.length,
      byStatus: BENEFIT_CASE_STATUSES.map((status) => ({
        status,
        count: cases.filter((c) => c.status === status).length,
      })),
      outstandingDocs: cases.reduce((sum, c) => sum + c.outstandingDocs, 0),
    }
  }
  return chart(
    allowed,
    allowed &&
      (isLoading(sponsorQuery.isPending, sponsorQuery.fetchStatus) ||
        isLoading(queueQuery.isPending, queueQuery.fetchStatus)),
    allowed && live && (sponsorQuery.isError || queueQuery.isError),
    allowed ? data : undefined,
  )
}
