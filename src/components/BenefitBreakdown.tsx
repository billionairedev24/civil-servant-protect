import { naira } from '../api/live'
import type { BenefitAmounts } from '../api/types'
import { useT, type Strings } from '../i18n'
import { C, MONO } from '../theme/tokens'

/**
 * What a death benefit is made of (proposal §9.1/§9.2/§25 — one claim can
 * trigger multiple benefits).
 *
 * Natural death: the life benefit, plus funeral assistance and children's
 * education support, which are additional to it. Accidental death: the life
 * benefit, plus the additional accidental-death benefit, plus the same two.
 * The case's own payable stays the kind's payable (life, or life +
 * accidental death); the funeral and education lines are shown as additional
 * components that may be payable following an eligible death — the funeral
 * advance is the already-paid rapid payment where one was paid, never a
 * deduction. All figures come from the served configuration, never from this
 * build. Renders nothing when the kind is not a death kind, or when the
 * amounts or the member's tier have not loaded.
 */
export function BenefitBreakdown({
  kind,
  amounts,
  contributionMinor,
  funeralAdvanceMinor = 0,
}: {
  kind: string
  amounts: BenefitAmounts | undefined
  contributionMinor: number | null | undefined
  funeralAdvanceMinor?: number | null
}) {
  const t = useT()
  if (kind !== 'death' && kind !== 'accidental_death') return null
  if (!amounts || contributionMinor == null) return null
  const tierKey = String(Math.round(contributionMinor / 100))
  const life = amounts.death?.[tierKey]
  if (life == null) return null
  const accidental = kind === 'accidental_death' ? amounts.accidental_death?.[tierKey] : null
  if (kind === 'accidental_death' && accidental == null) return null
  const funeral = amounts.funeral_advance
  const education = amounts.education_support
  if (funeral == null || education == null) return null
  const total = life + (accidental ?? 0) + funeral + education
  const paid = (funeralAdvanceMinor ?? 0) > 0

  const rows: { label: string; amount: number; note?: string }[] = [
    { label: t.ben2_break_life, amount: life },
    ...(accidental != null ? [{ label: t.ben2_break_accidental, amount: accidental }] : []),
    { label: t.ben2_break_funeral, amount: funeral, note: paid ? t.ben2_break_paid : undefined },
    { label: t.ben2_break_education, amount: education },
  ]

  return (
    <div
      style={{
        marginTop: 12, padding: '12px 14px',
        border: `1px solid ${C.line}`, borderRadius: 10, background: C.white,
      }}
    >
      <div style={{ fontSize: 11, letterSpacing: '.08em', fontWeight: 700, color: C.mut }}>
        {t.ben2_break_title}
      </div>
      {rows.map((row) => (
        <div
          key={row.label}
          style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, marginTop: 8 }}
        >
          <span style={{ color: C.mut }}>
            {row.label}
            {row.note ? ` · ${row.note}` : ''}
          </span>
          <span style={{ fontFamily: MONO, fontSize: 12.5, fontWeight: 600 }}>{naira(row.amount * 100)}</span>
        </div>
      ))}
      <div
        style={{
          display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13,
          marginTop: 8, paddingTop: 8, borderTop: `1px solid ${C.line7}`,
        }}
      >
        <span style={{ fontWeight: 600 }}>{t.ben2_break_total}</span>
        <span style={{ fontFamily: MONO, fontSize: 12.5, fontWeight: 700 }}>{naira(total * 100)}</span>
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 8 }}>
        {t.ben2_break_note}
      </div>
    </div>
  )
}

/** The same breakdown, as plain rows for a summary table: [label, value] pairs. */
export function breakdownRows(
  kind: string,
  amounts: BenefitAmounts | undefined,
  contributionMinor: number | null | undefined,
  funeralAdvanceMinor: number | null | undefined,
  t: Strings,
): [string, string][] {
  if (kind !== 'death' && kind !== 'accidental_death') return []
  if (!amounts || contributionMinor == null) return []
  const tierKey = String(Math.round(contributionMinor / 100))
  const life = amounts.death?.[tierKey]
  if (life == null) return []
  const accidental = kind === 'accidental_death' ? amounts.accidental_death?.[tierKey] : null
  if (kind === 'accidental_death' && accidental == null) return []
  if (amounts.funeral_advance == null || amounts.education_support == null) return []
  const rows: [string, string][] = [[t.ben2_break_life, naira(life * 100)]]
  if (accidental != null) rows.push([t.ben2_break_accidental, naira(accidental * 100)])
  const paid = (funeralAdvanceMinor ?? 0) > 0
  rows.push([
    t.ben2_break_funeral,
    `${naira(amounts.funeral_advance * 100)}${paid ? ` · ${t.ben2_break_paid}` : ''}`,
  ])
  rows.push([t.ben2_break_education, naira(amounts.education_support * 100)])
  rows.push([
    t.ben2_break_total,
    naira((life + (accidental ?? 0) + amounts.funeral_advance + amounts.education_support) * 100),
  ])
  return rows
}
