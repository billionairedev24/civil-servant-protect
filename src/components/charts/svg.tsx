import { type CSSProperties, useId, useState } from 'react'
import { C, MONO } from '../../theme/tokens'
import { naira, shortNaira } from '../../api/live'
import { fill, useT } from '../../i18n'

/**
 * Dependency-free charts built from crisp HTML/CSS typography and compact SVG
 * geometry so text never distorts across 390px phones and 2000px monitors.
 */

// ── Grouped vertical bars ────────────────────────────────────────────────────

export interface GroupedBar {
  label: string
  detailLabel?: string
  a: number
  b: number
  aTitle: string
  bTitle: string
}

/**
 * Paired column chart (scheduled vs. received) with real-pixel axis ticks,
 * dashed gridlines, and an interactive inspection strip.
 */
export function GroupedBars({
  groups,
  aLabel,
  bLabel,
  aColor,
  bColor,
  summary,
}: {
  groups: GroupedBar[]
  aLabel: string
  bLabel: string
  aColor: string
  bColor: string
  summary: string
}) {
  const [hovered, setHovered] = useState<number | null>(null)
  const max = Math.max(0, ...groups.flatMap((g) => [g.a, g.b]))
  const niceMax = niceCeiling(max)
  const ticks = [1, 0.5, 0].map((ratio) => niceMax * ratio)

  const activeIndex = hovered !== null && groups[hovered] ? hovered : groups.length - 1
  const active = groups[activeIndex]
  const rate = active && active.a > 0 ? Math.round((active.b / active.a) * 1000) / 10 : null
  const rateGood = rate === null || rate >= 95

  return (
    <div role="region" aria-label={summary} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {active && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            padding: '10px 12px',
            borderRadius: 10,
            background: C.surface,
            border: `1px solid ${C.line}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: C.ink }}>
              {active.detailLabel ?? active.label}
            </span>
            <span style={{ fontSize: 12, color: C.mut }}>
              {bLabel}{' '}
              <strong style={{ fontFamily: MONO, color: C.ink }}>{active.bTitle}</strong>
              {' · '}
              {aLabel}{' '}
              <span style={{ fontFamily: MONO, color: C.mut }}>{active.aTitle}</span>
            </span>
          </div>
          {rate !== null && (
            <span
              style={{
                fontFamily: MONO,
                fontSize: 11.5,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 999,
                background: rateGood ? C.gTint : C.ochreBg,
                color: rateGood ? C.gd : C.ochreInk,
                border: `1px solid ${rateGood ? C.gBorder : C.ochreBorder}`,
              }}
            >
              {rate}% collected
            </span>
          )}
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'stretch', gap: 10 }}>
        {/* Y-axis ticks */}
        <div
          aria-hidden="true"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            height: 170,
            paddingBottom: 22,
            boxSizing: 'border-box',
            flex: 'none',
            textAlign: 'right',
            fontFamily: MONO,
            fontSize: 10.5,
            color: C.faint,
          }}
        >
          {ticks.map((t) => (
            <span key={t} style={{ lineHeight: 1 }}>
              {shortNaira(t)}
            </span>
          ))}
        </div>

        {/* Plot area */}
        <div style={{ position: 'relative', flex: 1, minWidth: 0, height: 170, display: 'flex', flexDirection: 'column' }}>
          {/* Horizontal guide lines */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: '0 0 22px 0',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              pointerEvents: 'none',
            }}
          >
            {ticks.map((t, idx) => (
              <div
                key={t}
                style={{
                  borderTop: idx === ticks.length - 1 ? `1px solid ${C.line2}` : `1px dashed ${C.line}`,
                  width: '100%',
                }}
              />
            ))}
          </div>

          {/* Bars row */}
          <div
            style={{
              position: 'relative',
              zIndex: 1,
              flex: 1,
              display: 'flex',
              alignItems: 'flex-end',
              gap: 3,
              paddingBottom: 22,
            }}
          >
            {groups.map((g, i) => {
              const isActive = i === activeIndex
              const pctA = niceMax > 0 ? Math.max(g.a > 0 ? 4 : 0, (g.a / niceMax) * 100) : 0
              const pctB = niceMax > 0 ? Math.max(g.b > 0 ? 4 : 0, (g.b / niceMax) * 100) : 0
              return (
                <div
                  key={`${g.label}-${i}`}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered(null)}
                  onClick={() => setHovered(i)}
                  title={`${g.detailLabel ?? g.label} — ${aLabel}: ${g.aTitle} · ${bLabel}: ${g.bTitle}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'flex-end',
                    alignItems: 'center',
                    borderRadius: 8,
                    background: isActive ? 'rgba(4, 106, 56, 0.05)' : 'transparent',
                    transition: 'background-color 140ms ease',
                    position: 'relative',
                    cursor: 'default',
                  }}
                >
                  <div
                    style={{
                      width: '100%',
                      maxWidth: 32,
                      height: '100%',
                      display: 'flex',
                      alignItems: 'flex-end',
                      justifyContent: 'center',
                      gap: 2,
                      padding: '0 2px',
                      boxSizing: 'border-box',
                    }}
                  >
                    <div
                      style={{
                        flex: 1,
                        maxWidth: 13,
                        height: `${pctA}%`,
                        background: C.gTint3,
                        border: `1px solid ${aColor}`,
                        borderBottom: 0,
                        borderRadius: '4px 4px 1px 1px',
                        transition: 'height 240ms ease',
                      }}
                    />
                    <div
                      style={{
                        flex: 1,
                        maxWidth: 13,
                        height: `${pctB}%`,
                        background: `linear-gradient(180deg, ${bColor} 0%, ${C.gd} 100%)`,
                        borderRadius: '4px 4px 1px 1px',
                        boxShadow: isActive ? '0 2px 6px rgba(4, 106, 56, 0.22)' : undefined,
                        transition: 'height 240ms ease, box-shadow 140ms ease',
                      }}
                    />
                  </div>

                  <span
                    style={{
                      position: 'absolute',
                      bottom: -20,
                      fontFamily: MONO,
                      fontSize: 10.5,
                      fontWeight: isActive ? 700 : 400,
                      color: isActive ? C.ink : C.faint,
                      letterSpacing: '.02em',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {g.label}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Round a maximum up to 1, 2, 5 or 10 × a power of ten — a readable axis. */
function niceCeiling(max: number): number {
  if (max <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(max))
  for (const step of [1, 2, 5, 10]) {
    if (max <= step * power) return step * power
  }
  return 10 * power
}

// ── Donut ────────────────────────────────────────────────────────────────────

export interface DonutSegment {
  label: string
  value: number
  color: string
}

/**
 * Compact crisp SVG ring (fixed 152×152px) paired with interactive progress
 * legend rows showing exact counts and percentage shares.
 */
export function Donut({
  segments,
  total,
  centreLabel,
  summary,
}: {
  segments: DonutSegment[]
  total: number
  centreLabel: string
  summary: string
}) {
  const [hovered, setHovered] = useState<string | null>(null)
  const R = 58
  const CX = 76
  const CY = 76
  const CIRC = 2 * Math.PI * R
  const nonZero = segments.filter((s) => s.value > 0)
  const gap = nonZero.length > 1 ? 3 : 0

  let offset = 0
  const arcs = nonZero.map((s) => {
    const len = total > 0 ? (s.value / total) * CIRC : 0
    const arc = { ...s, len, offset }
    offset += len
    return arc
  })

  const focused = hovered ? segments.find((s) => s.label === hovered) ?? null : null
  const centerValue = focused ? focused.value : total
  const centerCaption = focused
    ? `${focused.label.toLowerCase()} · ${total > 0 ? Math.round((focused.value / total) * 100) : 0}%`
    : centreLabel

  return (
    <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
      <div style={{ position: 'relative', width: 152, height: 152, flex: 'none' }}>
        <svg
          role="img"
          aria-label={summary}
          viewBox="0 0 152 152"
          style={{ display: 'block', width: 152, height: 152 }}
        >
          <title>{summary}</title>
          <circle cx={CX} cy={CY} r={R} fill="none" stroke={C.line7} strokeWidth={18} />
          <g transform={`rotate(-90 ${CX} ${CY})`}>
            {arcs.map((a) => {
              const isFocus = hovered === a.label
              const dim = hovered !== null && !isFocus
              const dash = Math.max(a.len - gap, 0)
              return (
                <circle
                  key={a.label}
                  cx={CX}
                  cy={CY}
                  r={R}
                  fill="none"
                  stroke={a.color}
                  strokeWidth={isFocus ? 21 : 18}
                  strokeDasharray={`${dash} ${CIRC - dash}`}
                  strokeDashoffset={-a.offset}
                  opacity={dim ? 0.38 : 1}
                  style={{ transition: 'stroke-width 150ms ease, opacity 150ms ease', cursor: 'default' }}
                  onMouseEnter={() => setHovered(a.label)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <title>{`${a.label}: ${a.value}`}</title>
                </circle>
              )
            })}
          </g>
        </svg>
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: 22,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            pointerEvents: 'none',
          }}
        >
          <span
            style={{
              fontSize: 25,
              fontWeight: 700,
              letterSpacing: '-.03em',
              color: C.ink,
              lineHeight: 1.05,
            }}
          >
            {centerValue.toLocaleString('en-NG')}
          </span>
          <span
            style={{
              fontFamily: MONO,
              fontSize: 10.5,
              color: C.faint,
              marginTop: 4,
              maxWidth: 96,
              lineHeight: 1.25,
            }}
          >
            {centerCaption}
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 168, flex: 1 }}>
        {segments.map((s) => {
          const pct = total > 0 ? Math.round((s.value / total) * 100) : 0
          const isFocus = hovered === s.label
          const zero = s.value === 0
          return (
            <div
              key={s.label}
              onMouseEnter={() => setHovered(s.label)}
              onMouseLeave={() => setHovered(null)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                padding: '4px 8px',
                margin: '0 -8px',
                borderRadius: 8,
                background: isFocus ? C.surface : 'transparent',
                transition: 'background-color 140ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <span
                  aria-hidden="true"
                  style={{ flex: 'none', width: 9, height: 9, borderRadius: '50%', background: s.color }}
                />
                <span style={{ flex: 1, fontWeight: isFocus ? 600 : 500, color: zero ? C.mut : C.ink }}>
                  {s.label}
                </span>
                <span style={{ fontFamily: MONO, fontSize: 11.5, color: C.faint }}>{pct}%</span>
                <span
                  style={{
                    fontFamily: MONO,
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: zero ? C.faint : C.ink,
                    minWidth: 22,
                    textAlign: 'right',
                  }}
                >
                  {s.value.toLocaleString('en-NG')}
                </span>
              </div>
              <div
                aria-hidden="true"
                style={{ height: 4, borderRadius: 999, background: C.line7, overflow: 'hidden' }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    minWidth: s.value > 0 ? 4 : 0,
                    height: '100%',
                    borderRadius: 999,
                    background: s.color,
                    transition: 'width 240ms ease',
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Horizontal proportional bars ─────────────────────────────────────────────

export interface HBarRow {
  label: string
  value: number
  color: string
}

/**
 * Segmented macro composition bar paired with clean proportional horizontal
 * meters—real HTML typography so text never scales or clips.
 */
export function HBars({ rows, summary }: { rows: HBarRow[]; summary: string }) {
  const [hovered, setHovered] = useState<string | null>(null)
  const total = rows.reduce((sum, r) => sum + r.value, 0)
  const max = Math.max(1, ...rows.map((r) => r.value))
  const nonZero = rows.filter((r) => r.value > 0)

  return (
    <div role="region" aria-label={summary} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Macro composition strip */}
      {total > 0 && (
        <div
          aria-hidden="true"
          style={{
            display: 'flex',
            gap: 2,
            height: 9,
            borderRadius: 999,
            overflow: 'hidden',
            background: C.line7,
            padding: 1,
          }}
        >
          {nonZero.map((r) => {
            const share = (r.value / total) * 100
            const dim = hovered !== null && hovered !== r.label
            return (
              <div
                key={r.label}
                title={`${r.label}: ${r.value}`}
                onMouseEnter={() => setHovered(r.label)}
                onMouseLeave={() => setHovered(null)}
                style={{
                  width: `${share}%`,
                  minWidth: 6,
                  height: '100%',
                  borderRadius: 999,
                  background: r.color,
                  opacity: dim ? 0.35 : 1,
                  transition: 'opacity 140ms ease, width 240ms ease',
                }}
              />
            )
          })}
        </div>
      )}

      {/* Individual proportional meters */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {rows.map((r) => {
          const share = total > 0 ? Math.round((r.value / total) * 100) : 0
          const rel = (r.value / max) * 100
          const isFocus = hovered === r.label
          const zero = r.value === 0
          return (
            <div
              key={r.label}
              onMouseEnter={() => setHovered(r.label)}
              onMouseLeave={() => setHovered(null)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                padding: '5px 8px',
                margin: '0 -8px',
                borderRadius: 8,
                background: isFocus ? C.surface : 'transparent',
                transition: 'background-color 140ms ease',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span
                    aria-hidden="true"
                    style={{
                      flex: 'none',
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: zero ? C.line9 : r.color,
                    }}
                  />
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: isFocus ? 600 : 500,
                      color: zero ? C.mut : C.ink,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {r.label}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flex: 'none' }}>
                  <span style={{ fontFamily: MONO, fontSize: 11.5, color: C.faint }}>{share}%</span>
                  <span
                    style={{
                      fontFamily: MONO,
                      fontSize: 13,
                      fontWeight: 700,
                      color: zero ? C.faint : C.ink,
                      minWidth: 26,
                      textAlign: 'right',
                    }}
                  >
                    {r.value.toLocaleString('en-NG')}
                  </span>
                </div>
              </div>
              <div
                aria-hidden="true"
                style={{
                  height: 7,
                  borderRadius: 999,
                  background: C.line7,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${rel}%`,
                    minWidth: r.value > 0 ? 6 : 0,
                    height: '100%',
                    borderRadius: 999,
                    background: r.color,
                    transition: 'width 260ms ease',
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** A two-swatch legend for a grouped bar chart, in crisp mono/body type. */
export function SwatchLegend({ items }: { items: { label: string; color: string; hint?: string }[] }) {
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
      {items.map((it) => (
        <span key={it.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: C.mut }}>
          <span
            aria-hidden="true"
            style={{ width: 10, height: 10, borderRadius: 3, background: it.color }}
          />
          <span style={{ fontWeight: 500, color: C.ink }}>{it.label}</span>
          {it.hint && <span style={{ color: C.faint }}>({it.hint})</span>}
        </span>
      ))}
    </div>
  )
}

// ── Combo Area + Line trajectory & Scheduled reference bars ─────────────────

export interface TrendPoint {
  label: string
  detailLabel: string
  scheduled: number
  received: number
  variance: number
  state: string
}

/**
 * Combo chart: Scheduled obligations as subtle vertical reference bars, and
 * actual Credited collections as a smooth gradient SVG area + crisp line with
 * interactive monthly inspection strip. Visually distinct from donuts/bars.
 */
export function TrendAreaChart({
  points,
  summary,
}: {
  points: TrendPoint[]
  summary: string
}) {
  const t = useT()
  const [hovered, setHovered] = useState<number | null>(null)
  const gradId = useId()
  const maxVal = Math.max(1, ...points.flatMap((p) => [p.scheduled, p.received]))
  const niceMax = niceCeiling(maxVal)
  const ticks = [1, 0.5, 0].map((ratio) => niceMax * ratio)

  const activeIdx = hovered !== null && points[hovered] ? hovered : points.length - 1
  const active = points[activeIdx]
  const rate =
    active && active.scheduled > 0
      ? Math.round((active.received / active.scheduled) * 1000) / 10
      : null
  const rateGood = rate === null || rate >= 95

  const W = 720
  const H = 160
  const n = points.length
  const slotW = W / Math.max(1, n)
  const xs = points.map((_, i) => slotW * (i + 0.5))
  const ys = points.map((p) => H - (niceMax > 0 ? (p.received / niceMax) * (H - 12) : 0))

  const linePath = xs
    .map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`)
    .join(' ')
  const areaPath =
    n > 0
      ? `${linePath} L ${xs[n - 1].toFixed(1)} ${H} L ${xs[0].toFixed(1)} ${H} Z`
      : ''

  const showEvery = n > 12 ? 2 : 1

  return (
    <div role="region" aria-label={summary} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {active && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            padding: '10px 12px',
            borderRadius: 10,
            background: C.surface,
            border: `1px solid ${C.line}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: C.ink }}>
              {active.detailLabel}
            </span>
            <span style={{ fontSize: 12, color: C.mut }}>
              {t.con_ch_credited_word} <strong style={{ fontFamily: MONO, color: C.ink }}>{naira(active.received)}</strong>
              {' · '}
              {t.con_ch_scheduled_word} <span style={{ fontFamily: MONO, color: C.mut }}>{naira(active.scheduled)}</span>
              {active.variance !== 0 && (
                <>
                  {' · '}
                  <span
                    style={{
                      fontFamily: MONO,
                      color: active.variance < 0 ? C.clayInk : C.gd,
                      fontWeight: 600,
                    }}
                  >
                    {active.variance < 0 ? fill(t.con_ch_variance, { amount: naira(active.variance) }) : `+${naira(active.variance)}`}
                  </span>
                </>
              )}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span
              style={{
                fontFamily: MONO,
                fontSize: 11,
                fontWeight: 600,
                padding: '3px 8px',
                borderRadius: 999,
                background: C.white,
                color: C.mut,
                border: `1px solid ${C.line2}`,
              }}
            >
              {active.state.replace(/_/g, ' ')}
            </span>
            {rate !== null && (
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: '3px 8px',
                  borderRadius: 999,
                  background: rateGood ? C.gTint : C.ochreBg,
                  color: rateGood ? C.gd : C.ochreInk,
                  border: `1px solid ${rateGood ? C.gBorder : C.ochreBorder}`,
                }}
              >
                {fill(t.con_ch_rate_collected, { rate: String(rate) })}
              </span>
            )}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'stretch', gap: 10 }}>
        <div
          aria-hidden="true"
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            height: 176,
            paddingBottom: 22,
            boxSizing: 'border-box',
            flex: 'none',
            textAlign: 'right',
            fontFamily: MONO,
            fontSize: 10.5,
            color: C.faint,
          }}
        >
          {ticks.map((t) => (
            <span key={t} style={{ lineHeight: 1 }}>
              {shortNaira(t)}
            </span>
          ))}
        </div>

        <div style={{ position: 'relative', flex: 1, minWidth: 0, height: 176, display: 'flex', flexDirection: 'column' }}>
          <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
            <svg
              role="img"
              aria-label={summary}
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              style={{ display: 'block', width: '100%', height: '100%' }}
            >
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={C.g} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={C.g} stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {[0, 0.5, 1].map((r) => (
                <line
                  key={r}
                  x1={0}
                  x2={W}
                  y1={r === 1 ? H - 0.5 : 12 + (H - 12) * r}
                  y2={r === 1 ? H - 0.5 : 12 + (H - 12) * r}
                  stroke={r === 1 ? C.line2 : C.line}
                  strokeDasharray={r === 1 ? undefined : '4 4'}
                  strokeWidth={1}
                />
              ))}

              {/* Scheduled target bars */}
              {points.map((p, i) => {
                const bh = niceMax > 0 ? (p.scheduled / niceMax) * (H - 12) : 0
                const barW = Math.min(24, slotW * 0.42)
                const isAct = i === activeIdx
                return (
                  <rect
                    key={`${p.label}-${i}`}
                    x={xs[i] - barW / 2}
                    y={H - bh}
                    width={barW}
                    height={bh}
                    rx={3}
                    fill={isAct ? C.gTint2 : C.gTint3}
                    stroke={isAct ? C.gSoft : C.line2}
                    strokeWidth={1}
                  />
                )
              })}

              {/* Credited collections smooth area + line */}
              {n > 1 && <path d={areaPath} fill={`url(#${gradId})`} />}
              {n > 1 && (
                <path
                  d={linePath}
                  fill="none"
                  stroke={C.gd}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}

              {/* Data points */}
              {points.map((p, i) => {
                const isAct = i === activeIdx
                return (
                  <circle
                    key={`pt-${p.label}-${i}`}
                    cx={xs[i]}
                    cy={ys[i]}
                    r={isAct ? 5 : 3.5}
                    fill={isAct ? C.g : C.white}
                    stroke={C.gd}
                    strokeWidth={2}
                  />
                )
              })}
            </svg>

            {/* Interactive hover / tap columns layered cleanly */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
              }}
            >
              {points.map((p, i) => (
                <button
                  key={`hit-${p.label}-${i}`}
                  type="button"
                  aria-label={fill(t.con_ch_point_aria, { label: p.detailLabel, received: naira(p.received), scheduled: naira(p.scheduled) })}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(i)}
                  onClick={() => setHovered(i)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: '100%',
                    border: 0,
                    background: 'transparent',
                    padding: 0,
                    cursor: 'pointer',
                  }}
                />
              ))}
            </div>
          </div>

          <div
            style={{
              height: 22,
              display: 'flex',
              alignItems: 'flex-end',
            }}
          >
            {points.map((p, i) => {
              const show = i === activeIdx || i === points.length - 1 || i % showEvery === 0
              return (
                <span
                  key={`lbl-${p.label}-${i}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    textAlign: 'center',
                    fontFamily: MONO,
                    fontSize: 10.5,
                    fontWeight: i === activeIdx ? 700 : 400,
                    color: i === activeIdx ? C.ink : C.faint,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                  }}
                >
                  {show ? p.label : ''}
                </span>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Stacked Open-vs-Resolved breakdown bars ──────────────────────────────────

export interface StackedSplitRow {
  label: string
  resolved: number
  open: number
  color?: string
}

/**
 * Stacked horizontal breakdown distinguishing cleared vs unresolved items per category.
 */
export function StackedSplitBars({
  rows,
  summary,
}: {
  rows: StackedSplitRow[]
  summary: string
}) {
  const t = useT()
  const maxTotal = Math.max(1, ...rows.map((r) => r.resolved + r.open))

  return (
    <div role="region" aria-label={summary} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      {rows.map((r) => {
        const total = r.resolved + r.open
        const resolvedPct = (r.resolved / maxTotal) * 100
        const openPct = (r.open / maxTotal) * 100
        return (
          <div key={r.label} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: C.ink }}>{r.label}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontFamily: MONO, fontSize: 11.5 }}>
                <span style={{ color: C.gd }}>{fill(t.con_ch_n_resolved, { n: String(r.resolved) })}</span>
                <span style={{ color: C.faint }}>·</span>
                <span style={{ color: r.open > 0 ? C.clayInk : C.mut, fontWeight: r.open > 0 ? 700 : 500 }}>
                  {fill(t.con_ch_n_open, { n: String(r.open) })}
                </span>
              </div>
            </div>
            <div
              aria-hidden="true"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                height: 11,
                borderRadius: 999,
                background: C.line7,
                overflow: 'hidden',
              }}
            >
              {r.resolved > 0 && (
                <div
                  style={{
                    width: `${resolvedPct}%`,
                    minWidth: 6,
                    height: '100%',
                    background: C.gSoft,
                    borderRadius: r.open > 0 ? '999px 2px 2px 999px' : 999,
                  }}
                />
              )}
              {r.open > 0 && (
                <div
                  style={{
                    width: `${openPct}%`,
                    minWidth: 6,
                    height: '100%',
                    background: r.color ?? C.clay,
                    borderRadius: r.resolved > 0 ? '2px 999px 999px 2px' : 999,
                  }}
                />
              )}
            </div>
            {total === 0 && (
              <div style={{ fontSize: 11.5, color: C.faint }}>{t.con_ch_no_items}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Benefit Pipeline Funnel ──────────────────────────────────────────────────

export interface FunnelStage {
  label: string
  count: number
  color: string
}

/**
 * Sequential workflow funnel showing stage conversion (`Reported -> Verifying ->
 * Approved -> Paid`) plus an explicit Declined chip underneath.
 */
export function PipelineFunnel({
  stages,
  declined,
  total,
  summary,
}: {
  stages: FunnelStage[]
  declined: number
  total: number
  summary: string
}) {
  const t = useT()
  const maxStage = Math.max(1, total, ...stages.map((s) => s.count))

  return (
    <div role="region" aria-label={summary} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {stages.map((st, idx) => {
        const share = total > 0 ? Math.round((st.count / total) * 100) : 0
        const barPct = st.count === 0 ? 18 : Math.max(28, (st.count / maxStage) * 100)
        return (
          <div
            key={st.label}
            style={{ display: 'flex', alignItems: 'center', gap: 10 }}
          >
            <div style={{ width: 84, flex: 'none' }}>
              <div style={{ fontSize: 12.5, fontWeight: 600, color: C.ink }}>
                {idx + 1}. {st.label}
              </div>
              <div style={{ fontFamily: MONO, fontSize: 10.5, color: C.faint }}>{share}%</div>
            </div>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'center' }}>
              <div
                style={{
                  width: `${barPct}%`,
                  minHeight: 30,
                  borderRadius: 8,
                  background: st.count > 0 ? st.color : C.surface,
                  border: `1px solid ${st.count > 0 ? st.color : C.line2}`,
                  color: st.count > 0 ? C.white : C.mut,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontFamily: MONO,
                  fontSize: 12.5,
                  fontWeight: 700,
                  transition: 'width 260ms ease',
                }}
              >
                {st.count}
              </div>
            </div>
          </div>
        )
      })}

      <div
        style={{
          marginTop: 4,
          paddingTop: 8,
          borderTop: `1px dashed ${C.line}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          fontSize: 12,
        }}
      >
        <span style={{ color: C.mut }}>{t.con_ch_declined_after}</span>
        <span
          style={{
            fontFamily: MONO,
            fontWeight: 700,
            fontSize: 12,
            padding: '2px 8px',
            borderRadius: 999,
            background: declined > 0 ? C.clayBg : C.surface,
            color: declined > 0 ? C.clayInk : C.mut,
            border: `1px solid ${declined > 0 ? C.clayBorder : C.line2}`,
          }}
        >
          {declined}
        </span>
      </div>
    </div>
  )
}

// ── Multi-MDA Leaderboard Comparison ─────────────────────────────────────────

export interface MdaBarItem {
  id: string
  name: string
  tag: string
  membersCount: number
  enrolledCount: number
  openExceptions: number
  scheduledMinor: number
  latestBatchStatus: string | null
  active?: boolean
}

export function MdaLeaderboardBars({
  items,
  onSelect,
  summary,
}: {
  items: MdaBarItem[]
  onSelect?: (id: string) => void
  summary: string
}) {
  const t = useT()
  const maxMoney = Math.max(1, ...items.map((i) => i.scheduledMinor), ...items.map((i) => i.membersCount * 2500))

  return (
    <div role="region" aria-label={summary} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {items.map((m) => {
        const refVal = m.scheduledMinor > 0 ? m.scheduledMinor : m.membersCount * 2500
        const pct = Math.max(8, Math.round((refVal / maxMoney) * 100))
        const body = (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                <span style={{ fontSize: 13.5, fontWeight: 700, color: C.ink }}>{m.name}</span>
                <span
                  style={{
                    fontFamily: MONO,
                    fontSize: 10.5,
                    color: C.mut,
                    background: C.surface,
                    border: `1px solid ${C.line}`,
                    borderRadius: 999,
                    padding: '1px 7px',
                  }}
                >
                  {m.tag}
                </span>
                {m.latestBatchStatus && (
                  <span style={{ fontFamily: MONO, fontSize: 10.5, color: C.gd }}>
                    {fill(t.con_ch_batch_status, { status: m.latestBatchStatus })}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontFamily: MONO, fontSize: 12 }}>
                <span style={{ color: C.mut }}>{fill(t.con_ch_n_enrolled, { enrolled: String(m.enrolledCount), members: String(m.membersCount) })}</span>
                <span
                  style={{
                    color: m.openExceptions > 0 ? C.clayInk : C.gd,
                    fontWeight: 700,
                  }}
                >
                  {fill(t.con_ch_n_open, { n: String(m.openExceptions) })}
                </span>
                <span style={{ fontWeight: 700, color: C.ink, minWidth: 74, textAlign: 'right' }}>
                  {naira(m.scheduledMinor)}
                </span>
              </div>
            </div>
            <div
              aria-hidden="true"
              style={{
                height: 7,
                borderRadius: 999,
                background: C.line7,
                overflow: 'hidden',
                marginTop: 7,
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: m.active ? C.gd : C.g,
                  transition: 'width 240ms ease',
                }}
              />
            </div>
          </>
        )

        const sharedStyle: CSSProperties = {
          width: '100%',
          textAlign: 'left',
          padding: '10px 12px',
          borderRadius: 10,
          border: `1.5px solid ${m.active ? C.g : C.line}`,
          background: m.active ? C.gTint : C.white,
          cursor: onSelect ? 'pointer' : 'default',
          display: 'block',
        }

        return onSelect ? (
          <button
            key={m.id}
            type="button"
            aria-label={fill(t.con_ch_select_mda, { name: m.name, tag: m.tag })}
            onClick={() => onSelect(m.id)}
            style={sharedStyle}
          >
            {body}
          </button>
        ) : (
          <div key={m.id} style={sharedStyle}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
