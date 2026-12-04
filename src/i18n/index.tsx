import { createContext, useContext, type ReactNode } from 'react'
import { STRINGS, type Lang, type Strings } from './strings'

export { LANGS, type Lang, type Strings } from './strings'

const LangContext = createContext<Lang>('en')

export function LangProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>
}

/** The active language's full string table. */
export function useT(): Strings {
  return STRINGS[useContext(LangContext)] ?? STRINGS.en
}

export function useLang(): Lang {
  return useContext(LangContext)
}

/** Fills `{tier}`-style holes in a copy key. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? values[key] : whole,
  )
}

/**
 * What the review queue means, in the worker's terms rather than the server's.
 *
 * One helper for the three join screens (web, phone web, handset) — they used
 * to carry three copies of this switch over English literals.
 */
export function reviewReasonText(t: Strings, reason: string | null): string {
  switch (reason) {
    case 'nin_not_found':
      return t.ph_join_reason_nin_not_found
    case 'dob_mismatch':
      return t.ph_join_reason_dob_mismatch
    case 'name_mismatch':
      return t.ph_join_reason_name_mismatch
    case 'no_match_service_no':
      return t.ph_join_reason_no_match_service_no
    case 'vnin_unavailable':
      return t.ph_join_reason_vnin_unavailable
    default:
      return t.ph_join_reason_default
  }
}
