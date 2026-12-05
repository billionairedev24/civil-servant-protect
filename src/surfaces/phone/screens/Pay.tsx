import { Icon } from '../../../components/Icon'
import { LoadingLine } from '../../../components/Spinner'
import { Kicker, Mono, ScreenTitle, Sub } from '../../../components/primitives'
import { downloadCsv } from '../../../api/csv'
import { useContributions, useMyMandate, useSummary } from '../../../api/queries'
import { ApiError } from '../../../api/client'
import { NotLive, dayFirst, naira, periodLabel, useLive } from '../../../api/live'
import type { LedgerRow } from '../../../api/types'
import { C, MONO } from '../../../theme/tokens'
import { Screen } from '../Screen'
import { usePhone } from '../state'
import { Table, TableHead } from '../../../components/surface'

/**
 * How you pay. Payroll deduction has no retry semantics the app controls, so
 * this states the actual grace timeline: file due → 7-day wait → 60-day grace.
 */
export function PayScreen() {
  const { t, sponsor } = usePhone()
  const { data: summary } = useLive(useSummary())
  /* The deduction mandate: status, contribution, from when. A 404 means no
     mandate yet — nothing is deducted — which is a state, not a failure. */
  const mandateQuery = useMyMandate()
  const mandate = mandateQuery.data
  const noMandate = mandateQuery.error instanceof ApiError && mandateQuery.error.status === 404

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
            {sponsor?.tag ?? ''}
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
          {sponsor?.rail ?? ''}
        </Mono>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 11 }}>
          <span style={{ fontSize: 12.5, opacity: 0.85 }}>{t.pay_next}</span>
          <span style={{ fontSize: 17, fontWeight: 700 }}>{summary ? `${naira(summary.benefit.contributionMinor)} · ${dayFirst(summary.collection.nextDate)}` : '—'}</span>
        </div>
      </div>

      {mandate && (
        <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
          Your deduction mandate is {mandate.status} — {naira(mandate.contributionMinor)} a month
          from {dayFirst(mandate.effectiveFrom)}.
        </div>
      )}
      {!mandate && noMandate && (
        <div style={{ fontSize: 13.5, lineHeight: 1.55, color: C.mut, marginTop: 12 }}>
          No deduction mandate on your record yet — nothing is deducted from your pay.
        </div>
      )}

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
  const { t, sponsor } = usePhone()

  /* The ledger, live or fixture. Rows come back newest first; the bar chart
     reads oldest to newest, so it walks the same array backwards rather than
     asking the server for it twice. */
  const { data: ledger, failed } = useLive(useContributions())
  if (!ledger) {
    return (
      <Screen scroll>
        <ScreenTitle style={{ paddingTop: 12 }}>{t.paid_title}</ScreenTitle>
        {failed ? <NotLive what={t.sh_notlive_what_contributions} /> : <Sub><LoadingLine /></Sub>}
      </Screen>
    )
  }
  const oldestFirst = ledger.rows.slice().reverse()
  // What a month costs this member, taken from the last month that actually
  // cleared. A waiting row carries zero — it is what is owed, not what arrived —
  // and printing ₦0 next to "waiting" reads as "you paid nothing" rather than
  // "nobody has answered yet".
  const monthlyMinor = ledger.rows.find((r) => r.status === 'confirmed')?.amountMinor ?? 0

  /* The statement is the ledger on this screen, as a file — the same download
     the web app offers, built from the same rows. A month still waiting shows
     what is due, as the list above does, not the zero the row carries. */
  const downloadStatement = () =>
    downloadCsv(
      'contribution-statement.csv',
      ['Month', 'Source', 'Reference', 'Amount (NGN)', 'Status'],
      ledger.rows.map((r) => [
        periodLabel(r.period),
        r.status !== 'confirmed' ? t.ct_src_pending : (sponsor?.ledger ?? ''),
        r.railRef ?? '',
        ((r.status === 'confirmed' ? r.amountMinor : monthlyMinor) / 100).toFixed(2),
        r.status !== 'confirmed' ? 'Pending' : 'Received',
      ]),
    )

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

      {failed && <NotLive what={t.sh_notlive_what_contributions} />}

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
      {/* The last four months, on one shared grid with a header row — the same
          ledger the web app shows in full, not a loose list of rows. */}
      <div style={{ marginTop: 6 }}>
        <Table minWidth={320}>
          <TableHead
            template="1fr auto"
            columns={[
              { label: t.mw_month_header },
              { label: t.mw_amount_header, align: 'right' },
            ]}
          />
          {ledger.rows.slice(0, 4).map((r) => {
            /* `src` used to be a fixture index; it is now derived from the row.
               0 — arrived on the payroll file, 1 — still waiting. The translated
               labels are indexed by it, so the mapping stays here rather than
               spreading through the JSX. */
            const src: 0 | 1 = r.status !== 'confirmed' ? 1 : 0
            const icon = src === 1 ? 'ph ph-clock-countdown' : 'ph-fill ph-check-circle'
            const ic = src === 1 ? C.faint : C.g
            const source = src === 1 ? t.ct_src_pending : (sponsor?.ledger ?? '—')
            return (
              <div
                key={r.period}
                style={{ display: 'grid', gridTemplateColumns: '1fr auto', borderTop: '1px solid #EFEEE8', alignItems: 'center' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 11, padding: '12px 16px', minWidth: 0 }}>
                  <Icon name={icon} size={19} color={ic} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 500 }}>
                      {t.deduction}
                    </div>
                    <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                      {periodLabel(r.period)} · {source}
                    </Mono>
                  </div>
                </div>
                <div style={{ textAlign: 'right', padding: '12px 16px' }}>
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
        </Table>
      </div>



      <button type="button" className="btn btn-md btn-secondary" style={{ width: '100%', marginTop: 10, gap: 8 }} onClick={downloadStatement}>
        <Icon name="ph ph-download-simple" size={17} />
        {t.download}
      </button>
    </Screen>
  )
}
