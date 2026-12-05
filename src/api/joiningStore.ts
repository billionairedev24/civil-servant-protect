import type { JoiningResolved, JoiningStatus } from './types'

/**
 * A joining in flight, held across reloads.
 *
 * The joining id is the bearer for resuming — the status read takes nothing
 * else — and the matched record is what the worker confirms on the resolve
 * step. Neither is a session: the token is kept in this tab's
 * sessionStorage alongside it, so a reload with a live session resumes
 * straight into the record, and a reload after the session expired still
 * means verifying again. The
 * record held here is the same one identify showed on screen (name, MDA,
 * grade, masked phone), and nothing more.
 *
 * sessionStorage, not localStorage: this is in flight for minutes and must not
 * outlive the tab — the oidc flow keeps its in-flight state the same way, and
 * a joining left in storage after the tab closes would let the next person on
 * a shared machine pick up somebody else's enrolment.
 */
const KEY = 'csp.joining'

export interface StoredJoining {
  joiningId: string
  resolved: JoiningResolved
}

export function loadStoredJoining(): StoredJoining | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredJoining
    if (!parsed?.joiningId || !parsed?.resolved) return null
    return parsed
  } catch {
    return null
  }
}

export function saveStoredJoining(joiningId: string, resolved: JoiningResolved): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.setItem(KEY, JSON.stringify({ joiningId, resolved }))
  } catch {
    // Full or unavailable storage must not break joining.
  }
}

export function clearStoredJoining(): void {
  try {
    if (typeof sessionStorage === 'undefined') return
    sessionStorage.removeItem(KEY)
  } catch {
    // Already gone is gone.
  }
}

/**
 * Whether a joining status can pick up where the member left off.
 *
 * Invited, enrolled and declined all resume at the record screen — an
 * enrolled member verifies to open their record, a declined member can still
 * join — and under review resumes at the review notice. Rejected, exited and
 * unresolved cannot resume: there is no record to go back to, so the member
 * starts again.
 */
export function isResumableJoiningStatus(status: string): boolean {
  return status === 'invited' || status === 'enrolled' || status === 'declined' || status === 'under_review'
}

/**
 * The stored record, updated with what the status read says now.
 *
 * The status read carries no name or phone, so the stored record supplies
 * those and the status supplies the rest: whether the record still needs a
 * check, why, and what the member's standing is.
 */
export function applyJoiningStatus(stored: StoredJoining, status: JoiningStatus): JoiningResolved {
  return {
    ...stored.resolved,
    joiningId: status.joiningId,
    status: status.status,
    needsReview: status.needsReview,
    reviewReason: status.reviewReason,
  }
}
