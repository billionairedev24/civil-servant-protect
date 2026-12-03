import type { ReactNode } from 'react'
import { NotLive } from '../../api/live'
import { Kicker } from '../primitives'
import { Panel } from '../surface'
import { C } from '../../theme/tokens'

/**
 * The frame every chart sits in: a white panel, an eyebrow title, and one
 * sentence saying what the figures are — so a chart is never a picture with
 * no provenance.
 *
 * `state` is the chart's own read state. A chart with no data yet is not an
 * empty chart: `loading` says so, `failed` says the figures could not be
 * refreshed, and `empty` says the API answered and there is nothing to count.
 * None of those states invents a figure.
 */
export function ChartCard({
  title,
  sub,
  state,
  emptyText,
  children,
}: {
  title: string
  sub?: string
  state: 'loading' | 'failed' | 'empty' | 'ready'
  emptyText?: string
  children?: ReactNode
}) {
  return (
    <Panel pad={16}>
      <Kicker size={9.5}>{title}</Kicker>
      {sub && (
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 5 }}>{sub}</div>
      )}
      <div style={{ marginTop: 12 }}>
        {state === 'loading' && (
          <div style={{ fontSize: 13, color: C.faint, padding: '18px 0' }}>Loading…</div>
        )}
        {state === 'failed' && <NotLive what="This chart" />}
        {state === 'empty' && (
          <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, padding: '18px 0' }}>
            {emptyText ?? 'Nothing to show yet.'}
          </div>
        )}
        {state === 'ready' && children}
      </div>
    </Panel>
  )
}
