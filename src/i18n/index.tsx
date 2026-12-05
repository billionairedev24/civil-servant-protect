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

/**
 * What a benefit case is for, in the member's words.
 *
 * One helper for the three member surfaces — they used to carry three copies
 * of this switch over English literals. A kind the client has never heard of,
 * and a case opened before kinds existed, both read as death: those were the
 * only cases there were.
 */
export function benefitKindName(t: Strings, kind: string | null | undefined): string {
  switch (kind) {
    case 'accidental_death':
      return t.ph_ben2_kind_accidental_death
    case 'accident':
      return t.ph_ben2_kind_accident
    case 'sickness':
      return t.ph_ben2_kind_sickness
    case 'disability':
      return t.ph_ben2_kind_disability
    case 'temporary_disability':
      return t.ph_ben2_kind_temporary_disability
    case 'education_support':
      return t.ph_ben2_kind_education_support
    case 'funeral_advance':
      return t.ph_ben2_kind_funeral_advance
    default:
      return t.ph_ben2_kind_death
  }
}

/** What kind of disability, in the member's words. Unknown values read as permanent total. */
export function disabilitySubtypeName(t: Strings, subtype: string | null | undefined): string {
  switch (subtype) {
    case 'two_limbs':
      return t.ben2_dis_subtype_two_limbs
    case 'one_limb':
      return t.ben2_dis_subtype_one_limb
    case 'sight_both_eyes':
      return t.ben2_dis_subtype_sight_both_eyes
    case 'sight_one_eye':
      return t.ben2_dis_subtype_sight_one_eye
    case 'other':
      return t.ben2_dis_subtype_other
    default:
      return t.ben2_dis_subtype_permanent_total
  }
}
