/**
 * What a benefit case's documents are called, and what may be sent.
 *
 * Plain data and one function, in a module with no React in it, because the
 * phone app needs both and can take neither a `<button>` nor a file input. The
 * web's `DocumentPicker` re-exports them so no screen had to change.
 */
import type { Strings } from '../i18n'

/** What the API accepts. Stated here too, so the file dialogue offers only those. */
export const ACCEPTED = 'application/pdf,image/jpeg,image/png'

/**
 * The name of one required document, from the translated `doc_*` keys.
 *
 * Takes the strings table because this module has no React in it and cannot
 * call useT itself — every caller passes the `t` it already holds.
 *
 * Falls back to the translated generic "Document". That is deliberate: the
 * server's list changes with the underwriter's wording version, and a document
 * this build has never heard of should still read as a document rather than
 * vanish from a list somebody has to complete — but the fallback must not be
 * the English key with its underscores taken out.
 */
export function docName(key: string, t: Strings): string {
  const named = (t as unknown as Record<string, string | undefined>)[`doc_${key}`]
  return named ?? t.sh_unknown_document
}

