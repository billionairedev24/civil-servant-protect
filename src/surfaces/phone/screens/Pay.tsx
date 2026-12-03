import { Icon } from '../../../components/Icon'
import { Kicker, Mono, ScreenTitle, Sub } from '../../../components/primitives'
import { EN_ONLY } from '../../../i18n'
import { WHY_CHANGED } from '../../../data/member'
import { LEDGER_FIXTURE } from '../../../api/fixtures'
import { useContributions } from '../../../api/queries'
import { NotLive, naira, periodLabel, useLive } from '../../../api/live'
import type { LedgerRow } from '../../../api/types'
import { C, MONO } from '../../../theme/tokens'
import { Screen, BackButton } from '../Screen'
import { usePhone } from '../state'

/**
 * How you pay. Payroll deduction has no retry semantics the app controls, so
 * this states the actual grace timeline: file due → 7-day wait → 60-day grace.
 */
export function PayScreen() {
  const { t, sponsor } = usePhone()

  const GRACE_BARS = [
    { flex: 2, bg: C.g, fg: C.gd },
    { flex: 2, bg: C.gSoft, fg: C.mut },
    { flex: 3, bg: C.clayBorder2, fg: C.clay },
  ]
  const graceLabels = t.pay_grace
  const grace = GRACE_BARS.map((bar, i) => ({ ...bar, label: graceLabels[i] }))

  return (
    <Screen scroll>
      <ScreenTitle style={{ paddingTop: 12 }}>{t.pay_title}</ScreenTitle>
      <Sub>{t.pay_sub}</Sub>

      <Kicker style={{ marginTop: 20 }}>{t.pay_primary}</Kicker>
      <div style={{ marginTop: 9, padding: 17, borderRadius: 14, background: C.g, color: '#F2F7F4' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{t.pay_p_head}</div>
          <Mono
            size={9}
            style={{
              letterSpacing: '.1em', border: '1px solid rgba(242,247,244,.45)',
              borderRadius: 5, padding: '3px 7px', whiteSpace: 'nowrap',
            }}
          >
            {sponsor.tag}
          </Mono>
        </div>
        <div style={{ fontSize: 13.5, lineHeight: 1.5, marginTop: 5, opacity: 0.9 }}>
          {t.pay_p_body}
        </div>
        <Mono
          size={11.5}
          style={{
            display: 'block', marginTop: 11, paddingTop: 11,
            borderTop: '1px solid rgba(242,247,244,.22)', opacity: 0.92,
          }}
        >
          {sponsor.rail}
        </Mono>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 11 }}>
          <span style={{ fontSize: 12.5, opacity: 0.85 }}>{t.pay_next}</span>
          <span style={{ fontSize: 17, fontWeight: 700 }}>₦2,500 · 28.09</span>
        </div>
      </div>

      <div className="card" style={{ marginTop: 22, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <Icon name="ph ph-warning-diamond" size={19} color={C.clay} />
          <span style={{ fontSize: 15.5, fontWeight: 700 }}>{t.pay_if_title}</span>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
          {t.pay_if_body}
        </div>
        <div style={{ display: 'flex', gap: 5, marginTop: 14 }}>
          {grace.map((g) => (
            <div key={g.label} style={{ flex: g.flex, display: 'flex', flexDirection: 'column', gap: 5 }}>
              <div style={{ height: 5, borderRadius: 3, background: g.bg }} />
              <Mono size={9} color={g.fg} style={{ lineHeight: 1.3 }}>{g.label}</Mono>
            </div>
          ))}
        </div>
      </div>

      <div className="card" style={{ marginTop: 12, padding: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <Icon name="ph ph-suitcase-simple" size={19} color={C.g} />
          <span style={{ fontSize: 15.5, fontWeight: 700 }}>{t.pay_move_title}</span>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>{t.pay_move_body}</div>
      </div>

    </Screen>
  )
}

/**
 * Contributions. The trust artefact: taken straight from the collection record
 * and not editable by us. A month only turns full green once that record
 * confirms it — the remittance file — and the current month says it is waiting
 * rather than promising a payment nobody has seen.
 */
export function ContributionsScreen() {
  const { t, sponsor, go } = usePhone()

  /* The ledger, live or fixture. Rows come back newest first; the bar chart
     reads oldest to newest, so it walks the same array backwards rather than
     asking the server for it twice. */
  const { data: ledger, failed } = useLive(useContributions(LEDGER_FIXTURE), LEDGER_FIXTURE)
  const oldestFirst = ledger.rows.slice().reverse()
  // What a month costs this member, taken from the last month that actually
  // cleared. A waiting row carries zero — it is what is owed, not what arrived —
  // and printing ₦0 next to "waiting" reads as "you paid nothing" rather than
  // "nobody has answered yet".
  const monthlyMinor = ledger.rows.find((r) => r.status === 'confirmed')?.amountMinor ?? 0

  // Two states, from the row itself: money that arrived through the payroll
  // file, and a month still waiting. The second is not a payment and must
  // never be drawn as one.
  const bar = (row: LedgerRow) =>
    row.status !== 'confirmed'
      ? { background: 'transparent', border: `1.5px dashed ${C.line9}` }
      : { background: C.g, border: '0' }

  return (
    <Screen scroll>
      <ScreenTitle style={{ paddingTop: 12 }}>{t.paid_title}</ScreenTitle>
      <Sub>{t.paid_sub}</Sub>

      {failed && <NotLive what="Your contributions" />}

      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 18 }}>
        <span style={{ fontSize: 36, fontWeight: 700, letterSpacing: '-.035em' }}>
          {naira(ledger.totals.paidMinor)}
        </span>
        <span style={{ fontSize: 13.5, color: C.mut }}>{t.across_months}</span>
      </div>

      <div style={{ display: 'flex', gap: 3, height: 38, marginTop: 14 }}>
        {oldestFirst.map((row) => (
          <div key={row.period} style={{ flex: 1, borderRadius: 3, ...bar(row) }} />
        ))}
      </div>
      <div
        style={{
          display: 'flex', justifyContent: 'space-between', fontFamily: MONO,
          fontSize: 10.5, color: C.faint, marginTop: 7,
        }}
      >
        <span>{periodLabel(oldestFirst[0]?.period)}</span>
        <span>{periodLabel(oldestFirst[oldestFirst.length - 1]?.period)}</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 13 }}>
        {t.ct_legend.map((label, i) => (
          <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 10, height: 10, borderRadius: 3, flex: 'none',
                background: [C.g, 'transparent'][i],
                border: i === 1 ? `1.5px dashed ${C.line9}` : '0',
              }}
            />
            <span style={{ fontSize: 12, color: C.mut }}>{label}</span>
          </div>
        ))}
      </div>

      <div
        style={{
          marginTop: 13, padding: 14, border: `1px solid ${C.line}`, borderRadius: 10,
          background: C.white, fontSize: 13, lineHeight: 1.55, color: C.mut,
        }}
      >
        {t.ct_note}
      </div>

      <Kicker style={{ marginTop: 26 }}>{t.recent}</Kicker>
      <div style={{ marginTop: 6 }}>
        {ledger.rows.slice(0, 4).map((r) => {
          /* `src` used to be a fixture index; it is now derived from the row.
             0 — arrived on the payroll file, 1 — still waiting. The translated
             labels are indexed by it, so the mapping stays here rather than
             spreading through the JSX. */
          const src: 0 | 1 = r.status !== 'confirmed' ? 1 : 0
          const icon = src === 1 ? 'ph ph-clock-countdown' : 'ph-fill ph-check-circle'
          const ic = src === 1 ? C.faint : C.g
          const source = src === 1 ? t.ct_src_pending : sponsor.ledger
          return (
            <div
              key={r.period}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                padding: '14px 0', borderBottom: `1px solid ${C.line5}`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                <Icon name={icon} size={19} color={ic} />
                <div>
                  <div style={{ fontSize: 15, fontWeight: 500 }}>
                    {t.deduction}
                  </div>
                  <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                    {periodLabel(r.period)} · {source}
                  </Mono>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                {/* The amount is the row's most important number, so it is ink
                    rather than the icon's tint — C.gSoft is a decorative green
                    that measures 2.0:1 on cream. Which rail paid it is already
                    said by the icon and by the state line below. */}
                <div style={{ fontSize: 15, fontWeight: 700, color: src === 1 ? C.mut : C.ink }}>
                  {/* A waiting month shows what is due, not what arrived —
                      the row carries zero until the file arrives. */}
                  {naira(src === 1 ? monthlyMinor : r.amountMinor)}
                </div>
                <div style={{ fontSize: 11.5, color: C.faint, marginTop: 1 }}>
                  {t.src[src]}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <button
        type="button"
        className="pick"
        onClick={() => go('whychanged')}
        style={{
          marginTop: 16, gap: 11, padding: 15,
          border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
        }}
      >
        <Icon name="ph-fill ph-question" size={19} color={C.ochre} />
        <span style={{ flex: 1 }}>
          <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: C.ochreInk }}>
            {EN_ONLY.why_entry_title}
          </span>
          <span style={{ display: 'block', fontSize: 12.5, lineHeight: 1.4, color: C.ochre, marginTop: 2 }}>
            {EN_ONLY.why_entry_sub}
          </span>
        </span>
        <Icon name="ph ph-caret-right" size={15} color={C.ochre} />
      </button>

      <button type="button" className="btn btn-lg btn-secondary" style={{ width: '100%', marginTop: 10, gap: 8 }}>
        <Icon name="ph ph-download-simple" size={17} />
        {t.download}
      </button>
    </Screen>
  )
}

/**
 * "Why your contribution changed." Built before it was needed: if experience
 * rating ever forces a price change, a million people have to be told in a way
 * that does not read as a betrayal.
 */
export function WhyChangedScreen() {
  const { sponsor } = usePhone()

  const intro = `Your IPPIS deduction changes from the September run. Nothing was taken early, and nothing is backdated.`

  const discount = `There are now over 8,000 members on ${sponsor.org}, which moves the whole group into a cheaper band.`

  const whenTitle = 'First taken on the September payroll'
  const whenBody = 'The new amount is on the schedule already with your MDA. Your August contribution was the old ₦2,500 — check your payslip against the contributions screen if the two disagree.'

  const lines = [
    { ...WHY_CHANGED.lines[0], title: EN_ONLY.why_tier_title, body: EN_ONLY.why_tier_body },
    { ...WHY_CHANGED.lines[1], title: EN_ONLY.why_family_title, body: EN_ONLY.why_family_body },
    { ...WHY_CHANGED.lines[2], title: EN_ONLY.why_discount_title, body: discount },
  ]

  return (
    <Screen scroll>
      <BackButton to="contrib" />
      <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: '-.02em', marginTop: 6, textWrap: 'balance' }}>
        {EN_ONLY.why_title}
      </div>
      <div style={{ fontSize: 14.5, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>{intro}</div>

      <div className="card" style={{ marginTop: 20, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div>
            <Mono size={9.5} color={C.faint} style={{ letterSpacing: '.1em' }}>{EN_ONLY.why_was}</Mono>
            <Mono size={22} color={C.faint} style={{ display: 'block', textDecoration: 'line-through', marginTop: 3 }}>
              {WHY_CHANGED.was}
            </Mono>
          </div>
          <Icon name="ph ph-arrow-right" size={18} color={C.ghost2} />
          <div>
            <Mono size={9.5} color={C.g} style={{ letterSpacing: '.1em' }}>{EN_ONLY.why_now}</Mono>
            <Mono size={26} weight={500} color={C.ink} style={{ display: 'block', marginTop: 3 }}>
              {WHY_CHANGED.now}
            </Mono>
          </div>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 11 }}>{EN_ONLY.why_lede}</div>
      </div>

      <Kicker size={9.5} style={{ marginTop: 24 }}>{EN_ONLY.why_breakdown}</Kicker>
      <div className="card" style={{ marginTop: 9, padding: '4px 16px' }}>
        {lines.map((l) => (
          <div
            key={l.title}
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 0',
              borderBottom: `1px solid ${C.line7}`,
            }}
          >
            <Icon name={l.icon} size={18} color={C.g} style={{ marginTop: 1 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{l.title}</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.45, color: C.mut, marginTop: 2 }}>{l.body}</div>
            </div>
            <Mono size={14} weight={500} color={l.credit ? C.g : undefined} style={{ flex: 'none' }}>
              {l.amount}
            </Mono>
          </div>
        ))}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '15px 0' }}>
          <div style={{ flex: 1, fontSize: 14.5, fontWeight: 700 }}>{EN_ONLY.why_total}</div>
          <Mono size={18} weight={500} style={{ flex: 'none' }}>{WHY_CHANGED.total}</Mono>
        </div>
      </div>

      <div style={{ marginTop: 18, padding: 15, border: `1px solid ${C.gBorder}`, borderRadius: 12, background: C.gTint }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="ph ph-calendar-check" size={17} color={C.g} />
          <div style={{ fontSize: 13.5, fontWeight: 700, color: C.gd }}>{whenTitle}</div>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 5 }}>{whenBody}</div>
      </div>

      <div className="card" style={{ marginTop: 14, padding: 15 }}>
        <div style={{ fontSize: 13.5, fontWeight: 700 }}>{EN_ONLY.why_dispute_title}</div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 5 }}>{EN_ONLY.why_dispute_body}</div>
        <button type="button" className="btn-link" style={{ marginTop: 12 }}>
          {EN_ONLY.why_dispute_cta}
        </button>
      </div>
    </Screen>
  )
}
