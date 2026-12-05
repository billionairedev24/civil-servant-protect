import { createMMKV } from 'react-native-mmkv'
import { LANGS, type Lang } from '../../src/i18n'
import type { TokenStore } from '../../src/api/client'
import type { JoiningResolved, MemberSummary } from '../../src/api/types'

/**
 * What survives the app being closed.
 *
 * MMKV rather than AsyncStorage, which the build spec asks for and which is the
 * right call for the reason it usually is not: this is read synchronously
 * during the first render. The protection card has to be on screen before the
 * network has been touched, because the moment it is most needed is at a
 * hospital gate with no signal, and an async read means a blank card and a
 * spinner in exactly that moment.
 */
const store = createMMKV({ id: 'csp' })

const CARD_KEY = 'card.summary'
const QR_KEY = 'card.qr'
const JOINING_KEY = 'joining'
const LANG_KEY = 'lang'

/**
 * The member's language, kept across cold starts.
 *
 * Read synchronously on the first render, like the card — a language that
 * arrives after the first paint is a screen that flashes English first. An
 * unknown stored value is treated as no stored value, never trusted.
 */
export function readStoredLang(): Lang | null {
  try {
    const held = store.getString(LANG_KEY)
    if (!held) return null
    return LANGS.some(([code]) => code === held) ? (held as Lang) : null
  } catch {
    return null
  }
}

export function rememberLang(lang: Lang): void {
  try {
    store.set(LANG_KEY, lang)
  } catch {
    // A full disk is not a reason to fail the screen that just loaded fine.
  }
}

/**
 * A joining in flight, held across the app being closed.
 *
 * The joining id is the bearer for resuming — the status read takes nothing
 * else — and the matched record is what the worker confirms on the resolve
 * step. Neither is a session: the token still lives in memory only, and
 * closing the app still ends the session. The record held here is the same
 * one identify showed on screen (name, MDA, grade, masked phone), and
 * nothing more.
 */
export function rememberJoining(joiningId: string, resolved: JoiningResolved): void {
  try {
    store.set(JOINING_KEY, JSON.stringify({ joiningId, resolved }))
  } catch {
    // A full disk is not a reason to fail the screen that just loaded fine.
  }
}

export function readJoining(): { joiningId: string; resolved: JoiningResolved } | null {
  try {
    const held = store.getString(JOINING_KEY)
    if (!held) return null
    const parsed = JSON.parse(held) as { joiningId: string; resolved: JoiningResolved }
    if (!parsed?.joiningId || !parsed?.resolved) return null
    return parsed
  } catch {
    return null
  }
}

export function forgetJoining(): void {
  try {
    store.remove(JOINING_KEY)
  } catch {
    // Already gone is gone.
  }
}

/**
 * The session, as the spec describes it: a verification session, in memory
 * only.
 *
 * There is no refresh token to keep — a session lasts minutes, is bound to
 * one member, and then expires (Appendix B.1). Closing the app ends it, and
 * opening it again means identifying and verifying again, which is the
 * design rather than a session lost by accident. What survives the app being
 * closed is the protection card below, not the session.
 *
 * Not encrypted here. MMKV can encrypt with a key, but a key held beside the
 * data protects against nothing; the right answer is the Android keystore, and
 * that is written down in the README rather than pretended at.
 */
export function deviceTokenStore(): TokenStore {
  let access = ''
  return {
    read: () => (access ? { accessToken: access } : null),
    write: (tokens) => {
      access = tokens.accessToken
    },
    clear: () => {
      access = ''
    },
  }
}

/**
 * The card, kept for when there is no network.
 *
 * Only what the card shows: the name, the CSP-ID, the cover and who it pays.
 * Not the ledger, not the benefit case — a stale contribution figure is a wrong
 * figure, and this is a cache rather than a copy of the record.
 */
export function rememberCard(summary: MemberSummary): void {
  try {
    store.set(CARD_KEY, JSON.stringify(summary))
  } catch {
    // A full disk is not a reason to fail the screen that just loaded fine.
  }
}

export function rememberedCard(): MemberSummary | null {
  try {
    const held = store.getString(CARD_KEY)
    return held ? (JSON.parse(held) as MemberSummary) : null
  } catch {
    return null
  }
}

/**
 * The card's QR, kept for the same reason and more urgently.
 *
 * The summary above is what the card *says*; this is what a gate *scans*, and
 * it is the half that cannot be reconstructed from memory or read off the
 * screen by a person. Stored separately from the summary because it comes from
 * a different endpoint and expires on its own ninety-day clock.
 *
 * A data URI, so nothing has to be fetched or decoded to show it — which is the
 * whole point at a gate with no signal.
 */
export function rememberQr(dataUri: string): void {
  try {
    store.set(QR_KEY, dataUri)
  } catch {
    // As above: a full disk should not break the screen that just worked.
  }
}

export function rememberedQr(): string | null {
  try {
    return store.getString(QR_KEY) ?? null
  } catch {
    return null
  }
}

/** Signing out takes the card with it. The next person on this handset is not them. */
export function forgetEverything(): void {
  store.remove(CARD_KEY)
  store.remove(QR_KEY)
  store.remove(JOINING_KEY)
}
