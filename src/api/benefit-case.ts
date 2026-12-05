import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, type UploadFile } from './client'
import { keys } from './queries'
import { useApi } from './provider'
import { useT } from '../i18n'
import type { BenefitAmounts, BenefitKind } from './types'

/**
 * Asking for a benefit, from a phone or the web.
 *
 * The phone photographs the papers and the web takes a dragged-in scan, but the
 * steps underneath are identical — say what happened, say who for, send each
 * document, finish — and they were about to be written twice. They will be
 * written a third time in React Native, which is the real reason this is a hook
 * with no JSX in it.
 *
 * Eight cover types, in the order the wizard lists them: death (natural),
 * accidental death, accident, sickness, disability, temporary disability,
 * funeral advance, education support. The case is created with the kind the
 * member chose, and the server decides which papers that kind needs — the
 * client never carries a per-type paper list of its own.
 *
 * It holds the case reference for the length of the wizard and nothing else.
 * Everything a member sees afterwards comes back from the server.
 */

/** The eight cover types, in the order the wizard lists them. */
export const BENEFIT_KINDS: readonly BenefitKind[] = [
  'death',
  'accidental_death',
  'accident',
  'sickness',
  'disability',
  'temporary_disability',
  'funeral_advance',
  'education_support',
]

/** The disability sub-types (proposal §9.3 scale), in the order the wizard lists them. */
export const DISABILITY_SUBTYPES = [
  'permanent_total',
  'two_limbs',
  'one_limb',
  'sight_both_eyes',
  'sight_one_eye',
  'other',
] as const

export type DisabilitySubtype = (typeof DISABILITY_SUBTYPES)[number]

/** Share of the tier disability sum a sub-type pays: 100%, or 50% for one limb / one eye. */
export function disabilityPct(subtype: string | null | undefined): number {
  return subtype === 'one_limb' || subtype === 'sight_one_eye' ? 50 : 100
}

/**
 * Whether the request is the member's own. An accident, a serious illness, a
 * disability or a temporary disability happens to the member; a death, an
 * accidental death, a funeral or education support is reported by a
 * beneficiary or HR. The "who for" step offers only the reporter the kind
 * allows.
 */
export function isSelfKind(kind: BenefitKind): boolean {
  return kind === 'accident' || kind === 'sickness' || kind === 'disability' || kind === 'temporary_disability'
}

/** Extra inputs a kind needs before its amount can be known. */
export interface AmountOptions {
  /** Disability sub-type (disability cases). */
  disabilitySubtype?: string | null
  /** Weeks off work, 1–12 (temporary-disability cases). */
  weeks?: number | null
  /** Medical bills in whole naira (accident cases). */
  medicalBillsNaira?: number | null
}

/**
 * What this kind pays this member, in minor units — or null when it cannot be
 * known yet.
 *
 * The endpoint quotes naira and keys the per-tier kinds by the monthly
 * contribution in naira, so the conversion to minor and the tier lookup both
 * happen here, once. Funeral advance and education support are flat, the same
 * at every tier. Accidental death pays life + the accidental-death amount.
 * Disability pays the tier sum times the sub-type percentage. Temporary
 * disability pays the weekly rate times the weeks, capped at the maximum
 * weeks. Accident reimburses the medical bills up to the tier limit — with
 * no bills entered yet the limit itself is shown. Null covers every
 * not-yet-loaded and every unknown-tier case: the screens show no amount
 * rather than a guessed one.
 */
export function amountForKind(
  amounts: BenefitAmounts | undefined,
  kind: BenefitKind,
  contributionMinor: number | null | undefined,
  opts: AmountOptions = {},
): number | null {
  if (!amounts) return null
  if (kind === 'funeral_advance') return amounts.funeral_advance * 100
  if (kind === 'education_support') {
    return amounts.education_support == null ? null : amounts.education_support * 100
  }
  if (kind === 'temporary_disability') {
    const td = amounts.temporary_disability
    if (!td || !(td.weekly > 0)) return null
    const weeks = Math.min(Math.max(opts.weeks ?? 1, 1), td.max_weeks > 0 ? td.max_weeks : 12)
    return weeks * td.weekly * 100
  }
  if (contributionMinor == null) return null
  const tierKey = String(Math.round(contributionMinor / 100))
  if (kind === 'accidental_death') {
    const life = amounts.death?.[tierKey]
    const extra = amounts.accidental_death?.[tierKey]
    return life == null || extra == null ? null : (life + extra) * 100
  }
  const quoted = amounts[kind]?.[tierKey]
  if (quoted == null) return null
  if (kind === 'disability') return Math.round((quoted * disabilityPct(opts.disabilitySubtype)) / 100) * 100
  if (kind === 'accident') {
    return opts.medicalBillsNaira != null
      ? Math.min(opts.medicalBillsNaira, quoted) * 100
      : quoted * 100
  }
  return quoted * 100
}

/** Wizard choice → who is reporting. The phone's `cl_o[1]` is in this order. */
export const REPORTER_RELATIONS = ['self', 'spouse', 'next_of_kin'] as const

/** Per-document progress. `failed` is a document to try again, not a dead case. */
export type DocState = 'waiting' | 'sending' | 'received' | 'failed'

export interface BenefitCaseWizard {
  /** Set once the benefit case exists on the server. Null until then. */
  ref: string | null
  /** What this case actually needs — the server's list, never a fixed one. */
  requiredDocs: string[]
  docState: Record<string, DocState>
  outstanding: number
  opening: boolean
  /** A message fit to read on the worst day of somebody's life, or null. */
  error: string | null
  /**
   * Open the case. `answers` carries the kind's extra inputs — the disability
   * sub-type, the weeks off work, the medical bills — so the server can work
   * out the payable and ask for the right papers.
   */
  open: (relation: string, kind?: BenefitKind, answers?: Record<string, unknown>) => Promise<string | null>
  send: (docKey: string, file: UploadFile) => Promise<void>
  reset: () => void
}

export function useBenefitCaseWizard(): BenefitCaseWizard {
  const { api, live } = useApi()
  const t = useT()
  const queryClient = useQueryClient()

  const [ref, setRef] = useState<string | null>(null)
  const [requiredDocs, setRequiredDocs] = useState<string[]>([])
  const [docState, setDocState] = useState<Record<string, DocState>>({})
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = useCallback(() => {
    setRef(null)
    setRequiredDocs([])
    setDocState({})
    setError(null)
  }, [])

  const open = useCallback(
    async (relation: string, kind: BenefitKind = 'death', answers?: Record<string, unknown>) => {
      // API-only: with no API there is nothing to open, and the wizard must
      // say so rather than walk through as if a case had been opened.
      if (!live || !api) {
        setError(t.sh_err_service_unreachable)
        return null
      }
      if (ref) return ref

      setOpening(true)
      setError(null)
      try {
        const opened = await api.openBenefitCase({
          reporterRelation: relation,
          kind,
          answers,
        })
        setRef(opened.caseRef)
        setRequiredDocs(opened.requiredDocs)
        setDocState(Object.fromEntries(opened.requiredDocs.map((k) => [k, 'waiting' as DocState])))
        // The case list is how the tracking screen finds this case at all.
        queryClient.invalidateQueries({ queryKey: keys.member() })
        return opened.caseRef
      } catch (e) {
        setError(e instanceof ApiError ? e.message : null)
        return null
      } finally {
        setOpening(false)
      }
    },
    [api, live, ref, queryClient],
  )

  const send = useCallback(
    async (docKey: string, file: UploadFile) => {
      if (!live || !api || !ref) {
        setError(t.sh_err_service_unreachable)
        return
      }

      setDocState((s) => ({ ...s, [docKey]: 'sending' }))
      setError(null)
      try {
        await api.uploadBenefitCaseDocument(ref, docKey, file)
        setDocState((s) => ({ ...s, [docKey]: 'received' }))
        // The last document moves the case to verification, so both the list and
        // the case's own record are now out of date.
        queryClient.invalidateQueries({ queryKey: keys.member() })
        queryClient.invalidateQueries({ queryKey: keys.benefitCase(ref) })
      } catch (e) {
        /*
         * The document goes back to being one that needs sending, and the case
         * is untouched. Half a certificate is not a state this wizard can be
         * in: the server only counts a document once the bytes are in the
         * store, so a failure here costs one retry and nothing else.
         */
        setDocState((s) => ({ ...s, [docKey]: 'failed' }))
        setError(e instanceof ApiError ? e.message : null)
      }
    },
    [api, live, ref, queryClient],
  )

  const outstanding = requiredDocs.filter((k) => docState[k] !== 'received').length

  return {
    ref,
    requiredDocs,
    docState,
    outstanding,
    opening,
    error,
    open,
    send,
    reset,
  }
}
