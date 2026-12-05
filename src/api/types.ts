/**
 * The API's wire types.
 *
 * Hand-written against docs/spec-source.ts rather than generated, because the
 * generator would need the server running and this is the one place where a
 * disagreement between client and server should be a compile error. Money is
 * always minor units (kobo) as a number — never a formatted string, never a
 * float. ₦2,500 is 250000.
 */

export type Rail = 'federal'
export type Method = 'payroll'

/**
 * Which of these arrives decides what the member is told. Three states, not
 * five: a period is confirmed, or the file has not arrived yet, or it is late
 * (server: Rails.CollectionState). There is no state in which membership
 * silently ends because a collection did not arrive.
 */
export type CollectionState =
  | 'confirmed'
  | 'awaiting_file'
  | 'late'

export interface Session {
  userId: string
  name: string | null
  email: string | null
  role: string
  roleLabel: string
  /** The console greys out what a role cannot do rather than hiding it. */
  permissions: string[]
  memberId: string | null
  sponsorId: string | null
}

export interface Tokens {
  accessToken: string
  /**
   * Absent now: a member verification session issues no refresh token
   * (Appendix B.1 — minutes, bound to one member). The console adopts the
   * full set from the authorization server — access, refresh and ID tokens
   * (see {@link CspApi.adopt}) — and sign-out revokes the refresh token and
   * hands the ID token back as the logout hint. The field survives as
   * optional so a session written before this change still reads.
   */
  refreshToken?: string
  expiresIn: number
  role: string
  memberId: string | null
  sponsorId: string | null
}

export interface MemberSummary {
  member: { name: string; fullName: string; cspId: string; grade: string | null }
  sponsor: {
    id: string
    type: Rail
    name: string
    shortName: string
    method: Method
    rail: string
    ref: string
  }
  /** `contributionMinor` is the member's own monthly contribution, quoted by the server. */
  benefit: { tier: string; benefitAmountMinor: number; contributionMinor: number; memberSince: string }
  collection: {
    state: CollectionState
    lastPeriod: string | null
    nextDate: string
    answerDueAt: string
    gracePeriodEndsAt: string
  }
  /** Server-ranked. The client renders at most one and never decides priority. */
  attention: { key: string; severity: 'info' | 'attention' | 'urgent' }[]
}

export interface LedgerRow {
  period: string
  amountMinor: number
  source: 'payroll' | 'reversal'
  status: 'expected' | 'confirmed' | 'failed' | 'reversed'
  railRef: string | null
  receivedAt: string | null
  reversesId: string | null
}

export interface Ledger {
  rows: LedgerRow[]
  totals: { paidMinor: number; monthsCovered: number }
}

export interface Beneficiary {
  id: string
  name: string
  relation: string
  msisdn: string | null
  /** Never the NIN itself — it is L3, and this is what a member needs to know. */
  ninOnFile: boolean
  sharePct: number
}

export interface BeneficiarySet {
  people: Beneficiary[]
  lastConfirmedAt: string | null
}

export interface ProtectionCard {
  cspId: string
  tier: string
  memberSince: string
  collectedBy: string
  /** A signed offline token, so a hospital gate can verify with no network. */
  qrPayload: string
  /**
   * The same token as a PNG data URI.
   *
   * Drawn by the API rather than by each surface: the token is ~150 characters,
   * which is a 45-module code, and the React Native way to draw one is a native
   * SVG module compiled per ABI — against an APK already over its budget. See
   * `CardQr`. A data URI rather than a URL because the gate has no network.
   */
  qrImage: string
  expiresAt: string
}

export interface BenefitCaseStage {
  key: string
  state: string
  at: string
  actor: string | null
  note: string | null
}


/**
 * What each cover type pays, per tier — from GET /v1/benefit-amounts.
 *
 * Admin-configurable (Dec 4): the admin edits these in the scheme console
 * and the API serves the current figures, so no client ever holds an amount
 * of its own. Tier keys are the monthly contribution in naira; the funeral
 * advance and the education support are each one flat figure, not per tier;
 * the temporary disability is a weekly rate with a maximum number of weeks.
 * Aligned to the proposal (Dec 4): death and disability are ₦3m/₦5m/₦10m/
 * ₦15m, accident medical is ₦150k/₦250k/₦500k/₦1m (reimbursement of bills),
 * accidental death adds ₦3m/₦5m/₦10m/₦15m on top of the life benefit.
 */
export interface BenefitAmounts {
  death: Record<string, number>
  accidental_death: Record<string, number>
  disability: Record<string, number>
  accident: Record<string, number>
  sickness: Record<string, number>
  funeral_advance: number
  education_support: number
  temporary_disability: { weekly: number; max_weeks: number }
}

export interface BenefitCase {
  ref: string
  /**
   * Which benefit was requested: death, accidental_death, accident,
   * sickness, disability, temporary_disability, funeral_advance or
   * education_support.
   */
  kind: string
  status: string
  amountMinor: number | null
  /** The benefit this kind pays for this member's tier — the payable itself. */
  tierAmountMinor: number | null
  /**
   * Funeral advance already paid to this member's family: a separate rapid
   * payment, never subtracted from the family benefit (proposal §9.1 — the
   * funeral assistance is additional, not deducted).
   */
  funeralAdvanceMinor: number
  /** The member's monthly contribution in minor units, when the server sends it. */
  contributionMinor?: number | null
  /** The computed payable for this case, when the server sends it. */
  payableMinor?: number | null
  /** Disability sub-type (disability cases): permanent_total, two_limbs, one_limb, sight_both_eyes, sight_one_eye, other. */
  disabilitySubtype?: string | null
  /** Medical bills in minor units (accident cases): the payable is the smaller of this and the tier limit. */
  medicalBillsMinor?: number | null
  /** Weeks off work, 1–12 (temporary-disability cases). */
  weeks?: number | null
  benefitOfficer: { name: string; office: string } | null
  /** The audit log itself, not a summary of it. */
  stages: BenefitCaseStage[]
  documents: { key: string; state: string; filename: string | null; uploadedAt: string | null }[]
}

/**
 * Where to send one document, and how.
 *
 * The client follows this rather than knowing which storage is behind it: a
 * presigned PUT at a bucket, or the API's own upload endpoint in development.
 * `headers` is exact — against a bucket they are covered by the signature.
 */
export interface BenefitCaseUpload {
  key: string
  url: string
  method: string
  headers: Record<string, string>
  expiresAt: string
}

/** A row in the member's own benefit-case list. The detail comes from `BenefitCase`. */
export interface MyBenefitCase {
  ref: string
  kind: string
  status: string
  amountMinor: number | null
  reportedAt: string
}

/**
 * The eight reasons a member can ask for a benefit, in the wire's words.
 * Shared contract: every surface and the backend use these values, and no other.
 * "Death" is a natural death; "accidental_death" is the separate accidental-death
 * benefit (life + an additional accidental-death amount).
 */
export type BenefitKind =
  | 'death'
  | 'accidental_death'
  | 'accident'
  | 'sickness'
  | 'disability'
  | 'temporary_disability'
  | 'funeral_advance'
  | 'education_support'

/** One changed benefit amount, for the change history the admin console shows. */
export interface BenefitAmountHistoryEntry {
  kind: string
  /** The monthly contribution in naira, or null for the flat funeral advance. */
  contributionNaira: number | null
  previousAmountNaira: number | null
  newAmountNaira: number
  changedBy: string | null
  changedAt: string
  note: string | null
}

/**
 * Somebody on a member's record.
 *
 * `active: false` is somebody who was taken off. The row stays, because it is
 * what says this person was on the record from March to September.
 */
export interface Dependant {
  id: string
  name: string
  relation: string
  dob: string
  active: boolean
}

/**
 * What adding one returns: the person, and when the record takes effect.
 *
 * A dependant is a person on the record, not a priced line — there is no band
 * and no amount, because the family benefit is set by the member's tier.
 */
export interface AddedDependant {
  name: string
  effectiveFrom: string
}

export interface RemovedDependant {
  name: string
  effectiveFrom: string
}

/**
 * The benefit schedule: what each tier is sold as, and for how much.
 *
 * Keyed rather than positional, so a locale can order the rows its own way and
 * a benefit added later does not shift every figure on the screen by one.
 * `valueMinor` is null for a benefit a tier does not include — which is not the
 * same as zero, and reads as "—" rather than "₦0".
 */
export interface BenefitSchedule {
  /** The scheme wording these figures belong to. It changes when they do. */
  wordingVersion: string
  effectiveFrom: string
  tiers: {
    code: Tier
    name: string
    contributionMinor: number
    benefits: { key: string; valueMinor: number | null; text: string | null }[]
  }[]
}

/**
 * The scheme-wide dashboard for CSP operations: every sponsor's dashboard,
 * summed, plus the benefit-case queue counted by what it is waiting for.
 * Only an operations session may call it — see `GET /v1/operations/dashboard`.
 */
export interface SponsorSummary {
  id: string
  name: string
  shortName: string
  tag: string
  type: Rail
  method: Method
  railCode: string
  membersCount: number
  enrolledCount: number
  openExceptions: number
  scheduledMinor: number
  latestPeriod: string | null
  latestCycleState: string | null
  latestBatchStatus: string | null
}

export interface SchemeDashboard {
  sponsors: SponsorDashboard[]
  totals: { sponsors: number; members: number; openExceptions: number; scheduledMinor: number }
  cases: { toDecide: number; toPay: number; waitingPapers: number; paidThisYear: number }
}

export interface SponsorDashboard {
  sponsor: {
    id: string
    name: string
    shortName: string
    tag: string
    type: Rail
    method: Method
    railCode: string
  }
  cycle: {
    id: string
    period: string
    state: string
    railRef: string | null
    scheduledCount: number
    scheduledMinor: number
    sentAt: string | null
    returnedAt: string | null
  } | null
  roster: { members: number; withoutBeneficiary: number }
  exceptions: { total: number; open: number; byKind: Record<string, number> }
}

/**
 * Somebody who can act on a sponsor's behalf in the console.
 *
 * `permissions` is the same list `can()` checks, so the screen that hands out
 * authority shows exactly what it is handing out rather than a role name and a
 * guess about what it means.
 */
export interface ConsoleUser {
  id: string
  name: string
  email: string | null
  role: string
  roleLabel: string
  permissions: string[]
  lastSeenAt: string | null
  disabled: boolean
}

/** One line of a sponsor's own audit trail. Showing your working is the point. */
export interface AuditEntry {
  at: string
  action: string
  subjectType: string | null
  subjectId: string | null
  actorName: string | null
  actorRole: string | null
  /** The return's origin marker, when one was recorded — 'demo-ippis-simulator' for a return the demo simulator generated (D11). */
  origin: string | null
}

/**
 * One call to an outside system that never finished, or finished badly.
 *
 * From {@code GET /v1/operations/integration-calls/stuck}: the replay log's
 * rows in state `attempting` or `failed`, oldest first. Read-only by design —
 * there is no replay here, because replaying a payout is a decision with a
 * bank statement behind it, not a click.
 */
export interface StuckIntegrationCall {
  id: string
  system: string
  operation: string
  subject: string
  state: string
  attempt: number
  error: string | null
  startedAt: string
}

export interface RosterMember {
  id: string
  cspId: string
  serviceNo: string | null
  name: string
  grade: string | null
  tier: string
  /** invited, enrolled, declined, or exited — the members.status value. */
  status: 'invited' | 'enrolled' | 'declined' | 'exited'
  memberSince: string
  /** The latest contribution's status, or null if this member has never had one. */
  collectionState: 'confirmed' | 'expected' | 'failed' | 'reversed' | null
  lastPeriod: string | null
  hasBeneficiary: boolean
  /*
   * Null for almost everybody, and set together when they are not. The second
   * is the date that matters: membership continues to it whatever happens.
   */
  leftOn?: string | null
  graceUntil?: string | null
}

/**
 * Somebody who has come off the schedule.
 *
 * Not somebody who has been deleted — the deduction stops, the membership does not.
 * `outcome` is the sentence the server composes for this reason and this date,
 * kept there rather than here so the console and the SMS cannot disagree about
 * what a member was told.
 */
export interface Leaver {
  memberId: string
  cspId: string
  name: string
  serviceNo: string | null
  reason: 'retired' | 'transferred' | 'resigned' | 'dismissed'
  leftOn: string
  graceUntil: string
  outcome: string
}

export interface Roster {
  members: RosterMember[]
  /** Over the whole sponsor, not the page — a chip counting the page would lie. */
  counts: { all: number; paid: number; notDeducted: number; noBeneficiary: number }
  page?: number
  limit?: number
  total?: number
}

export interface ExceptionRangeSummary {
  total: number
  open: number
  resolved: number
  byKind: Record<string, number>
  openByKind: Record<string, number>
  resolvedByKind: Record<string, number>
}

export interface DataExchange {
  id: string
  direction: 'outbound' | 'inbound'
  channel: string
  period: string
  mda: string
  lineCount: number
  totalMinor: number
  hashTotal: string
  status: string
  occurredAt: string
  note: string
}

/**
 * One month's money.
 *
 * A credit arriving does not make a month paid. One remittance carries
 * thousands of members and only becomes paid months once it is matched to the
 * return file, member by member — so `receivedMinor` is what was credited to
 * members, not what a bank statement said. `varianceMinor` is negative when
 * less arrived than was asked for.
 */
export interface Remittance {
  cycleId: string
  period: string
  state: string
  railRef: string | null
  valueDate: string | null
  scheduledMinor: number
  receivedMinor: number
  scheduledCount: number
  creditedCount: number
  varianceMinor: number
  openExceptions: number
}

/**
 * What came back from sending a benefit case's money.
 *
 * `accountName` is the name the bank returned for that account, not the one
 * anybody typed. It is the check that catches a transposed digit, so the screen
 * shows it rather than the name it already had.
 */
export interface Paid {
  ref: string
  state: string
  sessionId: string
  amountMinor: number
  accountName: string
}

export interface BenefitCaseQueueItem {
  ref: string
  kind: string
  status: string
  reportedAt: string
  memberName: string
  cspId: string
  outstandingDocs: number
  mda?: string | null
}

/**
 * A benefit case on a sponsor's member, as a sponsor may see it.
 *
 * No amount, no cause, no documents — see BenefitCaseService.SponsorCase on the
 * server. An MDA knowing their late colleague's household received
 * ₦5,000,000 is a disclosure nobody consented to. The kind is here so the
 * screen does not call a living member "late": which benefit was requested
 * is part of what the case is, not how much it pays or why.
 */
export interface SponsorBenefitCase {
  ref: string
  kind: string
  status: string
  reportedAt: string
  memberName: string
  cspId: string
  /** The scheme is waiting on the member's MDA for something. */
  awaitingSponsor: boolean
}

export interface SponsorBenefitCases {
  cases: SponsorBenefitCase[]
  open: number
  paidThisYear: number
  paidThisYearMinor: number
}

/** One line of a payroll schedule, as it is sent. */
export interface ScheduleRow {
  serviceNo: string
  name: string
  amountMinor: number
}

/** The four cover tiers, as the API spells them. */
export type Tier = 'basic' | 'standard' | 'enhanced' | 'executive'

/**
 * Somebody an MDA is putting on the scheme.
 *
 * The MDA already holds all of this — it is a staff record, not a form the
 * member fills in. There is no self-service version: membership follows payroll,
 * and a public enrolment endpoint would only be a way to attach a phone number
 * you control to a civil servant whose details you have read.
 */
export interface NewMember {
  nin: string
  fullName: string
  /** ISO, because that is what the API takes. The screen shows day-first. */
  dateOfBirth: string
  /** +234 and ten digits. The invitation goes here, and so does every sign-in. */
  msisdn: string
  serviceNo?: string
  grade?: string
  tier: Tier
  beneficiaries?: { name: string; relation: string; msisdn?: string; sharePct: number }[]
}

/**
 * What enrolment through the joining flow returns.
 *
 * The mandate is the payroll deduction: `contributionMinor` is what leaves
 * the pay each month from `memberSince`, authorised by the consent record
 * that produced `mandateId`. There is no collection method to choose — a
 * mandate is always a payroll deduction.
 */
export interface Enrolled {
  memberId: string
  cspId: string
  tier: Tier
  contributionMinor: number
  memberSince: string
  mandateId: string
  beneficiariesNamed: boolean
}

/**
 * The joining flow's wire types (§4.2).
 *
 * `JoiningResolved` is what identify returns: the record the source matched,
 * the phone the code will go to (masked — the full number is never sent to a
 * screen), and the member's status, which decides what happens after the code
 * is verified: an invited member goes on to consent, an enrolled member goes
 * straight in. `reviewReason` is set only when `needsReview` is true.
 */
export interface JoiningResolved {
  joiningId: string
  memberId: string | null
  fullName: string
  mda: string
  grade: string | null
  maskedPhone: string | null
  needsReview: boolean
  reviewReason: string | null
  status: string
  cspId: string | null
}

export interface JoiningChallenge {
  challengeId: string
  expiresIn: number
  devCode?: string
}

export interface JoiningVerified {
  accessToken: string
  expiresIn: number
  memberId: string
  cspId: string
}

export interface TierOption {
  tierId: Tier
  name: string
  contributionMinor: number
  benefitMinor: number
  /** Gross pay less this tier's contribution, when the pay is on record. */
  takeHomeMinor: number | null
  recommended: boolean
}

export interface ConsentPreview {
  fullName: string
  mda: string
  grade: string | null
  grossPayMonthlyMinor: number | null
  source: string
  recommendedTierId: Tier
  tiers: TierOption[]
}

export interface Consented {
  consentRecordId: string
  tierId: Tier
  contributionMinor: number
  benefitMinor: number
}

/**
 * HR-assisted joining (§4.3): one worker, verified in person by the officer.
 *
 * The worker must already be on the invited roster — the officer gives the NIN
 * or the service number, not the name and date of birth, because those already
 * exist on the record. There is deliberately no list version: every worker is
 * verified in person, one at a time.
 */
export interface AssistedJoining {
  nin?: string
  serviceNo?: string
  tier: Tier
  beneficiaries?: { name: string; relation: string; msisdn?: string; sharePct: number }[]
}

/**
 * One case waiting in the manual-review queue (§4.3, design §8.7).
 *
 * A joining attempt that could not be resolved on its own — a name that only
 * fuzzily matches, a date of birth that disagrees, a NIN NIMC does not know,
 * a worker with no invitation, or one whose membership ended — lands here for
 * an HR officer to verify with documents. `reviewNote` is the reason code the
 * queue was given; the officer's decision and its reason go on the audit
 * trail when the case is resolved, and the case leaves the queue either way.
 */
export interface ReviewItem {
  profileId: string
  fullName: string
  mda: string
  grade: string | null
  reviewNote: string | null
  retrievedAt: string | null
}

/**
 * A schedule load in flight, or finished.
 *
 * `staged` is what the file contained; `matched` and `loaded` climb as the job
 * works through it. A row that matches no member is rejected with its line
 * number, which is what an officer needs to fix the file.
 */
export interface ScheduleBatch {
  batchId: string
  state: 'staged' | 'complete' | 'failed'
  stagedCount: number
  matchedCount: number
  loadedCount: number
  startedAt: string | null
  finishedAt: string | null
  failure: string | null
}

/**
 * One schedule this sponsor has sent, from GET /v1/sponsors/{id}/schedules.
 *
 * The shared home for an upload: the upload answers with a batch to watch in
 * the uploader's session only, so without this list no other officer could
 * open a schedule somebody else sent. A row opens the load's state and, once
 * complete, its signed record. `uploadedBy` is the officer's name, null when
 * the row predates it.
 */
export interface ScheduleLoad {
  batchId: string
  cycleId: string
  period: string
  filename: string | null
  rowCount: number
  state: 'staged' | 'complete' | 'failed'
  stagedCount: number
  matchedCount: number
  loadedCount: number
  startedAt: string | null
  finishedAt: string | null
  failure: string | null
  createdAt: string
  uploadedBy: string | null
}

export interface ScheduleLoads {
  schedules: ScheduleLoad[]
}

/**
 * The signed record of what was sent and what was taken.
 *
 * Three states, and they are not the same thing. A key and no error: it exists.
 * An error: it was attempted and failed, and the load is still fine. Neither:
 * nothing was attempted — a batch from before roll files existed.
 */
export interface RollFile {
  objectKey: string | null
  signatureKey: string | null
  sha256: string | null
  byteSize: number | null
  signedAt: string | null
  error: string | null
}

export interface ReconciliationException {
  id: string
  memberId: string | null
  memberName: string | null
  cspId: string | null
  ourServiceNo: string | null
  kind: string
  /** Exactly as the file or the bank wrote it. The mismatch is the evidence. */
  nameAsWritten: string | null
  serviceNoAsWritten: string | null
  railResponse: string | null
  expectedMinor: number
  receivedMinor: number
  proposedAction: string | null
  proposedNote: string | null
  proposedAt: string | null
  proposedBy: string | null
  resolvedAction: string | null
  resolvedNote: string | null
  resolvedAt: string | null
}

export interface Reconciliation {
  method: Method
  matched: number
  exceptions: ReconciliationException[]
  summary: { total: number; open: number; byKind: Record<string, number> }
}

/**
 * One exception on its own, wherever in the sponsor's history it sits — the
 * permalink read. `period` is the cycle the row belongs to, so the page can
 * say which month it is deciding.
 */
export interface ExceptionDetail {
  exception: ReconciliationException
  cycleId: string
  period: string
}

/**
 * One payroll batch, as the history lists it.
 *
 * `payrollMonth` is the first day of the month the batch deducts for
 * (YYYY-MM-01). `hashTotal` is the control total over the batch's lines.
 * `reversalOf` is set only on a reversal batch, naming the batch it corrects.
 */
export interface BatchView {
  batchId: string
  cycleId: string
  batchType: 'deduction' | 'reversal'
  reversalOf: string | null
  payrollMonth: string
  mda: string
  lineCount: number
  totalAmountMinor: number
  hashTotal: string
  status: 'draft' | 'authorised' | 'submitted' | 'remitted' | 'reconciled'
  createdBy: string | null
  authorisedBy: string | null
  submittedAt: string | null
  createdAt: string
}

export interface PayrollBatches {
  batches: BatchView[]
}

/**
 * One thing waiting for a console officer, across the whole scheme — the
 * "Needs your decision" card and the navigation badges (workflow proposal,
 * changes 1–2, D15, D16, D20).
 *
 * The server decides which kinds a role may see, so the client never has to
 * guess: a batch item is one batch, an exception item groups a cycle's open
 * exceptions under `count`, a review item groups a ministry's waiting cases,
 * and a benefit item is one case. `target` is the console screen the item
 * opens, with `sponsorId` already the ministry to select; a read-only item
 * (Ngozi) has no target — there is nothing for her to open and do.
 */
export type AttentionKind =
  | 'batch_authorisation'
  | 'exception_decision'
  | 'cycle_close'
  | 'batch_waiting_approver'
  | 'batch_waiting_send'
  | 'batch_waiting_return'
  | 'exception_propose'
  | 'review_case'
  | 'benefit_decision'
  | 'benefit_payment'
  | 'waiting_summary'

export interface AttentionItem {
  kind: AttentionKind
  sponsorId: string | null
  sponsorName: string | null
  /** First day of the payroll month, or null when the item is not monthly. */
  payrollMonth: string | null
  /** Kobo, or null when the item carries no amount — never shown to the assessor. */
  amountMinor: number | null
  /** Who built the batch or proposed the fix, or null when nobody did. */
  actorName: string | null
  /** The member a benefit case is about, or null. */
  memberName: string | null
  /** Plain words for a read-only item: who the work is waiting on. */
  waitingOn: string | null
  count: number
  target: string | null
  /** The benefit-case reference, for items that open one case. */
  ref: string | null
  /** The plain-words subject, for read-only items whose kind alone does not say what waits. */
  label: string | null
}

export interface Attention {
  readOnly: boolean
  items: AttentionItem[]
}

/** One line of a payroll batch (§10 BatchLine): what was instructed, what arrived. */
export interface BatchLineView {
  lineId: string
  mandateId: string
  memberId: string
  serviceNo: string
  cspId: string
  expectedAmountMinor: number
  actualAmountMinor: number | null
  /** pending until the remittance speaks: matched, partial, or rejected. */
  status: string
  reason: string | null
}

/** A batch and its lines, for the batch panel. */
export interface BatchDetail {
  batch: BatchView
  lines: BatchLineView[]
}

/** What ingesting a remittance did: posted from the remittance, never the instruction. */
export interface IngestResult {
  posted: number
  partial: number
  rejected: number
  exceptions: number
  status: string
}

/** What reconciling a batch did: lines the remittance never mentioned are rejected here. */
export interface ReconcileResult {
  rejected: number
  exceptions: number
  status: string
}

/** One line of the mandate register: a member who opted in, and what they pay. */
export interface MandateRegisterLine {
  mandateId: string
  memberId: string
  serviceNo: string | null
  cspId: string
  name: string
  tierId: string
  contributionMinor: number
  effectiveFrom: string
  mda: string
}

export interface MandateRegister {
  mandates: MandateRegisterLine[]
}

/**
 * A member's deduction mandate: the payroll instruction, read back.
 *
 * `status` is the mandate's own state — active, suspended, or ended — not the
 * member's. `effectiveFrom` is the first day a deduction may be taken under
 * it. The officer's read of one member's mandate is the same shape.
 */
export interface MandateView {
  mandateId: string
  status: 'active' | 'suspended' | 'ended'
  tierId: string
  contributionMinor: number
  effectiveFrom: string
  mda: string
}

/**
 * One member's full record, for HR: member, latest consent, latest mandate,
 * last six contributions.
 *
 * `consent` and `mandate` are null when the member has none — an invited
 * member has neither yet — and the screen says so rather than inventing one.
 */
export interface MemberDetail {
  id: string
  cspId: string
  serviceNo: string | null
  name: string
  grade: string | null
  mda: string
  status: string
  tier: string
  memberSince: string
  consent: { consentRecordId: string; tierId: string; consentedAt: string; method: string } | null
  mandate: { mandateId: string; status: string; contributionMinor: number; effectiveFrom: string } | null
  contributions: LedgerRow[]
}

/** One collection cycle, for picking a past month's reconciliation. */
export interface CycleRow {
  cycleId: string
  period: string
  state: 'draft' | 'sent' | 'awaiting_return' | 'reconciling' | 'closed'
}

export interface SponsorCycles {
  cycles: CycleRow[]
}

/**
 * Where a joining stands, for resuming it.
 *
 * A pure read: it creates no session and mints no token, and it carries the
 * status only — no name, no phone, nothing to reuse. The record the worker
 * confirms comes from the identify step that opened the joining, held on the
 * device until the flow finishes.
 */
export interface JoiningStatus {
  joiningId: string
  status: 'under_review' | 'rejected' | 'invited' | 'enrolled' | 'declined' | 'exited' | 'unresolved'
  memberId: string | null
  needsReview: boolean
  reviewReason: string | null
}

/**
 * The consent record a joining made, read back.
 *
 * `tierId`, `contributionMinor` and `benefitMinor` are null before enrolment:
 * the tier comes from the mandate created at enrolment, so a consent read
 * before then has a date and a method and no figures. The screen shows the
 * figures only when they are there.
 */
export interface ConsentReadBack {
  consentRecordId: string
  tierId: string | null
  contributionMinor: number | null
  benefitMinor: number | null
  consentedAt: string
  method: string
}

/**
 * One message the mock gateway "sent", as the demo outbox lists it.
 *
 * Demo-only and in-memory on the server: the outbox exists only under the
 * seed/demo profile with mock integrations, and answers 404 anywhere else.
 * `id` is the message's index in the full list (`msg-0`, `msg-1`, …).
 *
 * Since the designed outbox (§4.6) a message carries what the screen needs to
 * render it as a proper email or SMS: `subject`, `recipientName`, `channel`
 * ("sms" for the member messages, "email" for officer mail) and `template`
 * (one of "otp", "return_arrived", "exceptions_waiting", "batch_authorised",
 * "enrolled", "left_payroll"). `msisdn` is the address it went to — a phone
 * number for SMS, an email address for officer mail. The new fields are
 * optional so older payloads — and the OTP extractor, which reads only `kind`
 * and `body` — keep working.
 */
export interface OutboxMessage {
  id: string
  kind: 'otp' | 'notify'
  msisdn: string
  body: string
  sentAt: string
  recipientName?: string | null
  subject?: string | null
  channel?: 'sms' | 'email' | null
  template?: string | null
}

export interface DemoOutbox {
  messages: OutboxMessage[]
}

/**
 * What a demo reset restored. The console reports it, so the officer who
 * pressed the button can see the fresh demo is the demo — 5 MDAs, 170
 * members — and not an empty database.
 */
export interface DemoResetResult {
  reset: boolean
  sponsors: number
  members: number
}
