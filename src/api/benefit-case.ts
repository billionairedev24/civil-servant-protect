import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, type UploadFile } from './client'
import { keys } from './queries'
import { useApi } from './provider'

/**
 * Reporting a death, shared by both member surfaces.
 *
 * The phone photographs the papers and the web takes a dragged-in scan, but the
 * steps underneath are identical — report the death, send each document, finish —
 * and they were about to be written twice. They will be written a third time in
 * React Native, which is the real reason this is a hook with no JSX in it.
 *
 * There is one benefit and therefore one flow: the death benefit. No type
 * choice — the wizard asks who is reporting, not what happened.
 *
 * It holds the case reference for the length of the wizard and nothing else.
 * Everything a member sees afterwards comes back from the server.
 */

/** Wizard choice → who is reporting. Order matches `t.cl_o[1]`. */
const RELATIONS = ['self', 'spouse', 'next_of_kin'] as const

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
  open: (relationIndex: number) => Promise<string | null>
  send: (docKey: string, file: UploadFile) => Promise<void>
  reset: () => void
}

export function useBenefitCaseWizard(): BenefitCaseWizard {
  const { api, live } = useApi()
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
    async (relationIndex: number) => {
      // API-only: with no API there is nothing to open, and the wizard must
      // say so rather than walk through as if a case had been opened.
      if (!live || !api) {
        setError('The service is not reachable. Check your connection and try again.')
        return null
      }
      if (ref) return ref

      setOpening(true)
      setError(null)
      try {
        const opened = await api.openBenefitCase({
          reporterRelation: RELATIONS[relationIndex] ?? 'next_of_kin',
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
        setError('The service is not reachable. Check your connection and try again.')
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
