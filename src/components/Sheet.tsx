import { useEffect } from 'react'
import { fill, useT } from '../i18n'
import { BP, useMediaQuery } from './useMediaQuery'
import { Icon } from './Icon'
import { Kicker, Mono } from './primitives'
import { C } from '../theme/tokens'

/**
 * Accessible slide-over side sheet on desktop and bottom sheet on mobile.
 *
 * Replaces inline detail blocks that shoved long tables down the screen. Supports
 * Escape to dismiss, backdrop click, optional Previous / Next item navigation,
 * and body scroll lock while open.
 */
export function Sheet({
  open,
  onClose,
  kicker,
  title,
  subtitle,
  onPrev,
  onNext,
  positionLabel,
  children,
}: {
  open: boolean
  onClose: () => void
  kicker?: string
  title: string
  subtitle?: string
  onPrev?: () => void
  onNext?: () => void
  positionLabel?: string
  children: React.ReactNode
}) {
  const t = useT()
  const wide = useMediaQuery(BP.smallDesktop)

  useEffect(() => {
    if (!open) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        display: 'flex',
        justifyContent: wide ? 'flex-end' : 'stretch',
        alignItems: wide ? 'stretch' : 'flex-end',
      }}
    >
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{
          position: 'absolute',
          inset: 0,
          background: 'rgba(20, 24, 27, 0.42)',
          backdropFilter: 'blur(2px)',
        }}
      />

      {/* Drawer / Sheet surface */}
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          position: 'relative',
          zIndex: 1,
          width: wide ? 'min(540px, 92vw)' : '100%',
          height: wide ? '100dvh' : 'min(88dvh, 720px)',
          background: C.white,
          borderLeft: wide ? `1px solid ${C.line}` : undefined,
          borderTop: !wide ? `1px solid ${C.line}` : undefined,
          borderTopLeftRadius: !wide ? 16 : 0,
          borderTopRightRadius: !wide ? 16 : 0,
          boxShadow: wide
            ? '-12px 0 36px rgba(20, 24, 27, .16)'
            : '0 -12px 36px rgba(20, 24, 27, .18)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            flex: 'none',
            padding: '18px 20px 15px',
            borderBottom: `1px solid ${C.line}`,
            background: '#FDFDFB',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              {kicker && <Kicker size={9.5}>{kicker}</Kicker>}
              <h2
                style={{
                  margin: kicker ? '6px 0 0' : 0,
                  fontSize: 19,
                  fontWeight: 700,
                  letterSpacing: '-.02em',
                  color: C.ink,
                }}
              >
                {title}
              </h2>
              {subtitle && (
                <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 3 }}>
                  {subtitle}
                </Mono>
              )}
            </div>
            <button
              type="button"
              aria-label={fill(t.con_sheet_close, { title })}
              onClick={onClose}
              style={{
                flex: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 36,
                height: 36,
                border: `1px solid ${C.line}`,
                borderRadius: '50%',
                background: C.white,
                color: C.mut,
                cursor: 'pointer',
              }}
            >
              <Icon name="ph ph-x" size={16} />
            </button>
          </div>

          {(onPrev || onNext || positionLabel) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginTop: 12,
                paddingTop: 10,
                borderTop: `1px solid ${C.line7}`,
              }}
            >
              <Mono size={11} color={C.faint}>{positionLabel ?? ''}</Mono>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  aria-label={t.con_sheet_prev_record}
                  disabled={!onPrev}
                  onClick={onPrev}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    minHeight: 34, padding: '0 10px', borderRadius: 8,
                    border: `1px solid ${C.line}`, background: C.white,
                    color: onPrev ? C.ink : C.ghost2, fontSize: 12, fontWeight: 600,
                    cursor: onPrev ? 'pointer' : 'not-allowed',
                  }}
                >
                  <Icon name="ph ph-caret-left" size={13} /> {t.con_pag_prev}
                </button>
                <button
                  type="button"
                  aria-label={t.con_sheet_next_record}
                  disabled={!onNext}
                  onClick={onNext}
                  style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    minHeight: 34, padding: '0 10px', borderRadius: 8,
                    border: `1px solid ${C.line}`, background: C.white,
                    color: onNext ? C.ink : C.ghost2, fontSize: 12, fontWeight: 600,
                    cursor: onNext ? 'pointer' : 'not-allowed',
                  }}
                >
                  {t.con_pag_next} <Icon name="ph ph-caret-right" size={13} />
                </button>
              </div>
            </div>
          )}
        </div>

        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 20px 28px' }}>
          {children}
        </div>
      </section>
    </div>
  )
}
