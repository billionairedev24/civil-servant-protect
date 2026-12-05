import type { UseQueryResult } from '@tanstack/react-query'
import { fill, useT } from '../i18n'
import { Icon } from '../components/Icon'
import { C } from '../theme/tokens'
import { useApi } from './provider'

/**
 * Reading a screen's data, API-only.
 *
 * Every read hook returns the server's data and nothing else: there is no
 * fixture to stand in while a request is in flight or after one fails, so a
 * screen must render a loading or failed state rather than invented figures.
 * On a product whose entire promise is that the numbers can be trusted, a
 * quiet, plausible fallback is the worst possible failure mode.
 *
 * Screens read through here and render {@link NotLive} when `failed` is set,
 * and a loading state while `data` is undefined.
 */
export function useLive<T>(
  query: UseQueryResult<T>,
): { data: T | undefined; failed: boolean; live: boolean; provisional: boolean } {
  const { live } = useApi()
  return {
    data: query.data,
    failed: live && query.isError,
    live,
    /*
     * Kept for call sites that gate one read on another (the benefit-case
     * tracker takes a reference out of the case list). With no placeholder
     * data there is nothing provisional on screen; the detail query itself
     * stays disabled until the list has loaded and supplied a reference.
     */
    provisional: false,
  }
}

/**
 * Shown above figures that could not be refreshed.
 *
 * Says what is wrong and what it means for what is on screen, because "Error"
 * tells a member nothing they can act on. It does not blank the screen: the
 * layout, the labels and the structure are all still useful, and a member on a
 * flapping connection who loses the whole page has lost more than they gained.
 */
/**
 * `what` is the translated fragment for the thing that failed
 * (`t.sh_notlive_what_*`) — call sites pass the fragment, never English, and
 * the sentence itself comes from `t.sh_notlive_template`. The default is the
 * generic "These figures" fragment.
 */
export function NotLive({ what }: { what?: string }) {
  const t = useT()
  return (
    <div
      role="status"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 9, margin: '12px 0',
        padding: '11px 12px', border: `1px solid ${C.ochreBorder}`, borderRadius: 10,
        background: C.ochreBg, color: C.ochreInk, fontSize: 13, lineHeight: 1.45,
      }}
    >
      <Icon name="ph-fill ph-cloud-slash" size={16} color={C.ochre} />
      <span>
        {fill(t.sh_notlive_template, { what: what ?? t.sh_notlive_what_figures })}
      </span>
    </div>
  )
}

/*
 * The formatters live in `format.ts` and are re-exported here.
 *
 * Every screen imports them from this module and should keep doing so — the
 * split exists so that a bundle with no DOM in it (the phone) can take the
 * formatting without the components.
 */
export {
  BENEFIT_LABEL_INDEX, LONG_MONTHS, benefitValue, dayFirst, monthName, naira, periodLabel,
  shortNaira, titleCase,
} from './format'
