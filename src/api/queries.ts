import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { CspApi } from './client'
import { useApi } from './provider'
import type {
  AssistedJoining, AuditEntry, BenefitCase, BenefitCaseQueueItem, BenefitSchedule, BeneficiarySet,
  ConsoleUser, DebitRun,
  Dependant, Leaver,
  Ledger, MemberSummary, MyBenefitCase, ProtectionCard, Reconciliation, Remittance, RollFile,
  Roster,
  ScheduleBatch, ScheduleRow, SponsorBenefitCases, SponsorDashboard,
} from './types'

/**
 * Query keys in one place, so an invalidation cannot miss a screen.
 *
 * Hierarchical on purpose: invalidating `keys.member()` after a beneficiary
 * change refreshes the dashboard's attention list too, because that list is
 * server-ranked and a confirmed set removes one of its entries.
 */
export const keys = {
  session: () => ['session'] as const,
  member: () => ['member'] as const,
  summary: () => [...keys.member(), 'summary'] as const,
  contributions: (params: object = {}) => [...keys.member(), 'contributions', params] as const,
  card: () => [...keys.member(), 'card'] as const,
  beneficiaries: () => [...keys.member(), 'beneficiaries'] as const,
  benefitCases: () => [...keys.member(), 'benefit-cases'] as const,
  schedule: () => ['products', 'schedule'] as const,
  dependants: () => [...keys.member(), 'dependants'] as const,
  benefitCase: (ref: string) => ['benefit-case', ref] as const,
  sponsor: () => ['sponsor'] as const,
  dashboard: () => [...keys.sponsor(), 'dashboard'] as const,
  roster: (sponsorId: string, search: string) => [...keys.sponsor(), 'roster', sponsorId, search] as const,
  benefitCaseQueue: () => ['benefit-cases', 'queue'] as const,
  sponsorBenefitCases: (sponsorId: string) => [...keys.sponsor(), 'benefit-cases', sponsorId] as const,
  leavers: (sponsorId: string) => [...keys.sponsor(), 'leavers', sponsorId] as const,
  debitRun: (sponsorId: string) => [...keys.sponsor(), 'debit', sponsorId] as const,
  consoleUsers: (sponsorId: string) => [...keys.sponsor(), 'users', sponsorId] as const,
  remittances: (sponsorId: string) => [...keys.sponsor(), 'remittances', sponsorId] as const,
  audit: (sponsorId: string) => [...keys.sponsor(), 'audit', sponsorId] as const,
  scheduleBatch: (batchId: string) => [...keys.sponsor(), 'schedule', batchId] as const,
  rollFile: (batchId: string) => [...keys.sponsor(), 'roll-file', batchId] as const,
  reconciliation: (sponsorId: string, cycleId: string) =>
    [...keys.sponsor(), 'reconciliation', sponsorId, cycleId] as const,
}

/**
 * Options shared by every read.
 *
 * `placeholderData` rather than `initialData`: the fixture shows immediately and
 * the query still runs, so the cache never treats hard-coded data as fresh. When
 * `VITE_API_URL` is unset the query is disabled and the placeholder is simply
 * what the screen renders — which is how the whole fixture demo keeps working
 * without a single conditional at any call site.
 *
 * Each hook calls `useQuery` directly rather than going through a wrapper: the
 * options differ per resource in ways that matter (a protection card is good for
 * ninety days, an exception queue is not), and a concrete type here keeps
 * `placeholderData` honest about the shape it is standing in for.
 */
function shared<T>(api: CspApi | null, fixture: T) {
  return { enabled: api !== null, placeholderData: fixture }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The same, for a read addressed to one sponsor.
 *
 * Screens take the sponsor's id from the dashboard, and the dashboard stands in
 * the fixture until the real one lands — so for that moment the id in hand is
 * `fixture-federal`, and a request fired with it asks the API about a sponsor
 * that does not exist. Waiting for an id the server could have issued costs a
 * fraction of a second and removes a 500 nobody caused.
 */
function sharedForSponsor<T>(api: CspApi | null, fixture: T, sponsorId: string) {
  return { enabled: api !== null && UUID.test(sponsorId), placeholderData: fixture }
}

// ── Member ───────────────────────────────────────────────────────────────────

export function useSummary(fixture: MemberSummary): UseQueryResult<MemberSummary> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.summary(),
    queryFn: () => api!.summary(),
    ...shared(api, fixture),
  })
}

export function useContributions(
  fixture: Ledger,
  params: { from?: string; to?: string; limit?: number } = {},
): UseQueryResult<Ledger> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.contributions(params),
    queryFn: () => api!.contributions(params),
    ...shared(api, fixture),
  })
}

/**
 * The protection card.
 *
 * Long stale time: the QR is a signed token valid for ninety days, so re-fetching
 * it on a glance is pure waste — and this is the one screen most likely to be
 * opened at a hospital gate on a bad connection.
 */
export function useCard(fixture: ProtectionCard): UseQueryResult<ProtectionCard> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.card(),
    queryFn: () => api!.card(),
    staleTime: 60 * 60_000,
    ...shared(api, fixture),
  })
}

export function useBeneficiaries(fixture: BeneficiarySet): UseQueryResult<BeneficiarySet> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.beneficiaries(),
    queryFn: () => api!.beneficiaries(),
    ...shared(api, fixture),
  })
}

/**
 * The member's benefit-case list.
 *
 * Read before the detail, because the detail needs a reference and the app has
 * no other way to learn one. A member with no cases gets an empty list, which
 * the tracking screen renders as "nothing open" rather than as an error.
 */
export function useMyBenefitCases(fixture: { cases: MyBenefitCase[] }): UseQueryResult<{ cases: MyBenefitCase[] }> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.benefitCases(),
    queryFn: () => api!.myBenefitCases(),
    ...shared(api, fixture),
  })
}

export function useBenefitCase(ref: string, fixture: BenefitCase): UseQueryResult<BenefitCase> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.benefitCase(ref),
    queryFn: () => api!.benefitCase(ref),
    ...shared(api, fixture),
    // The reference comes from a list that has to load first. Asking for
    // `/v1/benefit-cases/` in the meantime is a guaranteed 404 and, worse, one that
    // would put the screen into its failed state for a second.
    enabled: api !== null && ref !== '',
  })
}

/**
 * Replace the beneficiary set.
 *
 * No optimistic update. Everywhere else optimism is a kindness; here the server
 * may refuse the whole set for not totalling 100, and showing a member a split
 * that was not saved — on the one record their family depends on — is the worst
 * possible place to be briefly wrong.
 */
export function useReplaceBeneficiaries() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (people: { name: string; relation: string; msisdn?: string; sharePct: number }[]) =>
      api!.replaceBeneficiaries(people),
    // The dashboard's attention list is server-ranked and mentions this set, so
    // the whole member branch goes rather than just the one key.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.member() }),
  })
}

export function useConfirmBeneficiaries() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api!.confirmBeneficiaries(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.member() }),
  })
}

/**
 * The benefit schedule.
 *
 * <p>Long stale time and no polling: a price list changes when a policy wording
 * does, which is not during somebody's session. Shared by every screen that
 * shows what a tier pays out, so the phone and the web app cannot quote
 * different figures for the same cover.
 */
export function useSchedule(fixture: BenefitSchedule) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.schedule(),
    queryFn: () => api!.schedule(),
    staleTime: 24 * 60 * 60_000,
    ...shared(api, fixture),
  })
}

/** The family cover: who is on it, and who was taken off. */
export function useDependants(fixture: { dependants: Dependant[] }) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.dependants(),
    queryFn: () => api!.dependants(),
    ...shared(api, fixture),
  })
}

/**
 * Add somebody to the cover.
 *
 * <p>No optimistic row. The price is the server's to quote — showing a member a
 * premium this client worked out, on the screen where they are deciding what to
 * pay, is being confidently wrong about money.
 */
export function useAddDependant() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { name: string; relation: string; dob: string }) => api!.addDependant(body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.member() }),
  })
}

export function useRemoveDependant() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (dependantId: string) => api!.removeDependant(dependantId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.member() }),
  })
}

// ── Sponsor console ──────────────────────────────────────────────────────────

/**
 * The console's home screen.
 *
 * Polled, unlike anything member-side: an officer leaves this open while a
 * colleague works the same queue, and a count that is five minutes stale is how
 * two people resolve the same exception twice.
 */
export function useSponsorDashboard(fixture: SponsorDashboard): UseQueryResult<SponsorDashboard> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.dashboard(),
    queryFn: () => api!.sponsorDashboard(),
    staleTime: 15_000,
    refetchInterval: 60_000,
    ...shared(api, fixture),
  })
}

export function useReconciliation(
  sponsorId: string,
  cycleId: string,
  fixture: Reconciliation,
): UseQueryResult<Reconciliation> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.reconciliation(sponsorId, cycleId),
    queryFn: () => api!.reconciliation(sponsorId, cycleId),
    staleTime: 15_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/**
 * The member roster.
 *
 * Keyed on the search term, so typing does not throw away the unfiltered list —
 * clearing the box paints the full roster instantly from cache while the
 * request for it runs.
 */
export function useRoster(
  sponsorId: string,
  search: string,
  fixture: Roster,
): UseQueryResult<Roster> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.roster(sponsorId, search),
    queryFn: () => api!.roster(sponsorId, search || undefined),
    // A roster of eight thousand does not change while somebody reads it, and
    // re-fetching on every keystroke's debounce would be the expensive part.
    staleTime: 60_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/** The benefit officer's queue. A different role, reading every sponsor's benefit cases. */
export function useBenefitCaseQueue(
  fixture: { cases: BenefitCaseQueueItem[] },
): UseQueryResult<{ cases: BenefitCaseQueueItem[] }> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.benefitCaseQueue(),
    queryFn: () => api!.benefitCaseQueue(),
    staleTime: 30_000,
    ...shared(api, fixture),
  })
}

/**
 * The benefit officer's decision on one benefit case.
 *
 * No optimistic state. A case that shows "approved" for a moment and then goes
 * back to verification — on the screen where somebody is deciding whether a
 * family is paid — is worse than a second's wait.
 */
export function useDecideBenefitCase(ref: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { decision: 'approve' | 'decline' | 'request_more'; note: string; amountMinor?: number }) =>
      api!.decideBenefitCase(ref, body),
    onSuccess: () => {
      // The queue's counts and this case's own record both moved.
      queryClient.invalidateQueries({ queryKey: keys.benefitCaseQueue() })
      queryClient.invalidateQueries({ queryKey: keys.benefitCase(ref) })
    },
  })
}

/**
 * Sending the money. Held by operations, never by the benefit officer who decided it.
 *
 * The case reference is the idempotency key server-side, so a double-click
 * cannot pay twice — which is the one mistake here that cannot be undone by
 * editing a row.
 */
export function usePayBenefitCase(ref: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { bankCode: string; accountNumber: string }) => api!.payBenefitCase(ref, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.benefitCaseQueue() })
      queryClient.invalidateQueries({ queryKey: keys.benefitCase(ref) })
    },
  })
}

/** Benefit cases on this sponsor's members. Thin, by design — see SponsorBenefitCase. */
export function useSponsorBenefitCases(sponsorId: string, fixture: SponsorBenefitCases): UseQueryResult<SponsorBenefitCases> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.sponsorBenefitCases(sponsorId),
    queryFn: () => api!.sponsorBenefitCases(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/**
 * Send a month's schedule.
 *
 * <p>No optimistic anything. This is the instruction that decides what a
 * payroll office deducts from eight thousand salaries, and the server answers
 * with a batch to watch rather than a result.
 */
export function useUploadSchedule(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { period: string; filename: string; rows: ScheduleRow[] }) =>
      api!.uploadSchedule(sponsorId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/**
 * Watch a load.
 *
 * Polled every second while it runs and not at all once it is done — an officer
 * who uploaded a million rows is watching this number, and one who uploaded
 * eight thousand has already looked away.
 */
export function useScheduleBatch(
  sponsorId: string,
  batchId: string | null,
): UseQueryResult<ScheduleBatch> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.scheduleBatch(batchId ?? ''),
    queryFn: () => api!.scheduleBatch(sponsorId, batchId!),
    enabled: api !== null && batchId !== null,
    refetchInterval: (query) =>
      query.state.data?.state === 'staged' ? 1_000 : false,
  })
}

/**
 * The signed roll file for a load.
 *
 * Polled while it is neither there nor failed, because it is produced in a step
 * *after* the one that marks the batch complete — an officer watching the load
 * finish would otherwise see "no roll file" and reasonably conclude there is
 * not going to be one.
 */
export function useRollFile(
  sponsorId: string,
  batchId: string | null,
): UseQueryResult<RollFile> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.rollFile(batchId ?? ''),
    queryFn: () => api!.rollFile(sponsorId, batchId!),
    enabled: api !== null && batchId !== null,
    refetchInterval: (query) => {
      const data = query.state.data
      if (!data) return 1_000
      return data.objectKey === null && data.error === null ? 1_000 : false
    },
  })
}

/**
 * HR-assisted joining (§4.3): enrol one worker, verified in person.
 *
 * <p>Invalidates the whole sponsor rather than the roster alone: a new member
 * changes the headline count on the dashboard and adds one to "no beneficiary
 * named", and an officer who has just enrolled somebody is about to look at
 * both.
 */
export function useAssistedJoining(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: AssistedJoining) => api!.assistedJoining(sponsorId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/**
 * Who has come off the schedule.
 *
 * <p>Its own read rather than a filter over the roster: the roster is one page
 * of eight thousand people ordered by name, and the leavers an officer is
 * chasing are the handful whose grace runs out next.
 */
export function useLeavers(sponsorId: string, fixture: { leavers: Leaver[] }) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.leavers(sponsorId),
    queryFn: () => api!.leavers(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/**
 * Take somebody off the schedule.
 *
 * <p>Invalidates the sponsor rather than the leaver list alone — the roster's
 * "not deducted" count drops by one, because a leaver is no longer a collection
 * that failed.
 */
export function useLeave(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { memberId: string; reason: Leaver['reason']; lastDay: string }) =>
      api!.leave(sponsorId, input.memberId, { reason: input.reason, lastDay: input.lastDay }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/**
 * The direct-debit run.
 *
 * <p>Polled while an officer watches it, like the dashboard: a debit rail
 * answers the same day, so these numbers move during the morning somebody is
 * looking at them.
 */
export function useDebitRun(sponsorId: string, fixture: DebitRun) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.debitRun(sponsorId),
    queryFn: () => api!.debitRun(sponsorId),
    staleTime: 30_000,
    refetchInterval: 120_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/**
 * Take an export.
 *
 * <p>A mutation rather than a query, because it is an action somebody takes and
 * not state a screen holds: nothing should re-fetch a 400-kilobyte CSV because
 * a window regained focus.
 */
export function useReport(sponsorId: string) {
  const { api } = useApi()
  return useMutation({
    mutationFn: (input: { kind: string; period?: string }) =>
      api!.report(sponsorId, input.kind, input.period),
  })
}

/** The money, month by month. */
export function useRemittances(sponsorId: string, fixture: { remittances: Remittance[] }) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.remittances(sponsorId),
    queryFn: () => api!.remittances(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/**
 * Who can act for this sponsor.
 *
 * <p>Admin only, and the server enforces it — a viewer opening the settings
 * screen sees the fixture standing in and a notice, not somebody else's list of
 * who holds authority.
 */
export function useConsoleUsers(sponsorId: string, fixture: { users: ConsoleUser[] }) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.consoleUsers(sponsorId),
    queryFn: () => api!.consoleUsers(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/** The sponsor's own audit trail. */
export function useAuditTrail(sponsorId: string, fixture: { entries: AuditEntry[] }) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.audit(sponsorId),
    queryFn: () => api!.auditTrail(sponsorId),
    staleTime: 30_000,
    ...sharedForSponsor(api, fixture, sponsorId),
  })
}

/** The maker's half. */
export function useProposeResolution() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { exceptionId: string; action: string; note: string }) =>
      api!.proposeResolution(input.exceptionId, input.action, input.note),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/** The checker's half. Refused if you are the one who proposed it. */
export function useResolveException() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { exceptionId: string; note: string; matchTo?: string }) =>
      api!.resolveException(input.exceptionId, input.note, input.matchTo),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

export function useCloseCycle() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { sponsorId: string; cycleId: string }) =>
      api!.closeCycle(input.sponsorId, input.cycleId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}
