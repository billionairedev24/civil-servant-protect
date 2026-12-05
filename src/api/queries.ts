import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import type { CspApi } from './client'
/*
 * The session decides which dashboard a console may call, so the query hooks
 * read it — which makes this module and auth.tsx import each other. That
 * cycle is safe: neither module touches the other's binding while it is being
 * evaluated; both are used only inside function bodies, after both have loaded.
 */
import { useAuth } from './auth'
import { useApi } from './provider'
import type {
  AssistedJoining, Attention, BatchDetail, BatchView, BenefitAmountHistoryEntry, BenefitAmounts, BenefitCase,
  BenefitCaseQueueItem, BeneficiarySet,
  ConsentReadBack, CycleRow, DataExchange, DemoOutbox, DemoResetResult, ExceptionDetail, ExceptionRangeSummary, IngestResult, Leaver,
  Ledger, MandateRegister, MandateView, MemberDetail, MemberSummary, MyBenefitCase, OutboxMessage, PayrollBatches, ProtectionCard, ReconcileResult, Reconciliation, ReviewItem, RollFile,
  Roster,
  ScheduleBatch, ScheduleLoads, ScheduleRow, SchemeDashboard, SponsorBenefitCases, SponsorDashboard, SponsorSummary, StuckIntegrationCall,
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
  myMandate: () => [...keys.member(), 'mandate'] as const,
  myConsent: (joiningId: string) => [...keys.member(), 'consent', joiningId] as const,
  demoOutbox: (msisdn: string) => ['demo', 'outbox', msisdn] as const,
  beneficiaries: () => [...keys.member(), 'beneficiaries'] as const,
  benefitCases: () => [...keys.member(), 'benefit-cases'] as const,
  schedule: () => ['products', 'schedule'] as const,
  dependants: () => [...keys.member(), 'dependants'] as const,
  benefitCase: (ref: string) => ['benefit-case', ref] as const,
  benefitAmounts: () => ['benefit-amounts'] as const,
  benefitAmountsHistory: () => ['benefit-amounts', 'history'] as const,
  sponsor: () => ['sponsor'] as const,
  sponsors: () => ['sponsor', 'list'] as const,
  dashboard: (sponsorId?: string) =>
    sponsorId ? ([...keys.sponsor(), 'dashboard', sponsorId] as const) : ([...keys.sponsor(), 'dashboard'] as const),
  schemeDashboard: () => ['scheme', 'dashboard'] as const,
  roster: (sponsorId: string, search: string, limit = 50, page = 0, filter = 'all') =>
    [...keys.sponsor(), 'roster', sponsorId, search, limit, page, filter] as const,
  memberDetail: (sponsorId: string, memberId: string) =>
    [...keys.sponsor(), 'member', sponsorId, memberId] as const,
  sponsorMemberMandate: (sponsorId: string, memberId: string) =>
    [...keys.sponsor(), 'mandate', sponsorId, memberId] as const,
  cycles: (sponsorId: string) => [...keys.sponsor(), 'cycles', sponsorId] as const,
  payrollBatches: (sponsorId: string, params: object = {}) =>
    [...keys.sponsor(), 'payroll-batches', sponsorId, params] as const,
  payrollBatch: (sponsorId: string, batchId: string) =>
    [...keys.sponsor(), 'payroll-batch', sponsorId, batchId] as const,
  mandateRegister: (sponsorId: string, mda: string) =>
    [...keys.sponsor(), 'mandates', sponsorId, mda] as const,
  benefitCaseQueue: () => ['benefit-cases', 'queue'] as const,
  sponsorBenefitCases: (sponsorId: string) => [...keys.sponsor(), 'benefit-cases', sponsorId] as const,
  leavers: (sponsorId: string) => [...keys.sponsor(), 'leavers', sponsorId] as const,
  joiningReviews: (sponsorId: string) => [...keys.sponsor(), 'joining-reviews', sponsorId] as const,
  consoleUsers: (sponsorId: string) => [...keys.sponsor(), 'users', sponsorId] as const,
  remittances: (sponsorId: string, params: object = {}) =>
    [...keys.sponsor(), 'remittances', sponsorId, params] as const,
  exceptionsSummary: (sponsorId: string, params: object = {}) =>
    [...keys.sponsor(), 'exceptions-summary', sponsorId, params] as const,
  exchanges: (sponsorId: string) => [...keys.sponsor(), 'exchanges', sponsorId] as const,
  audit: (sponsorId: string) => [...keys.sponsor(), 'audit', sponsorId] as const,
  stuckIntegrationCalls: () => ['operations', 'integration-calls', 'stuck'] as const,
  scheduleBatch: (batchId: string) => [...keys.sponsor(), 'schedule', batchId] as const,
  schedules: (sponsorId: string) => [...keys.sponsor(), 'schedules', sponsorId] as const,
  rollFile: (batchId: string) => [...keys.sponsor(), 'roll-file', batchId] as const,
  reconciliation: (sponsorId: string, cycleId: string) =>
    [...keys.sponsor(), 'reconciliation', sponsorId, cycleId] as const,
  exceptionDetail: (sponsorId: string, ref: string) =>
    [...keys.sponsor(), 'exception', sponsorId, ref] as const,
  attention: () => ['attention'] as const,
}

/**
 * Options shared by every read.
 *
 * API-only: there is no fixture to stand in, so a query with no API is
 * disabled and its data stays undefined until the API answers. Screens read
 * through `useLive` and render a loading or failed state instead of invented
 * figures.
 *
 * Each hook calls `useQuery` directly rather than going through a wrapper: the
 * options differ per resource in ways that matter (a protection card is good for
 * ninety days, an exception queue is not).
 */
function shared(api: CspApi | null) {
  return { enabled: api !== null }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The same, for a read addressed to one sponsor.
 *
 * Screens take the sponsor's id from the dashboard. Until the dashboard has
 * loaded, the id in hand is not one the server issued, and a request fired
 * with it asks the API about a sponsor that does not exist. Waiting for a
 * server-issued id costs a fraction of a second and removes a 500 nobody
 * caused.
 */
function sharedForSponsor(api: CspApi | null, sponsorId: string) {
  return { enabled: api !== null && UUID.test(sponsorId) }
}

// ── Member ───────────────────────────────────────────────────────────────────

/**
 * The member summary, gated on being signed in when the caller knows.
 *
 * The state providers mount around every screen, public ones included, so
 * an ungated call here fires before any session exists: a no-token request
 * that 401s on every cold load. Callers on signed-in screens leave the
 * default on; the providers pass their `signedIn` so nothing is fetched
 * until a session exists.
 */
export function useSummary(enabled = true): UseQueryResult<MemberSummary> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.summary(),
    queryFn: () => api!.summary(),
    ...shared(api),
    enabled: enabled && api !== null,
  })
}

export function useContributions(
  params: { from?: string; to?: string; limit?: number } = {},
): UseQueryResult<Ledger> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.contributions(params),
    queryFn: () => api!.contributions(params),
    ...shared(api),
  })
}

/**
 * The protection card.
 *
 * Long stale time: the QR is a signed token valid for ninety days, so re-fetching
 * it on a glance is pure waste — and this is the one screen most likely to be
 * opened at a hospital gate on a bad connection.
 */
export function useCard(): UseQueryResult<ProtectionCard> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.card(),
    queryFn: () => api!.card(),
    staleTime: 60 * 60_000,
    ...shared(api),
  })
}

export function useBeneficiaries(): UseQueryResult<BeneficiarySet> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.beneficiaries(),
    queryFn: () => api!.beneficiaries(),
    ...shared(api),
  })
}

/** The member's own deduction mandate: status, contribution, from when. */
export function useMyMandate(): UseQueryResult<MandateView> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.myMandate(),
    queryFn: () => api!.myMandate(),
    ...shared(api),
  })
}

/**
 * The consent record a joining made, read back.
 *
 * Joining-scoped, not member-scoped: the record is looked up by the joining
 * that made it, so the joining id has to be the one from the enrolment flow —
 * a fresh sign-in opens a new joining and reads back nothing. The screen
 * shows the 404 as "no record for this joining" rather than as a failure.
 */
export function useMyConsent(joiningId: string | null): UseQueryResult<ConsentReadBack> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.myConsent(joiningId ?? ''),
    queryFn: () => api!.joiningConsent(joiningId!),
    enabled: api !== null && joiningId !== null,
    retry: false,
  })
}

/**
 * The demo SMS outbox, polled while a code is waited for.
 *
 * Polled every two seconds while enabled, and not at all once the caller has
 * its code — the caller disables it on the found code. A 404 stops the
 * polling: the gates are closed (not the seed/demo profile, or real
 * integrations), so there is no outbox to wait for and re-asking changes
 * nothing. `retry: false` for the same reason — a closed gate is not transient.
 */
export function useDemoOutbox(
  msisdn: string | undefined,
  enabled: boolean,
): UseQueryResult<DemoOutbox> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.demoOutbox(msisdn ?? ''),
    queryFn: () => api!.demoOutbox(msisdn),
    enabled: api !== null && enabled,
    refetchInterval: (query) => (query.state.error ? false : 2_000),
    retry: false,
  })
}

/**
 * Wipe the demo database and re-seed it from empty.
 *
 * The reset changes everything every screen reads — sponsors, members,
 * cycles, batches, exceptions, benefit cases, the audit trail — so success
 * invalidates every query rather than one screen's. The console still offers
 * a reload after a reset: a screen holding a batch or case id that no longer
 * exists should not sit there looking live.
 */
export function useResetDemoData() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (confirmation: string) => api!.resetDemoData(confirmation),
    onSuccess: (_result: DemoResetResult) => queryClient.invalidateQueries(),
  })
}

/**
 * The latest one-time code in the outbox, sent since the challenge was issued.
 *
 * Messages arrive oldest first, so the newest code is found by walking
 * backwards; a `notify` is never a code, and a code sent before the challenge
 * belongs to an earlier attempt. The body is the message as the member would
 * have received it — "Your Civil Servant Protect code is 123456" — so the six
 * digits are read out of it rather than assumed to be the whole body. `since`
 * is the time the challenge was issued, less a minute for clock skew and for
 * the send that happened just before the response came back.
 */
export function otpCodeFromOutbox(
  messages: OutboxMessage[],
  since: string | null,
): string | null {
  const sinceMs = since ? Date.parse(since) : 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.kind !== 'otp') continue
    if (Date.parse(message.sentAt) < sinceMs) continue
    const found = /(\d{6})/.exec(message.body)
    if (found) return found[1]
  }
  return null
}

/**
 * The member's benefit-case list.
 *
 * Read before the detail, because the detail needs a reference and the app has
 * no other way to learn one. A member with no cases gets an empty list, which
 * the tracking screen renders as "nothing open" rather than as an error.
 */
export function useMyBenefitCases(): UseQueryResult<{ cases: MyBenefitCase[] }> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.benefitCases(),
    queryFn: () => api!.myBenefitCases(),
    ...shared(api),
  })
}

export function useBenefitCase(ref: string): UseQueryResult<BenefitCase> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.benefitCase(ref),
    queryFn: () => api!.benefitCase(ref),
    ...shared(api),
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
export function useSchedule() {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.schedule(),
    queryFn: () => api!.schedule(),
    staleTime: 24 * 60 * 60_000,
    ...shared(api),
  })
}

/** The family cover: who is on it, and who was taken off. */
export function useDependants() {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.dependants(),
    queryFn: () => api!.dependants(),
    ...shared(api),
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
 *
 * Which dashboard depends on the session, and the hook itself decides — a
 * screen that fired `/sponsors/me/dashboard` for an unscoped session would
 * 403 on every console screen, which is the wall Ops hit. A sponsor-scoped
 * session reads its own MDA; an operations session reads the scheme
 * dashboard and takes the sponsor under oversight from it, so the oversight
 * screens keep working from the same shape and the same sponsor id the
 * `/{sponsorId}` endpoints take; any other session reads nothing at all.
 * The hook stays disabled until the session has loaded, so it never fires
 * the sponsor endpoint before it knows the session has no sponsor.
 */
export function useSponsors(): UseQueryResult<{ sponsors: SponsorSummary[] }> {
  const { api } = useApi()
  const { session } = useAuth()
  return useQuery({
    queryKey: keys.sponsors(),
    queryFn: () => api!.sponsors(),
    staleTime: 30_000,
    enabled: api !== null && session != null && session.permissions.includes('SPONSOR_READ'),
  })
}

export function useSponsorDashboard(selectedSponsorId?: string): UseQueryResult<SponsorDashboard> {
  const { api } = useApi()
  const { session } = useAuth()
  const hasExplicit = selectedSponsorId !== undefined && UUID.test(selectedSponsorId)
  const canRead = session?.permissions.includes('SPONSOR_READ') === true
  const fallbackSponsorId = session?.sponsorId ?? undefined
  const targetId = hasExplicit ? selectedSponsorId : fallbackSponsorId
  return useQuery({
    queryKey: keys.dashboard(targetId),
    queryFn: () => api!.sponsorDashboard(targetId),
    staleTime: 15_000,
    refetchInterval: 60_000,
    enabled: api !== null && session != null && canRead,
  })
}

/**
 * The scheme-wide dashboard for CSP back-office staff: every MDA's dashboard,
 * summed, plus the benefit-case queue counts.
 */
export function useSchemeDashboard(): UseQueryResult<SchemeDashboard> {
  const { api } = useApi()
  const { session } = useAuth()
  return useQuery({
    queryKey: keys.schemeDashboard(),
    queryFn: () => api!.schemeDashboard(),
    staleTime: 15_000,
    refetchInterval: 60_000,
    enabled:
      api !== null &&
      session != null &&
      session.sponsorId == null &&
      session.permissions.includes('SPONSOR_READ'),
  })
}

export function useReconciliation(
  sponsorId: string,
  cycleId: string,
): UseQueryResult<Reconciliation> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.reconciliation(sponsorId, cycleId),
    queryFn: () => api!.reconciliation(sponsorId, cycleId),
    staleTime: 15_000,
    enabled: api !== null && UUID.test(sponsorId) && UUID.test(cycleId),
  })
}

/**
 * One exception, by its own id or by the member CSP id on its closest match —
 * across every cycle of the sponsor, not just the latest one.
 *
 * The detail page used to read the latest cycle's reconciliation and search it
 * for the reference in the address bar: once a newer cycle existed with no
 * exceptions of its own, the page found nothing and rendered a blank heading.
 * This read searches every cycle, so the exception is found wherever it sits.
 */
export function useExceptionDetail(
  sponsorId: string,
  ref: string,
): UseQueryResult<ExceptionDetail> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.exceptionDetail(sponsorId, ref),
    queryFn: () => api!.exceptionDetail(sponsorId, ref),
    staleTime: 15_000,
    enabled: api !== null && UUID.test(sponsorId) && ref.length > 0,
  })
}

/**
 * The member roster, paginated and filtered server-side.
 */
export function useRoster(
  sponsorId: string,
  search: string,
  limit = 50,
  page = 0,
  filter = 'all',
): UseQueryResult<Roster> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.roster(sponsorId, search, limit, page, filter),
    queryFn: () => api!.roster(sponsorId, search || undefined, limit, page, filter),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

/** One member's full record, for HR: consent, mandate, recent contributions. */
export function useMemberDetail(
  sponsorId: string,
  memberId: string | null,
): UseQueryResult<MemberDetail> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.memberDetail(sponsorId, memberId ?? ''),
    queryFn: () => api!.memberDetail(sponsorId, memberId!),
    staleTime: 60_000,
    enabled: api !== null && UUID.test(sponsorId) && memberId !== null,
  })
}

/** One member's deduction mandate, for HR. */
export function useSponsorMemberMandate(
  sponsorId: string,
  memberId: string | null,
): UseQueryResult<MandateView> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.sponsorMemberMandate(sponsorId, memberId ?? ''),
    queryFn: () => api!.sponsorMemberMandate(sponsorId, memberId!),
    staleTime: 60_000,
    enabled: api !== null && UUID.test(sponsorId) && memberId !== null,
  })
}

/** This sponsor's collection cycles, newest first — the picker for a past month. */
export function useCycles(sponsorId: string): UseQueryResult<{ cycles: CycleRow[] }> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.cycles(sponsorId),
    queryFn: () => api!.sponsorCycles(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

/**
 * The batch history: this sponsor's batches, newest month first.
 *
 * Keyed on the filter, so a month's history stays cached while the officer
 * looks at another. The list is the schedule screen's history; it is not
 * polled, because a batch is built by a person pressing a button, not by a
 * job running behind the screen.
 */
export function usePayrollBatches(
  sponsorId: string,
  params: { month?: string; status?: string; type?: string } = {},
  enabled = true,
): UseQueryResult<PayrollBatches> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.payrollBatches(sponsorId, params),
    queryFn: () => api!.payrollBatches(sponsorId, params),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
    // A caller that only wants the list for one role's next step — the
    // approver's drafts on the dashboard — disables it for everyone else,
    // so the read is never fired for a role that has no use for it.
    enabled: enabled && api !== null && UUID.test(sponsorId),
  })
}

/** One batch and its lines, for the batch panel. Disabled until a batch is picked. */
export function usePayrollBatch(
  sponsorId: string,
  batchId: string | null,
): UseQueryResult<BatchDetail> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.payrollBatch(sponsorId, batchId ?? ''),
    queryFn: () => api!.getBatch(sponsorId, batchId!),
    staleTime: 15_000,
    enabled: api !== null && UUID.test(sponsorId) && batchId !== null,
  })
}

/**
 * The mandate register: who holds an active deduction mandate.
 *
 * Keyed on the MDA, so the register for one MDA stays cached while the officer
 * looks at another. Only members who opted in are on it — this is what a batch
 * is built from, and what the batch panel shows before anything is built.
 */
export function useMandateRegister(
  sponsorId: string,
  mda: string,
): UseQueryResult<MandateRegister> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.mandateRegister(sponsorId, mda),
    queryFn: () => api!.mandateRegister(sponsorId, mda || undefined),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

/**
 * Build the month's deduction batch from the mandate register. The maker's half.
 *
 * No optimistic anything: the server answers with the batch, and the panel selects
 * it. A second build for the same month and MDA is refused server-side, so a
 * double-click cannot deduct the same members twice.
 */
export function useBuildBatch(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { payrollMonth: string; mda: string }) =>
      api!.buildBatch(sponsorId, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/**
 * Authorise a draft batch. The checker's half.
 *
 * The server refuses the officer who built the batch, and the panel greys the
 * button out for a role without BATCH_AUTHORISE — so a refusal here means the
 * maker–checker rule caught something the screen could not see, and the error
 * is the server's own wording.
 */
export function useAuthoriseBatch(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (batchId: string) => api!.authoriseBatch(sponsorId, batchId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/** Submit an authorised batch to IPPIS. */
export function useSubmitBatch(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (batchId: string) => api!.submitBatch(sponsorId, batchId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/**
 * Ingest a remittance, as a CSV file or as JSON lines.
 *
 * Posts to the ledger from the remittance, never from the instruction — and
 * re-posting the same file is idempotent, so a retry after a dropped connection
 * cannot double-post a month.
 */
export function useIngestRemittance(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { batchId: string; csv?: string; lines?: { serviceNo: string; deductedAmountMinor: number; status: 'MATCHED' | 'PARTIAL' | 'REJECTED'; reason?: string }[] }) =>
      input.csv !== undefined
        ? api!.ingestRemittanceCsv(sponsorId, input.batchId, input.csv)
        : api!.ingestRemittance(sponsorId, input.batchId, input.lines ?? []),
    onSuccess: (_result: IngestResult, input: { batchId: string; csv?: string; lines?: { serviceNo: string; deductedAmountMinor: number; status: 'MATCHED' | 'PARTIAL' | 'REJECTED'; reason?: string }[] }) => {
      queryClient.invalidateQueries({ queryKey: keys.sponsor() })
      queryClient.invalidateQueries({ queryKey: keys.payrollBatch(sponsorId, input.batchId) })
    },
  })
}

/**
 * Reconcile a batch against its remittance.
 *
 * A line the remittance never mentioned is rejected here, with an exception
 * raised for it — reconciling is the step that makes the absence of a line a
 * decision somebody can see.
 */
export function useReconcileBatch(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (batchId: string) => api!.reconcileBatch(sponsorId, batchId),
    onSuccess: (_result: ReconcileResult, batchId: string) => {
      queryClient.invalidateQueries({ queryKey: keys.sponsor() })
      queryClient.invalidateQueries({ queryKey: keys.payrollBatch(sponsorId, batchId) })
    },
  })
}

/**
 * Build a reversal batch against a reconciled batch. The maker's half.
 *
 * No optimistic anything: the server answers with the draft reversal, and the
 * sheet opens it in the batch panel. A second build for the same members is a
 * second draft, not a double-post — posting is the step that touches the
 * ledger, and it is idempotent.
 */
export function useCreateReversalBatch(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { batchId: string; lines: { memberId: string; amountMinor: number; reason: string }[] }) =>
      api!.createReversalBatch(sponsorId, input.batchId, input.lines),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sponsor() }),
  })
}

/**
 * Post an authorised reversal batch to the ledger.
 *
 * Idempotent server-side: re-posting the same reversal inserts nothing twice,
 * so a retry after a dropped connection cannot return the money twice.
 */
export function usePostReversal(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (reversalBatchId: string) => api!.postReversal(sponsorId, reversalBatchId),
    onSuccess: (_posted: BatchView, reversalBatchId: string) => {
      queryClient.invalidateQueries({ queryKey: keys.sponsor() })
      queryClient.invalidateQueries({ queryKey: keys.payrollBatch(sponsorId, reversalBatchId) })
    },
  })
}

/** The benefit amounts the scheme pays, as currently priced — one read for every screen that shows a figure. */
export function useBenefitAmounts(): UseQueryResult<BenefitAmounts> {
  const { api } = useApi()
  const { session } = useAuth()
  const mayRead =
    session?.permissions.includes('BENEFIT_CASE_CREATE') === true ||
    session?.permissions.includes('BENEFIT_CASE_READ_ANY') === true ||
    session?.permissions.includes('BENEFIT_AMOUNTS_MANAGE') === true
  return useQuery({
    queryKey: keys.benefitAmounts(),
    queryFn: () => api!.benefitAmounts(),
    staleTime: 60_000,
    enabled: api !== null && mayRead,
  })
}

/** Change the benefit amounts. Scheme admin only; the server refuses anyone else. */
export function useUpdateBenefitAmounts() {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: Partial<BenefitAmounts> & { note?: string }) => api!.updateBenefitAmounts(body),
    onSuccess: (amounts) => {
      queryClient.setQueryData(keys.benefitAmounts(), amounts)
      queryClient.invalidateQueries({ queryKey: keys.benefitAmountsHistory() })
      queryClient.invalidateQueries({ queryKey: keys.benefitCaseQueue() })
    },
  })
}

/** The change history for the benefit amounts, newest first. */
export function useBenefitAmountsHistory(): UseQueryResult<{ entries: BenefitAmountHistoryEntry[] }> {
  const { api } = useApi()
  const { session } = useAuth()
  return useQuery({
    queryKey: keys.benefitAmountsHistory(),
    queryFn: () => api!.benefitAmountsHistory(),
    staleTime: 30_000,
    enabled: api !== null && session?.permissions.includes('BENEFIT_AMOUNTS_MANAGE') === true,
  })
}

/** The benefit officer's queue. A different role, reading every sponsor's benefit cases.
 *
 * Gated on the permission, not just on the route: a sponsor officer holds no
 * BENEFIT_CASE_READ_ANY, so the queue stays disabled for them rather than
 * firing a call the endpoint refuses. */
export function useBenefitCaseQueue(
): UseQueryResult<{ cases: BenefitCaseQueueItem[] }> {
  const { api } = useApi()
  const { session } = useAuth()
  return useQuery({
    queryKey: keys.benefitCaseQueue(),
    queryFn: () => api!.benefitCaseQueue(),
    staleTime: 30_000,
    enabled: api !== null && session?.permissions.includes('BENEFIT_CASE_READ_ANY') === true,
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
export function useSponsorBenefitCases(sponsorId: string): UseQueryResult<SponsorBenefitCases> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.sponsorBenefitCases(sponsorId),
    queryFn: () => api!.sponsorBenefitCases(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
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
 * Every schedule this sponsor has sent, newest first.
 *
 * Polled like the dashboard, for the same reason: an upload lands in one
 * officer's session, and the officer reading this list is usually a
 * different person — operations, or the next shift — who should see it
 * within a minute without reloading. The uploader's own client refreshes it
 * at once: the upload invalidates `keys.sponsor()`, which this key sits
 * under. The scheme dashboard is not invalidated by the upload — it lives
 * under `keys.schemeDashboard()`, and only an operations session ever holds
 * it, so there is nothing to invalidate on the uploader's client; operations
 * sees the new schedule through this list's own poll, and the dashboard's.
 */
export function useScheduleLoads(sponsorId: string): UseQueryResult<ScheduleLoads> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.schedules(sponsorId),
    queryFn: () => api!.scheduleLoads(sponsorId),
    staleTime: 15_000,
    refetchInterval: 60_000,
    ...sharedForSponsor(api, sponsorId),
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
 * The manual-review queue for one MDA: the cases waiting for an officer,
 * oldest first.
 *
 * Polled every minute, like the schedule history: a case lands in the queue
 * when a worker's joining attempt cannot be resolved on its own, and the
 * officer reading this list is usually not the one whose session saw it
 * happen — the worker tried on their own phone, or another officer assisted
 * them. An empty list is a quiet MDA, not a failure.
 */
export function useJoiningReviews(sponsorId: string): UseQueryResult<ReviewItem[]> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.joiningReviews(sponsorId),
    queryFn: () => api!.joiningReviews(sponsorId),
    staleTime: 30_000,
    refetchInterval: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

/**
 * Resolve one review case.
 *
 * No optimistic state: the case leaves the queue either way, and the screen
 * shows the server's answer — cleared, so the worker can identify again and
 * proceed, or turned away — rather than a state the server may refuse. A
 * refusal here means the case stopped waiting while the officer was reading
 * it, and the error is the server's own wording.
 */
export function useResolveReview(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { profileId: string; decision: 'cleared' | 'rejected'; note: string }) =>
      api!.resolveReview(sponsorId, input.profileId, { decision: input.decision, note: input.note }),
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
export function useLeavers(sponsorId: string) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.leavers(sponsorId),
    queryFn: () => api!.leavers(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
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
 * Take an export.
 *
 * <p>A mutation rather than a query, because it is an action somebody takes and
 * not state a screen holds: nothing should re-fetch a 400-kilobyte CSV because
 * a window regained focus.
 */
export function useReport(sponsorId: string) {
  const { api } = useApi()
  return useMutation({
    mutationFn: (input: { kind: string; period?: string; from?: string; to?: string }) =>
      api!.report(sponsorId, input.kind, { period: input.period, from: input.from, to: input.to }),
  })
}

/** The money, month by month, optionally bounded by a date range. */
export function useRemittances(
  sponsorId: string,
  params: { from?: string; to?: string; limit?: number } = {},
) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.remittances(sponsorId, params),
    queryFn: () => api!.remittances(sponsorId, params),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

export function useExceptionsSummary(
  sponsorId: string,
  params: { from?: string; to?: string } = {},
): UseQueryResult<ExceptionRangeSummary> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.exceptionsSummary(sponsorId, params),
    queryFn: () => api!.exceptionsSummary(sponsorId, params),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

export function useExchanges(sponsorId: string): UseQueryResult<{ exchanges: DataExchange[] }> {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.exchanges(sponsorId),
    queryFn: () => api!.exchanges(sponsorId),
    staleTime: 15_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

export function useReceiveExchangeReturn(sponsorId: string) {
  const { api } = useApi()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (batchId: string) => api!.receiveExchangeReturn(sponsorId, batchId),
    onSuccess: (_result: IngestResult, batchId: string) => {
      queryClient.invalidateQueries({ queryKey: keys.sponsor() })
      queryClient.invalidateQueries({ queryKey: keys.payrollBatch(sponsorId, batchId) })
    },
  })
}

/**
 * Who can act for this sponsor.
 *
 * <p>Admin only, and the server enforces it — a viewer opening the settings
 * screen sees a notice, not somebody else's list of who holds authority.
 */
export function useConsoleUsers(sponsorId: string) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.consoleUsers(sponsorId),
    queryFn: () => api!.consoleUsers(sponsorId),
    staleTime: 60_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

/** The sponsor's own audit trail. */
export function useAuditTrail(sponsorId: string) {
  const { api } = useApi()
  return useQuery({
    queryKey: keys.audit(sponsorId),
    queryFn: () => api!.auditTrail(sponsorId),
    staleTime: 30_000,
    ...sharedForSponsor(api, sponsorId),
  })
}

/**
 * Calls to outside systems that are stuck or failed, for scheme operations.
 *
 * The endpoint refuses any session that is not scheme operations, so the
 * query only fires for Ops — another role never sends a request the server
 * would refuse. There is no replay here, on purpose: replaying a payout is
 * a decision with a bank statement behind it, not a click.
 */
export function useStuckIntegrationCalls(): UseQueryResult<{ calls: StuckIntegrationCall[] }> {
  const { api } = useApi()
  const { session } = useAuth()
  return useQuery({
    queryKey: keys.stuckIntegrationCalls(),
    queryFn: () => api!.stuckIntegrationCalls(),
    staleTime: 30_000,
    enabled: api !== null && session?.role === 'csp_admin',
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

/**
 * What needs this officer, across the whole scheme — the "Needs your
 * decision" card and the navigation badges (workflow proposal, changes 1–2).
 *
 * Polled like the dashboard, for the same reason: work lands in another
 * officer's session, and the officer reading this card is usually a
 * different person who should see it within a minute without reloading.
 * The server decides what the caller's role may see, so the hook only gates
 * on holding a console permission at all — a member session never fires it,
 * and a role the server refuses never gets data to display.
 */
export function useAttention(): UseQueryResult<Attention> {
  const { api } = useApi()
  const { session } = useAuth()
  return useQuery({
    queryKey: keys.attention(),
    queryFn: () => api!.attention(),
    staleTime: 15_000,
    refetchInterval: 60_000,
    enabled:
      api !== null &&
      session != null &&
      (session.permissions.includes('SPONSOR_READ') ||
        session.permissions.includes('BENEFIT_CASE_READ_ANY')),
  })
}
