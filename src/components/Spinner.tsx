import type { CSSProperties } from 'react'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { C } from '../theme/tokens'

/**
 * The one loading indicator in the app.
 *
 * A wait used to be the word "Loading…" on its own, or a button whose label
 * swapped to "Sending…" — text that reads as a state, not as work in
 * progress, and nothing at all on the screens that returned null while a
 * fetch ran. Every async wait now shows this: the `ph-circle-notch` glyph
 * turning on the `csp-spin` keyframe in `theme/tokens.css`, in the green
 * unless the surface it sits on says otherwise. One component, one motion,
 * everywhere — a second loader per screen is how a wait stops reading as a
 * wait.
 *
 * The glyph is a font icon, and a CSS rotation does not apply to an inline
 * element — so it is `inline-block` here, not left to whatever layout the
 * call site happens to give it.
 */
export function Spinner({
  size = 16,
  color,
  style,
}: {
  size?: number
  color?: string
  style?: CSSProperties
}) {
  return (
    <Icon
      name="ph ph-circle-notch"
      size={size}
      color={color ?? C.g}
      style={{ display: 'inline-block', animation: 'csp-spin 0.9s linear infinite', ...style }}
    />
  )
}

/**
 * Spinner plus the translated "Loading…" line, for a screen whose data has
 * not arrived yet.
 *
 * The call sites used to render the bare `{t.loading}` text. Same words,
 * same place — now with the spinner in front of them, so a screen that is
 * fetching reads as fetching rather than as an empty screen with a caption.
 */
export function LoadingLine({ size = 15 }: { size?: number }) {
  const t = useT()
  return (
    <span
      role="status"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
    >
      <Spinner size={size} />
      <span>{t.loading}</span>
    </span>
  )
}
