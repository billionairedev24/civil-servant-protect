import { C } from '../../theme/tokens'
import { shortNaira } from '../../api/live'

/**
 * Dependency-free SVG charts.
 *
 * No chart library is in package.json and none is added: four small charts do
 * not justify a dependency, and SVG keeps every value as text in the DOM —
 * readable, selectable, and honest about where it came from. Every chart
 * carries an accessible summary (`role="img"` + `aria-label`) so the figure
 * is not colour alone, and every bar carries a `<title>` with its full
 * figures for hover.
 */

// ── Grouped vertical bars ────────────────────────────────────────────────────

export interface GroupedBar {
  label: string
  a: number
  b: number
  aTitle: string
  bTitle: string
}

/**
 * Two series side by side per group — scheduled vs received, in this
 * console's case. The y axis is labelled in short naira; the axis maximum is
 * rounded up to a round figure so the gridlines land on readable values.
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
  const W = 560
  const H = 250
  const LEFT = 52
  const RIGHT = 8
  const TOP = 12
  const BOTTOM = 26
  const plotW = W - LEFT - RIGHT
  const plotH = H - TOP - BOTTOM
  const max = Math.max(0, ...groups.flatMap((g) => [g.a, g.b]))
  const niceMax = niceCeiling(max)
  const y = (v: number) => TOP + plotH - (v / niceMax) * plotH
  const slot = plotW / Math.max(groups.length, 1)
  const groupW = Math.min(48, slot * 0.72)
  const barW = Math.max(4, (groupW - 4) / 2)
  const ticks = [0, 1, 2, 3].map((i) => (niceMax * i) / 3)

  return (
    <svg
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${W} ${H}`}
      style={{ display: 'block', width: '100%', height: 'auto' }}
    >
      <title>{summary}</title>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={LEFT} x2={W - RIGHT} y1={y(t)} y2={y(t)} stroke={C.line} strokeWidth={1} />
          <text x={LEFT - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill={C.faint}>
            {shortNaira(t)}
          </text>
        </g>
      ))}
      {groups.map((g, i) => {
        const cx = LEFT + slot * i + slot / 2
        return (
          <g key={g.label}>
            <rect
              x={cx - groupW / 2}
              y={y(g.a)}
              width={barW}
              height={Math.max(0, TOP + plotH - y(g.a))}
              fill={aColor}
              rx={2}
            >
              <title>{`${g.label} — ${aLabel}: ${g.aTitle}`}</title>
            </rect>
            <rect
              x={cx - groupW / 2 + barW + 4}
              y={y(g.b)}
              width={barW}
              height={Math.max(0, TOP + plotH - y(g.b))}
              fill={bColor}
              rx={2}
            >
              <title>{`${g.label} — ${bLabel}: ${g.bTitle}`}</title>
            </rect>
            <text x={cx} y={H - 8} textAnchor="middle" fontSize={11} fill={C.faint}>
              {g.label}
            </text>
          </g>
        )
      })}
    </svg>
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
 * A donut of counts, with the total in the middle and a legend underneath.
 * Segments with a zero count are omitted from the ring but stay in the
 * legend, so a stage with nothing in it reads as "none yet", not as absent.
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
  const R = 72
  const CX = 100
  const CY = 100
  const CIRC = 2 * Math.PI * R
  let offset = 0
  const arcs = segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const len = total > 0 ? (s.value / total) * CIRC : 0
      const arc = { ...s, len, offset }
      offset += len
      return arc
    })

  return (
    <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
      <svg
        role="img"
        aria-label={summary}
        viewBox="0 0 200 200"
        style={{ display: 'block', width: 168, height: 168, flex: 'none' }}
      >
        <title>{summary}</title>
        <circle cx={CX} cy={CY} r={R} fill="none" stroke={C.line7} strokeWidth={26} />
        <g transform={`rotate(-90 ${CX} ${CY})`}>
          {arcs.map((a) => (
            <circle
              key={a.label}
              cx={CX}
              cy={CY}
              r={R}
              fill="none"
              stroke={a.color}
              strokeWidth={26}
              strokeDasharray={`${Math.max(a.len - 1.5, 0)} ${CIRC - Math.max(a.len - 1.5, 0)}`}
              strokeDashoffset={-a.offset}
            >
              <title>{`${a.label}: ${a.value}`}</title>
            </circle>
          ))}
        </g>
        <text x={CX} y={CY - 2} textAnchor="middle" fontSize={26} fontWeight={700} fill={C.ink}>
          {total.toLocaleString('en-NG')}
        </text>
        <text x={CX} y={CY + 18} textAnchor="middle" fontSize={11} fill={C.faint}>
          {centreLabel}
        </text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7, minWidth: 150, flex: 1 }}>
        {segments.map((s) => (
          <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <span
              aria-hidden="true"
              style={{ flex: 'none', width: 10, height: 10, borderRadius: 3, background: s.color }}
            />
            <span style={{ flex: 1 }}>{s.label}</span>
            <span style={{ fontWeight: 700 }}>{s.value.toLocaleString('en-NG')}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Horizontal bars ──────────────────────────────────────────────────────────

export interface HBarRow {
  label: string
  value: number
  color: string
}

/**
 * One bar per row, labelled on the left and counted on the right. The bar
 * length is relative to the largest row — a count, not a share, so the scale
 * is the biggest kind on screen.
 */
export function HBars({ rows, summary }: { rows: HBarRow[]; summary: string }) {
  const W = 560
  const LABEL_W = 168
  const COUNT_W = 44
  const ROW_H = 30
  const H = rows.length * ROW_H + 8
  const max = Math.max(1, ...rows.map((r) => r.value))
  const barMaxW = W - LABEL_W - COUNT_W - 12

  return (
    <svg
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${W} ${H}`}
      style={{ display: 'block', width: '100%', height: 'auto' }}
    >
      <title>{summary}</title>
      {rows.map((r, i) => {
        const y = 8 + i * ROW_H
        const w = Math.max(r.value > 0 ? 3 : 0, (r.value / max) * barMaxW)
        return (
          <g key={r.label}>
            <text x={LABEL_W - 10} y={y + 15} textAnchor="end" fontSize={12.5} fill={C.ink}>
              {r.label}
            </text>
            <rect x={LABEL_W} y={y + 4} width={w} height={16} fill={r.color} rx={3}>
              <title>{`${r.label}: ${r.value}`}</title>
            </rect>
            <text x={LABEL_W + w + 8} y={y + 17} fontSize={12.5} fontWeight={700} fill={C.ink}>
              {r.value.toLocaleString('en-NG')}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

/** A two-swatch legend for a grouped bar chart, in the console's small type. */
export function SwatchLegend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10 }}>
      {items.map((it) => (
        <span key={it.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: C.mut }}>
          <span
            aria-hidden="true"
            style={{ width: 10, height: 10, borderRadius: 3, background: it.color }}
          />
          {it.label}
        </span>
      ))}
    </div>
  )
}
