/**
 * The API client.
 *
 * Shared by all three frontends, and by the React Native build when it lands —
 * which is why it depends on nothing but `fetch` and has no React in it. The
 * build spec asks for the phone app and the web app to share an API client;
 * this is that module, and keeping it framework-free is what makes that
 * possible rather than aspirational.
 */
import type {
  AddedDependant, AssistedJoining, Attention, AuditEntry, BatchDetail, BatchView, BenefitAmountHistoryEntry,
  BenefitAmounts, BenefitCase, BenefitCaseQueueItem,
  BenefitCaseUpload, BenefitKind, BenefitSchedule, BeneficiarySet, ConsentPreview, ConsentReadBack, Consented, ConsoleUser,
  CycleRow, DataExchange, DemoOutbox, DemoResetResult, Dependant, Enrolled, ExceptionDetail, ExceptionRangeSummary,
  JoiningChallenge, JoiningResolved, JoiningStatus, JoiningVerified, Leaver, Ledger, MandateRegister, MandateView, MemberDetail, MemberSummary, MyBenefitCase,
  IngestResult, Paid, PayrollBatches,
  ProtectionCard,
  ReconcileResult, Reconciliation, RemovedDependant, Remittance, ReviewItem, RollFile, Roster, ScheduleBatch, ScheduleLoads, ScheduleRow, SchemeDashboard, Session,
  SponsorBenefitCases, SponsorDashboard, SponsorSummary, StuckIntegrationCall, Tokens,
} from './types'
import { UserFacingError } from './problems'

/**
 * Thrown for anything the API refused.
 *
 * Carries the server's message, because those messages are part of the
 * product: "a preparer cannot close a cycle — ask an approver" is a next step,
 * "Request failed with status 403" is a dead end.
 */
export class ApiError extends UserFacingError {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }

  /** The caller's session is gone; the shell should send them to sign in. */
  get isUnauthorized(): boolean {
    return this.status === 401
  }

  /** A rule said no. The request was fine; the answer is still no. */
  get isRefused(): boolean {
    return this.status === 403 || this.status === 409
  }
}

/**
 * One document, on its way to storage.
 *
 * A shape rather than `File`, because the two surfaces have different things in
 * hand: a browser has a `File` from an input, and a handset has a `file://` URI
 * from the camera that has to be read into a blob first. The three fields the
 * server is told about — name, type and size — are the same either way, and
 * `body` is whatever that platform can actually PUT.
 */
export interface UploadFile {
  name: string
  type: string
  size: number
  body: BodyInit
}

/** A browser's `File` already is one of these; this says so without a cast. */
export function webFile(file: File): UploadFile {
  return { name: file.name, type: file.type, size: file.size, body: file }
}

export interface TokenStore {
  read(): { accessToken: string; refreshToken?: string; idToken?: string } | null
  write(tokens: { accessToken: string; refreshToken?: string; idToken?: string }): void
  clear(): void
}

/**
 * Keeps tokens in memory, not in localStorage.
 *
 * The console runs on shared office machines and cyber-cafe PCs. A token in
 * localStorage outlives the person who walked away from the desk, and is
 * readable by any script that gets onto the page. Losing the session on refresh
 * is the correct trade here — the spec asks for a 20-minute idle timeout for
 * exactly this reason.
 *
 * The whole console token set lives here: the access token, the refresh token
 * (revoked at sign-out — a retained one could mint a new access token after
 * the server session ended), and the ID token, which sign-out hands back to
 * the authorization server as the logout hint.
 */
export function memoryTokenStore(): TokenStore {
  let held: { accessToken: string; refreshToken?: string; idToken?: string } | null = null
  return {
    read: () => held,
    write: (tokens) => {
      held = tokens
    },
    clear: () => {
      held = null
    },
  }
}

/**
 * The member's token store.
 *
 * A verification session only, held in memory and in this tab's
 * sessionStorage: the access token is the whole session, there is no refresh
 * token to persist. sessionStorage survives a reload and Back/forward within
 * the tab, and dies with the tab — so a member who reloads the dashboard
 * stays signed in, and closing the tab still ends the session. This used to
 * keep a device-bound refresh token in sessionStorage; that token no longer
 * exists, and neither does the key.
 *
 * The server still owns the lifetime: a 10-minute session, an idle timeout,
 * and a 401 on an expired token. A stored token that has expired is cleared
 * the first time the server refuses it (see `call`), and the shell sends the
 * member back to sign in — persistence changes where the token is kept, never
 * how long it is good for.
 *
 * The console does not use this store: its tokens stay in memory only
 * (see `memoryTokenStore`), because an officer's token unlocks a whole
 * payroll's roster on a shared machine.
 */
const MEMBER_SESSION_KEY = 'csp.memberSession'

/** The token this tab still holds, if any — empty, absent and unreadable all read as none. */
function readStoredSession(): string | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const raw = sessionStorage.getItem(MEMBER_SESSION_KEY)
    return raw ? raw : null
  } catch {
    return null
  }
}

function storeSession(accessToken: string): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.setItem(MEMBER_SESSION_KEY, accessToken)
  } catch {
    // Full or unavailable storage must not break sign-in; the in-memory
    // token still works until the tab closes.
  }
}

function clearStoredSession(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.removeItem(MEMBER_SESSION_KEY)
  } catch {
    // Already gone is gone.
  }
}

export function deviceTokenStore(): TokenStore {
  let access = ''
  return {
    read: () => {
      if (access) return { accessToken: access }
      // A reload empties memory. The tab's sessionStorage still holds the
      // token, so seed memory from it and carry on as if nothing happened.
      // An expired one is caught by the server on the next call, which
      // clears the store — a stale token degrades to sign-in, never a loop.
      const stored = readStoredSession()
      if (stored) {
        access = stored
        return { accessToken: access }
      }
      return null
    },
    // A member holds an access token and nothing else: no refresh token, no
    // ID token — the verification session is the whole session (Appendix
    // B.1), so anything else a caller passes in is dropped here, and there
    // is nothing to revoke or hand back at sign-out.
    write: (tokens) => {
      access = tokens.accessToken
      storeSession(access)
    },
    clear: () => {
      access = ''
      clearStoredSession()
    },
  }
}

export interface ClientOptions {
  baseUrl: string
  tokens?: TokenStore
  /** Called when the session cannot be recovered, so the shell can react once. */
  onSignedOut?: () => void
}

export class CspApi {
  private readonly baseUrl: string
  private readonly tokens: TokenStore
  private readonly onSignedOut?: () => void

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '')
    this.tokens = options.tokens ?? memoryTokenStore()
    this.onSignedOut = options.onSignedOut
  }

  // ── Joining and verification ───────────────────────────────────────────────

  /**
   * A member never signs in. They identify, resolve, verify, and hold a
   * short-lived session (Appendix B.1) — and the same three steps open a
   * fresh session for a member who is already enrolled.
   *
   * Steps 1 and 2: identify and resolve. A NIN (eleven digits, or a
   * sixteen-character vNIN token) or a service number. The matched record
   * comes back for the worker to confirm — or the case goes to the
   * manual-review queue with a reason, and the worker is told what is
   * happening instead of being failed on the spot.
   */
  async identify(identifier: string): Promise<JoiningResolved> {
    const value = identifier.trim()
    const isNin = /^\d{11}$/.test(value) || value.length === 16
    return this.call(
      'POST', '/v1/joining/identify',
      isNin ? { nin: value } : { serviceNo: value },
      { anonymous: true },
    )
  }

  /** Step 3, first half: the code goes to the phone on the matched record. */
  async sendJoiningCode(joiningId: string): Promise<JoiningChallenge> {
    return this.call('POST', `/v1/joining/${joiningId}/code`, {}, { anonymous: true })
  }

  /**
   * Step 3, second half: the code, exchanged for the session.
   *
   * The access token is the whole session — minutes, bound to this one
   * member, no refresh token — so it is written to the store here, and the
   * shell's session query can run on the next render.
   */
  async verifyJoiningCode(joiningId: string, challengeId: string, code: string): Promise<JoiningVerified> {
    const verified = await this.call<JoiningVerified>(
      'POST', `/v1/joining/${joiningId}/verify`, { challengeId, code }, { anonymous: true },
    )
    this.tokens.write({ accessToken: verified.accessToken })
    return verified
  }

  /** Step 4, read: what the consent screen shows — tiers, take-home, the record. */
  consentPreview(joiningId: string): Promise<ConsentPreview> {
    return this.call('GET', `/v1/joining/${joiningId}/consent-preview`)
  }

  /** Step 4, write: the NDPA consent record. Confirming it writes the row. */
  consent(joiningId: string, tierId: string): Promise<Consented> {
    return this.call('POST', `/v1/joining/${joiningId}/consent`, { tierId })
  }

  /** Step 5: enrol, on the back of the consent record just made. */
  enrolJoining(
    joiningId: string,
    tierId: string,
    consentRecordId: string,
    beneficiaries: { name: string; relation: string; msisdn?: string; sharePct: number }[] = [],
  ): Promise<Enrolled> {
    return this.call(
      'POST', `/v1/joining/${joiningId}/enrol`, { tierId, consentRecordId, beneficiaries },
    )
  }

  /** Decline the invitation. Recorded, not chased. */
  declineJoining(joiningId: string): Promise<{ status: string }> {
    return this.call('POST', `/v1/joining/${joiningId}/decline`, {})
  }

  /**
   * Where a joining stands, for resuming it.
   *
   * Public, like the identify and code steps: a worker resuming has no session
   * yet, and the joining id is the bearer. A pure read — it creates no session
   * and mints no token — so it carries the status only, and the record the
   * worker confirms still comes from the identify step that opened it.
   */
  joiningStatus(joiningId: string): Promise<JoiningStatus> {
    return this.call('GET', `/v1/joining/${joiningId}`, undefined, { anonymous: true })
  }

  /**
   * The consent record this joining made, read back with the tier it authorised.
   *
   * The session is the member's own verification session: the server checks
   * the token's member against the joining's member, and the record is looked
   * up by the joining that made it — a fresh sign-in opens a new joining, so
   * this reads back only for the joining that consented. Tier and figures are
   * null before enrolment; see ConsentReadBack.
   */
  joiningConsent(joiningId: string): Promise<ConsentReadBack> {
    return this.call('GET', `/v1/joining/${joiningId}/consent`)
  }

  /**
   * The demo SMS outbox, readable.
   *
   * What the mock gateway "sent", oldest first — the demo's substitute for a
   * phone, because there is no real gateway and no real phone involved. Public
   * and double-gated server-side (seed/demo profile, mock integrations); a
   * 404 means the gates are closed, not that the request was wrong. Pass
   * `msisdn` to read one number's messages; without it everything comes back
   * and the caller picks the latest code sent since its own challenge.
   */
  demoOutbox(msisdn?: string): Promise<DemoOutbox> {
    return this.call('GET', `/v1/demo/outbox${query({ msisdn })}`, undefined, { anonymous: true })
  }

  /**
   * Wipe the demo database and re-seed it from empty. Demo-only and ops-only;
   * the server refuses anything else, and the confirmation phrase has to match
   * exactly — a stray tap cannot wipe a demo mid-presentation.
   */
  resetDemoData(confirmation: string): Promise<DemoResetResult> {
    return this.call('POST', '/v1/demo/reset', { confirmation })
  }

  // ── Next of kin ────────────────────────────────────────────────────────────

  /**
   * The other door: somebody reporting a member who has died.
   *
   * Two facts together — the member's CSP-ID, and a number already named on that
   * member's record. The server answers the same whether or not they go
   * together, so nothing here can be used to ask whether a person is enrolled.
   */
  async requestKinOtp(
    cspId: string,
    msisdn: string,
  ): Promise<{ challengeId: string; expiresIn: number; devCode?: string }> {
    return this.call('POST', '/v1/auth/kin/otp', { cspId, msisdn }, { anonymous: true })
  }

  async verifyKinOtp(challengeId: string, code: string): Promise<Tokens> {
    const tokens = await this.call<Tokens>(
      'POST', '/v1/auth/kin/verify', { challengeId, code }, { anonymous: true },
    )
    this.tokens.write(tokens)
    return tokens
  }

  // ── Officer passwords ──────────────────────────────────────────────────────

  /**
   * Officer forgot-password, by reset code. Console officers only — members
   * have no passwords.
   *
   * The code is delivered to the officer's scheme email, which in the demo
   * means the demo outbox; the response carries the challenge id and its
   * lifetime, never the code. The answer is the same for an unknown username,
   * so this cannot be used to ask whether a name is a console account.
   */
  requestOfficerPasswordReset(
    username: string,
  ): Promise<{ challengeId: string; expiresIn: number }> {
    return this.call(
      'POST', '/v1/auth/officer/password/forgot', { username }, { anonymous: true },
    )
  }

  /** Exchange a reset code for a new password. Single-use: the code dies here. */
  resetOfficerPassword(
    challengeId: string,
    code: string,
    newPassword: string,
  ): Promise<{ changed: boolean }> {
    return this.call(
      'POST', '/v1/auth/officer/password/reset',
      { challengeId, code, newPassword }, { anonymous: true },
    )
  }

  /** The signed-in officer's own password. The current one must be given. */
  changeOfficerPassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<{ changed: boolean }> {
    return this.call(
      'POST', '/v1/auth/officer/password/change', { currentPassword, newPassword },
    )
  }

  /**
   * Reset another officer's password. The server admits only the scheme
   * administrator (Ibrahim); anyone else is refused there, not just here.
   */
  adminResetOfficerPassword(
    userId: string,
    newPassword: string,
  ): Promise<{ changed: boolean }> {
    return this.call(
      'POST', '/v1/auth/officer/password/admin-reset', { userId, newPassword },
    )
  }

  /**
   * For the console, whose tokens are minted by the authorization server rather than by us.
   *
   * The whole set, not just the access token: the refresh token, which
   * sign-out revokes before it is dropped (a retained one could mint a new
   * access token after the server session ended), and the ID token, which
   * sign-out hands back as the logout hint. All three live in memory only.
   */
  adopt(tokens: { accessToken: string; refreshToken?: string; idToken?: string }): void {
    this.tokens.write(tokens)
  }

  /**
   * The tokens this surface currently holds, for sign-out: the ID token is
   * the logout hint and the refresh token is revoked before it is dropped.
   *
   * The object the store holds — read-only for the caller, and gone the
   * moment signOut() runs, so read it first. A member surface holds an
   * access token and nothing else.
   */
  heldTokens(): { accessToken: string; refreshToken?: string; idToken?: string } | null {
    return this.tokens.read()
  }

  signOut(): void {
    this.tokens.clear()
  }

  /**
   * Whether a session is held.
   *
   * On the member surface the token is kept in this tab's sessionStorage, so
   * after a reload this is still true while the server session lives; on the
   * console the store is memory, so this is false after a reload and the
   * officer signs in again — which is the intent.
   */
  hasSession(): boolean {
    return Boolean(this.tokens.read()?.accessToken)
  }

  session(): Promise<Session> {
    return this.call('GET', '/v1/auth/session')
  }

  // ── Member ─────────────────────────────────────────────────────────────────

  summary(): Promise<MemberSummary> {
    return this.call('GET', '/v1/members/me/summary')
  }

  contributions(params: { from?: string; to?: string; limit?: number } = {}): Promise<Ledger> {
    return this.call('GET', `/v1/members/me/contributions${query(params)}`)
  }

  card(): Promise<ProtectionCard> {
    return this.call('GET', '/v1/members/me/card')
  }

  /** The member's own deduction mandate: status, contribution, from when. */
  myMandate(): Promise<MandateView> {
    return this.call('GET', '/v1/members/me/mandate')
  }

  beneficiaries(): Promise<BeneficiarySet> {
    return this.call('GET', '/v1/members/me/beneficiaries')
  }

  /**
   * Replaces the whole set. PUT rather than PATCH because a half-saved split is
   * the one state this record must never be in — the server rejects anything
   * that does not total 100.
   */
  replaceBeneficiaries(
    people: { name: string; relation: string; msisdn?: string; nin?: string; sharePct: number }[],
  ): Promise<{ ok: boolean; people: number }> {
    return this.call('PUT', '/v1/members/me/beneficiaries', { people })
  }

  confirmBeneficiaries(): Promise<{ confirmedAt: string }> {
    return this.call('POST', '/v1/members/me/beneficiaries/confirm', {})
  }

  /**
   * The benefit schedule.
   *
   * <p>Public: it is a price list. Every screen that shows what a tier pays out
   * reads it from here, because a figure a client holds is a figure that is
   * wrong the day the wording changes — and this one is what a family is told
   * they are owed.
   */
  schedule(): Promise<BenefitSchedule> {
    return this.call('GET', '/v1/products/schedule', undefined, { anonymous: true })
  }

  /**
   * What each benefit pays at each tier, as the scheme sets it today.
   *
   * A price list like `schedule()`: the figures live on the server because an
   * admin can change them and the app must quote the new ones without a
   * rebuild. Nothing in the client holds a benefit amount of its own, and
   * nothing falls back to a figure written here — when this read fails the
   * screens say so and show no amount at all.
   */
  benefitAmounts(): Promise<BenefitAmounts> {
    return this.call('GET', '/v1/benefit-amounts')
  }

  /** Who is on the member's record, including anyone taken off. */
  dependants(): Promise<{ dependants: Dependant[] }> {
    return this.call('GET', '/v1/members/me/dependants')
  }

  /** Add somebody to the record. No amount is involved. */
  addDependant(body: { name: string; relation: string; dob: string }): Promise<AddedDependant> {
    return this.call('POST', '/v1/members/me/dependants', body)
  }

  /** Take somebody off. Their row stays. */
  removeDependant(dependantId: string): Promise<RemovedDependant> {
    return this.call('DELETE', `/v1/members/me/dependants/${dependantId}`)
  }

  /**
   * The member's own benefit cases.
   *
   * Separate from the benefit officer's `GET /v1/benefit-cases`, which is a different role
   * reading every member's. Without this the app has no way to find a case a
   * member reported on another device, or last month.
   */
  myBenefitCases(): Promise<{ cases: MyBenefitCase[] }> {
    return this.call('GET', '/v1/members/me/benefit-cases')
  }

  benefitCase(ref: string): Promise<BenefitCase> {
    return this.call('GET', `/v1/benefit-cases/${encodeURIComponent(ref)}`)
  }

  openBenefitCase(body: {
    /** Which cover type — "death" when the caller does not say. */
    kind?: BenefitKind
    reporterRelation: string
    beneficiaryId?: string
    answers?: Record<string, unknown>
  }): Promise<{ caseRef: string; requiredDocs: string[] }> {
    return this.call('POST', '/v1/benefit-cases', body)
  }

  /**
   * Change the benefit amounts, in the same shape as they are served, plus
   * an optional `note` saying why. Scheme admin only — the server refuses
   * anyone else. Returns the amounts as they now stand.
   */
  updateBenefitAmounts(body: Partial<BenefitAmounts> & { note?: string }): Promise<BenefitAmounts> {
    return this.call('PUT', '/v1/benefit-amounts', body)
  }

  /** The change history for the benefit amounts, newest first. Scheme admin only. */
  benefitAmountsHistory(): Promise<{ entries: BenefitAmountHistoryEntry[] }> {
    return this.call('GET', '/v1/benefit-amounts/history')
  }

  /** Attach one document to a benefit case: ask, send, confirm.
   *
   * <p>Three steps rather than a multipart POST, because the middle one does not
   * come here — the file goes straight to object storage on the URL the server
   * hands back. A ten-megabyte scan of a death certificate through the API is a
   * request thread spent copying bytes.
   *
   * The headers matter. Against a bucket they are part of the presigned
   * signature, so the browser must send exactly those and nothing else; a
   * helpfully-added header is a 403 nobody can explain.
   */
  async uploadBenefitCaseDocument(
    ref: string,
    docKey: string,
    file: UploadFile,
    onProgress?: (fraction: number) => void,
  ): Promise<{ docKey: string; outstanding: number }> {
    const where: BenefitCaseUpload = await this.call(
      'POST',
      `/v1/benefit-cases/${encodeURIComponent(ref)}/documents/upload`,
      { docKey, filename: file.name, contentType: file.type, byteSize: file.size },
    )

    onProgress?.(0)
    const sent = await fetch(where.url, {
      method: where.method,
      headers: where.headers,
      body: file.body,
    })
    if (!sent.ok) {
      /*
       * Deliberately not the storage service's own error body. S3 answers in
       * XML with a code like SignatureDoesNotMatch, which is true, unhelpful,
       * and not something to put in front of somebody who has just lost a
       * relative.
       */
      throw new ApiError(
        sent.status,
        'upload_failed',
        'That file did not reach us. Check your connection and try again.',
      )
    }
    onProgress?.(1)

    // The server checks the store before it believes this.
    return this.call('POST', `/v1/benefit-cases/${encodeURIComponent(ref)}/documents`, { docKey })
  }

  /**
   * A document back — the benefit officer's copy, and the reporter's own.
   *
   * Fetched with the session's token rather than linked to. A URL that opens a
   * death certificate without one works for whoever ends up holding it, and
   * these are exactly the reads that belong in an audit trail.
   */
  async benefitCaseDocument(ref: string, docKey: string): Promise<{ blob: Blob; filename: string }> {
    const { blob, headers } = await this.call<{ blob: Blob; headers: Headers }>(
      'GET',
      `/v1/benefit-cases/${encodeURIComponent(ref)}/documents/${encodeURIComponent(docKey)}/file`,
      undefined,
      { binary: true },
    )
    const named = /filename="([^"]+)"/.exec(headers.get('content-disposition') ?? '')
    return { blob, filename: named?.[1] ?? `${docKey}.pdf` }
  }

  // ── Sponsor console ────────────────────────────────────────────────────────

  sponsors(): Promise<{ sponsors: SponsorSummary[] }> {
    return this.call('GET', '/v1/sponsors')
  }

  sponsorDashboard(sponsorId?: string): Promise<SponsorDashboard> {
    return this.call(
      'GET',
      sponsorId ? `/v1/sponsors/${sponsorId}/dashboard` : '/v1/sponsors/me/dashboard',
    )
  }

  /**
   * The scheme-wide dashboard for CSP operations: every sponsor's dashboard,
   * summed, plus the benefit-case queue counts.
   *
   * <p>Operations only, enforced server-side. A sponsor officer calling it is
   * refused — their dashboard is {@link #sponsorDashboard} — and the
   * assessor never calls it at all: the benefit-case queue is their dashboard.
   */
  schemeDashboard(): Promise<SchemeDashboard> {
    return this.call('GET', '/v1/operations/dashboard')
  }

  reconciliation(sponsorId: string, cycleId: string): Promise<Reconciliation> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/reconciliation/${cycleId}`)
  }

  /**
   * One exception, by its own id or by the member CSP id on its closest match —
   * across every cycle, not just the latest one. The detail page reads here.
   */
  exceptionDetail(sponsorId: string, ref: string): Promise<ExceptionDetail> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/reconciliation/exceptions/${encodeURIComponent(ref)}`)
  }

  /** The maker's half. */
  proposeResolution(exceptionId: string, action: string, note: string): Promise<unknown> {
    return this.call('POST', `/v1/reconciliation/exceptions/${exceptionId}/propose`, { action, note })
  }

  /** The checker's half. Refused if you are the one who proposed it. */
  resolveException(exceptionId: string, note: string, matchTo?: string): Promise<unknown> {
    return this.call('POST', `/v1/reconciliation/exceptions/${exceptionId}/resolve`, { note, matchTo })
  }

  closeCycle(sponsorId: string, cycleId: string): Promise<{ closed: boolean; credited: number }> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/cycles/${cycleId}/close`, {})
  }

  /**
   * Hand over a month's schedule.
   *
   * <p>Answers 202 with a batch to watch, not a finished result — the rows are
   * written down before it returns and the load runs behind it. See
   * ScheduleLoader on the server.
   */
  uploadSchedule(
    sponsorId: string,
    body: { period: string; filename: string; rows: ScheduleRow[] },
  ): Promise<{ cycleId: string; batchId: string; rowCount: number }> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/schedules`, body)
  }

  scheduleBatch(sponsorId: string, batchId: string): Promise<ScheduleBatch> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/schedules/${batchId}`)
  }

  /**
   * Every schedule this sponsor has sent, newest first — the shared home for
   * an upload. The upload answers with a batch to watch in the uploader's
   * session only; without this list no other officer could open a schedule
   * somebody else sent.
   */
  scheduleLoads(sponsorId: string): Promise<ScheduleLoads> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/schedules`)
  }

  /**
   * HR-assisted joining (§4.3): enrol one worker, in person at their MDA.
   *
   * <p>The officer verifies the worker with documents, the consent is
   * recorded as assisted with the officer's identity on it, and the enrolment
   * runs on the same consent-gated path as self-service. There is no
   * officer-only enrolment that skips consent — and no list version: every
   * worker is verified in person, one at a time.
   *
   * <p>The NIN goes up and never comes back: the server stores a hash to match
   * on and a ciphertext to re-send with, and no response carries it. Nothing on
   * this client should keep it either — it lives in the form state for as long
   * as the officer is typing and goes when the screen is done with it.
   */
  assistedJoining(sponsorId: string, body: AssistedJoining): Promise<Enrolled> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/joining/assisted`, body)
  }

  /**
   * The manual-review queue for one MDA: the cases waiting for an officer,
   * oldest first.
   *
   * <p>The answer is a bare list, not a wrapper: the controller returns the
   * queue itself, and an empty queue is an empty list — a quiet MDA, not a
   * failure.
   */
  joiningReviews(sponsorId: string): Promise<ReviewItem[]> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/joining/reviews`)
  }

  /**
   * Resolve one review case.
   *
   * <p>{@code cleared} means the officer verified the worker with documents
   * and the worker can now identify again and proceed; {@code rejected} turns
   * the case away. Either way the decision and its reason are on the audit
   * trail, and the case leaves the queue — the answer is the case as it now
   * stands, so the screen never has to guess whether the decision landed.
   */
  resolveReview(
    sponsorId: string,
    profileId: string,
    body: { decision: 'cleared' | 'rejected'; note: string },
  ): Promise<ReviewItem> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/joining/reviews/${profileId}/resolve`, body)
  }

  /**
   * Take somebody off the schedule.
   *
   * <p>A POST to `.../leave` rather than a DELETE of the member, because nothing
   * is deleted: the deduction stops and the cover continues to the grace date in
   * the answer. The verb is the argument.
   */
  leave(
    sponsorId: string,
    memberId: string,
    body: { reason: Leaver['reason']; lastDay: string },
  ): Promise<Leaver> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/members/${memberId}/leave`, body)
  }

  /** Who has left, whose grace runs out soonest last. */
  leavers(sponsorId: string): Promise<{ leavers: Leaver[] }> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/leavers`)
  }

  roster(
    sponsorId: string,
    search?: string,
    limit = 50,
    page = 0,
    filter?: string,
  ): Promise<Roster> {
    return this.call(
      'GET',
      `/v1/sponsors/${sponsorId}/members${query({ search, limit, page, filter })}`,
    )
  }

  /** One member's full record, for HR: consent, mandate, recent contributions. */
  memberDetail(sponsorId: string, memberId: string): Promise<MemberDetail> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/members/${memberId}`)
  }

  /** One member's deduction mandate, for HR — the same shape the member reads. */
  sponsorMemberMandate(sponsorId: string, memberId: string): Promise<MandateView> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/members/${memberId}/mandate`)
  }

  /** This sponsor's collection cycles, newest first — the picker for a past month. */
  sponsorCycles(sponsorId: string): Promise<{ cycles: CycleRow[] }> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/cycles`)
  }

  /**
   * The batch history for the console: this sponsor's batches, newest month first.
   *
   * Filter by month (YYYY-MM), lifecycle status, or batch type. The list is
   * what the schedule screen's history reads; one batch's lines come from
   * `scheduleBatch` on the load that made it.
   */
  payrollBatches(
    sponsorId: string,
    params: { month?: string; status?: string; type?: string } = {},
  ): Promise<PayrollBatches> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/payroll-batches${query(params)}`)
  }

  /**
   * The mandate register (design §6.1, step 1): who holds an active deduction mandate.
   *
   * Only members who opted in appear — this is what a batch is built from. An
   * optional MDA narrows it to the one MDA a batch is built for.
   */
  mandateRegister(sponsorId: string, mda?: string): Promise<MandateRegister> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/mandates${query({ mda })}`)
  }

  /**
   * Build the month's deduction batch from the mandate register. The maker's half.
   *
   * `payrollMonth` is the first day of the month (YYYY-MM-01). The server refuses a
   * second build for the same month and MDA, and refuses the build outright if any
   * active mandate lacks payroll-deduction consent — a member is never deducted
   * without consent, and never silently left out of the file.
   */
  buildBatch(
    sponsorId: string,
    body: { payrollMonth: string; mda: string },
  ): Promise<BatchView> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches`, body)
  }

  /** A batch and its lines, with the control totals the maker and checker both read. */
  getBatch(sponsorId: string, batchId: string): Promise<BatchDetail> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}`)
  }

  /**
   * Authorise a draft batch. The checker's half.
   *
   * The server refuses the officer who built the batch — maker and checker are
   * never the same person — so the screen greys this out for a maker too, rather
   * than offering a button the API then refuses.
   */
  authoriseBatch(sponsorId: string, batchId: string): Promise<BatchView> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/authorise`, {})
  }

  /** Submit an authorised batch to IPPIS. */
  submitBatch(sponsorId: string, batchId: string): Promise<BatchView> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/submit`, {})
  }

  /**
   * Ingest a remittance as JSON lines. Posts to the ledger from the remittance,
   * never from the instruction: matched posts full, partial posts what arrived,
   * rejected posts nothing. Re-posting the same remittance is idempotent.
   */
  ingestRemittance(
    sponsorId: string,
    batchId: string,
    lines: { serviceNo: string; deductedAmountMinor: number; status: 'MATCHED' | 'PARTIAL' | 'REJECTED'; reason?: string }[],
  ): Promise<IngestResult> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/remittance`, { lines })
  }

  /**
   * Ingest a remittance file (§12.3 CSV), as it arrived from IPPIS.
   *
   * The file's `batch_id` column must be this batch's UUID — the server refuses a
   * row for any other batch rather than applying it to the wrong members. The
   * demo fixture carries a placeholder batch id, so it has to be rewritten to the
   * batch's UUID before upload; the batch panel says so next to the button.
   */
  ingestRemittanceCsv(sponsorId: string, batchId: string, csv: string): Promise<IngestResult> {
    return this.call(
      'POST',
      `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/remittance`,
      csv,
      { textBody: true },
    )
  }

  /**
   * Reconcile a batch against its remittance: every line ends matched, partial, or
   * rejected. A line the remittance never mentioned is rejected here, with an
   * exception raised for it — nothing is silently dropped.
   */
  reconcileBatch(sponsorId: string, batchId: string): Promise<ReconcileResult> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/reconcile`, {})
  }

  /**
   * Build a reversal batch against a reconciled deduction batch. The maker's half.
   *
   * Each line names the member, the amount in kobo, and why — the server refuses
   * a line for a member with no posted contribution in the original batch, an
   * amount above what was posted, a repeated member, or a blank reason, and
   * refuses the batch outright unless the original is reconciled (409
   * `batch_not_reconciled`). The reversal is born a draft: a different checker
   * authorises it, then it is posted to the ledger with {@link postReversal}.
   * There is no idempotency key on this call — a retry after a dropped
   * connection can build a second draft — so the screen disables the button
   * while the build is in flight.
   */
  createReversalBatch(
    sponsorId: string,
    batchId: string,
    lines: { memberId: string; amountMinor: number; reason: string }[],
  ): Promise<BatchView> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/reversals`, { lines })
  }

  /**
   * Post an authorised reversal batch to the ledger. The maker's half, after the
   * checker's authorisation.
   *
   * The server refuses anything but an authorised reversal batch (409
   * `batch_not_authorised`), and posting is idempotent at the ledger: a retry
   * re-inserts nothing, because the reversal contribution conflicts on
   * (batch, member, period) and is skipped. The batch ends reconciled.
   */
  postReversal(sponsorId: string, reversalBatchId: string): Promise<BatchView> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${reversalBatchId}/post-reversal`, {})
  }

  /** The deduction instruction file (§12.3), as text — what was sent to IPPIS. */
  async instructionCsv(sponsorId: string, batchId: string): Promise<string> {
    const { text } = await this.call<{ text: string; headers: Headers }>(
      'GET',
      `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/instruction`,
      undefined,
      { raw: true },
    )
    return text
  }

  /** Sample IPPIS return remittance CSV pre-stamped with this batch's UUID for exchange testing. */
  async sampleRemittanceCsv(sponsorId: string, batchId: string): Promise<string> {
    const { text } = await this.call<{ text: string; headers: Headers }>(
      'GET',
      `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/sample-remittance`,
      undefined,
      { raw: true },
    )
    return text
  }

  /** Receive a return remittance from the MDA / IPPIS exchange (mock or remote feed). */
  receiveExchangeReturn(sponsorId: string, batchId: string): Promise<IngestResult> {
    return this.call('POST', `/v1/sponsors/${sponsorId}/payroll-batches/${batchId}/exchange-return`, {})
  }

  /** Whether a load left a signed roll file, and what it is. */
  rollFile(sponsorId: string, batchId: string): Promise<RollFile> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/schedules/${batchId}/roll-file`)
  }

  /**
   * The roll file itself, or its detached signature.
   *
   * Both come through this service rather than as a link to the bucket — the
   * file lists every name and service number on a payroll, and a presigned URL
   * works for whoever ends up holding it.
   */
  async rollFileDownload(
    sponsorId: string,
    batchId: string,
    part: 'download' | 'signature',
  ): Promise<{ blob: Blob; filename: string }> {
    const { blob, headers } = await this.call<{ blob: Blob; headers: Headers }>(
      'GET',
      `/v1/sponsors/${sponsorId}/schedules/${batchId}/roll-file/${part}`,
      undefined,
      { binary: true },
    )
    const named = /filename="([^"]+)"/.exec(headers.get('content-disposition') ?? '')
    return {
      blob,
      filename: named?.[1] ?? `${batchId}.txt${part === 'signature' ? '.asc' : ''}`,
    }
  }

  /** The benefit officer's queue — every member's benefit cases, not one sponsor's. */
  benefitCaseQueue(): Promise<{ cases: BenefitCaseQueueItem[] }> {
    return this.call('GET', '/v1/benefit-cases')
  }

  /**
   * What needs this officer, across the whole scheme — the "Needs your
   * decision" card and the navigation badges. The server returns only what
   * the caller's role may act on (or, for a viewer, read-only summaries),
   * so the client renders what it is given and never filters by role.
   */
  attention(): Promise<Attention> {
    return this.call('GET', '/v1/attention')
  }

  /**
   * The benefit officer's decision.
   *
   * `amountMinor` is optional and, if given, must match the amount the tier rules
   * give — the officer confirms the amount, never sets it. The note is required
   * by the server and is kept on the case trail — a decline with no reason on
   * the record is the thing an ombudsman asks about.
   */
  decideBenefitCase(
    ref: string,
    body: { decision: 'approve' | 'decline' | 'request_more'; note: string; amountMinor?: number },
  ): Promise<{ ref: string; status: string }> {
    return this.call('POST', `/v1/benefit-cases/${encodeURIComponent(ref)}/decide`, body)
  }

  /**
   * Send an approved benefit case's money. A different permission, held by a different
   * person — the server refuses the benefit officer who decided it, and so does the
   * database.
   */
  payBenefitCase(ref: string, body: { bankCode: string; accountNumber: string }): Promise<Paid> {
    return this.call('POST', `/v1/benefit-cases/${encodeURIComponent(ref)}/pay`, body)
  }

  /**
   * An export, as a file the browser can save.
   *
   * <p>Not a link the screen can point at: every request carries a bearer token,
   * and a URL that works without one is an export anybody can fetch. So it is a
   * normal authenticated call whose body happens to be CSV, and the caller turns
   * it into a download.
   */
  async report(
    sponsorId: string,
    kind: string,
    params?: string | { period?: string; from?: string; to?: string },
  ): Promise<{ filename: string; csv: string }> {
    const q = typeof params === 'string' ? { period: params } : (params ?? {})
    const { text, headers } = await this.call<{ text: string; headers: Headers }>(
      'GET',
      `/v1/sponsors/${sponsorId}/reports/${kind}${query(q)}`,
      undefined,
      { raw: true },
    )
    // The server names the file. A folder of report.csv, report(1).csv,
    // report(2).csv is how the wrong month reaches an auditor.
    const named = /filename="([^"]+)"/.exec(headers.get('content-disposition') ?? '')
    return { filename: named?.[1] ?? `${kind}.csv`, csv: text }
  }

  /** The money, month by month. Derived from the ledger, not a stored summary. */
  remittances(
    sponsorId: string,
    params: { from?: string; to?: string; limit?: number } = {},
  ): Promise<{ remittances: Remittance[] }> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/remittances${query(params)}`)
  }

  /** Exceptions by kind across an optional date range. */
  exceptionsSummary(
    sponsorId: string,
    params: { from?: string; to?: string } = {},
  ): Promise<ExceptionRangeSummary> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/exceptions/summary${query(params)}`)
  }

  /** Outbound and inbound data exchange transfers between CSP and the MDA / IPPIS rail. */
  exchanges(sponsorId: string): Promise<{ exchanges: DataExchange[] }> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/exchanges`)
  }

  /** Who can act for this sponsor, and what each role may do. Admin only. */
  consoleUsers(sponsorId: string): Promise<{ users: ConsoleUser[] }> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/users`)
  }

  /** The sponsor's own audit trail. */
  auditTrail(sponsorId: string): Promise<{ entries: AuditEntry[] }> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/audit`)
  }

  /**
   * Calls to outside systems that are stuck or failed. Operations only — the
   * endpoint refuses any session that is not scheme operations, so this is
   * never called for another role.
   */
  stuckIntegrationCalls(): Promise<{ calls: StuckIntegrationCall[] }> {
    return this.call('GET', '/v1/operations/integration-calls/stuck')
  }

  /** Benefit cases on one sponsor's members, thinned to what an MDA may see. */
  sponsorBenefitCases(sponsorId: string): Promise<SponsorBenefitCases> {
    return this.call('GET', `/v1/sponsors/${sponsorId}/benefit-cases`)
  }

  // ── plumbing ───────────────────────────────────────────────────────────────

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    options: { anonymous?: boolean; raw?: boolean; binary?: boolean; textBody?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {}
    if (body !== undefined) headers['Content-Type'] = options.textBody ? 'text/csv' : 'application/json'

    const held = this.tokens.read()

    // Whether this request carried a token, decided before the fetch starts.
    // A request that went out without one — the member summary fired before
    // sign-in, or one still in flight when a code is verified — cannot be
    // evidence that a session ended: its 401 says only that no token was
    // sent. Treating it as a sign-out wipes a token written while it was in
    // flight, and the shell bounces a freshly signed-in member back to
    // sign-in. Only a 401 on a request that did carry a token ends a session.
    const hadToken = Boolean(held?.accessToken)

    if (!options.anonymous && held?.accessToken) {
      headers.Authorization = `Bearer ${held.accessToken}`
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : options.textBody ? String(body) : JSON.stringify(body),
    })

    if (response.status === 204) return undefined as T

    /*
     * A body that is not text at all — a scanned certificate.
     *
     * Read before `text()` gets to it: decoding a PDF or a JPEG as UTF-8 and
     * re-encoding it produces a file that opens as garbage, and the failure
     * looks like a storage problem rather than a client one.
     */
    if (response.ok && options.binary) {
      return { blob: await response.blob(), headers: response.headers } as T
    }

    const text = await response.text()
    const payload = text ? safeJson(text) : null

    /*
     * A response that is not JSON — an export, today.
     *
     * Through the same method rather than its own fetch, because everything
     * above this line is the part worth sharing: the bearer token, and the
     * single sign-out on a 401. A second fetch elsewhere would be a second
     * place for a session to go stale differently.
     */
    if (response.ok && options.raw) {
      return { text, headers: response.headers } as T
    }

    if (!response.ok) {
      if (response.status === 401 && !options.anonymous && hadToken) {
        this.tokens.clear()
        this.onSignedOut?.()
      }
      throw new ApiError(
        response.status,
        (payload as { error?: string } | null)?.error ?? 'error',
        (payload as { message?: string } | null)?.message ?? `Request failed (${response.status})`,
      )
    }

    return payload as T
  }
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const rendered = search.toString()
  return rendered ? `?${rendered}` : ''
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    // A proxy or a WAF returning HTML on an error page is not JSON, and the
    // client should say that rather than throwing a parse error at the screen.
    return { message: text.slice(0, 200) }
  }
}
