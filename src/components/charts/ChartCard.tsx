import type { ReactNode } from 'react'
import { NotLive } from '../../api/live'
import { Icon } from '../Icon'
import { Kicker, Mono } from '../primitives'
import { Panel } from '../surface'
import { C } from '../../theme/tokens'
import { useT } from '../../i18n'

export type ChartTone = 'green' | 'ochre' | 'clay' | 'neutral'

export interface ChartKpi {
  value: string
  label?: string
  tone?: ChartTone
}

const KPI_STYLE: Record<ChartTone, { bg: string; bc: string; fg: string }> = {
  green: { bg: C.gTint, bc: C.gBorder, fg: C.gd },
  ochre: { bg: C.ochreBg, bc: C.ochreBorder, fg: C.ochreInk },
  clay: { bg: C.clayBg, bc: C.clayBorder, fg: C.clayInk },
  neutral: { bg: C.surface, bc: C.line2, fg: C.ink },
}

/**
 * Editorial chart frame: a white panel with provenance subtitle, optional
 * headline KPI badge, honest loading/failed/empty states, and an optional
 * footer note.
 */
export function ChartCard({
  title,
  sub,
  kpi,
  note,
  state,
  emptyText,
  children,
}: {
  title: string
  sub?: string
  kpi?: ChartKpi
  note?: string
  state: 'loading' | 'failed' | 'empty' | 'ready'
  emptyText?: string
  children?: ReactNode
}) {
  const t = useT()
  const pill = KPI_STYLE[kpi?.tone ?? 'neutral']

  return (
    <Panel pad={18} style={{ display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <Kicker size={9.5}>{title}</Kicker>
          {sub && (
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 4 }}>{sub}</div>
          )}
        </div>
        {kpi && state === 'ready' && (
          <div
            style={{
              flex: 'none',
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 6,
              padding: '5px 10px',
              borderRadius: 999,
              background: pill.bg,
              border: `1px solid ${pill.bc}`,
            }}
          >
            <Mono size={12.5} weight={700} color={pill.fg}>
              {kpi.value}
            </Mono>
            {kpi.label && (
              <span style={{ fontSize: 11.5, fontWeight: 500, color: pill.fg }}>{kpi.label}</span>
            )}
          </div>
        )}
      </div>

      <div style={{ marginTop: 14, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        {state === 'loading' && (
          <div
            aria-label={`Loading ${title.toLowerCase()}`}
            style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 0' }}
          >
            {[78, 54, 34].map((pct) => (
              <div key={pct} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div style={{ width: 92, height: 10, borderRadius: 99, background: C.line7 }} />
                <div style={{ flex: 1, height: 10, borderRadius: 99, background: C.line7, opacity: 0.7 }}>
                  <div style={{ width: `${pct}%`, height: '100%', borderRadius: 99, background: C.line2 }} />
                </div>
              </div>
            ))}
          </div>
        )}
        {state === 'failed' && <NotLive what={t.sh_notlive_what_chart} />}
        {state === 'empty' && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '16px 14px',
              borderRadius: 10,
              background: C.surface,
              border: `1px dashed ${C.line9}`,
              fontSize: 13,
              lineHeight: 1.5,
              color: C.mut,
            }}
          >
            <Icon name="ph ph-chart-bar" size={18} color={C.faint} />
            <span>{emptyText ?? 'Nothing to show yet.'}</span>
          </div>
        )}
        {state === 'ready' && (
          <figure style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {children}
            {note && (
              <figcaption
                style={{
                  fontSize: 12,
                  lineHeight: 1.5,
                  color: C.faint,
                  paddingTop: 8,
                  borderTop: `1px solid ${C.line7}`,
                }}
              >
                {note}
              </figcaption>
            )}
          </figure>
        )}
      </div>
    </Panel>
  )
}
