import { StyleSheet, Text, View } from 'react-native'
import { useContributions, useMyMandate } from '../../../src/api/queries'
import { ApiError } from '../../../src/api/client'
import { useLive } from '../../../src/api/live'
import { dayFirst, naira, periodLabel, titleCase } from '../../../src/api/format'
import { C } from '../../../src/theme/tokens'
import { fill, useT, type Strings } from '../../../src/i18n'
import { Loading, Card, Kicker, Screen, Sub, Table, TableHeader, TableRow, Title } from '../ui'

/**
 * Every naira, and what happened to it.
 *
 * This is the screen a member opens when a payslip looks wrong, so it shows the
 * ledger rather than a total: a month that failed, a month that was reversed and
 * a month that never arrived all look different here, and the difference is the
 * answer they came for.
 *
 * The totals are the server's. A client that adds up the rows it happens to have
 * will disagree with the record the moment there is a second page, and the
 * number it produces is somebody's contribution history.
 */
export function ContributionsScreen() {
  const t = useT()
  const { data: ledger, failed } = useLive(useContributions())
  /* The deduction mandate: status, contribution, from when. A 404 means no
     mandate yet — nothing is deducted — which is a state, not a failure. */
  const mandateQuery = useMyMandate()
  const mandate = mandateQuery.data
  const noMandate = mandateQuery.error instanceof ApiError && mandateQuery.error.status === 404
  if (!ledger) {
    return (
      <Screen>
        <Title>{t.more_i[0]}</Title>
        {failed ? <Sub>{fill(t.sh_notlive_template, { what: t.sh_notlive_what_ledger })}</Sub> : <Loading label={t.loading} />}
      </Screen>
    )
  }

  return (
    <Screen>
      <Title>{t.more_i[0]}</Title>
      <Sub>
        {fill(t.ph_contrib_sub, {
          amount: naira(ledger.totals.paidMinor),
          months: String(ledger.totals.monthsCovered),
        })}
      </Sub>

      {failed && (
        <Card tone="ochre">
          <Text style={s.warn}>
            {fill(t.sh_notlive_template, { what: t.sh_notlive_what_ledger })}
          </Text>
        </Card>
      )}

      {mandate && (
        <Card style={{ marginTop: 14 }}>
          {/* A Kicker inside a card takes no top margin: its 22px is the gap
              between sections, not the gap from a card's own edge. */}
          <Kicker style={{ marginTop: 0 }}>{t.ph_contrib_mandate_kicker}</Kicker>
          <Text style={{ fontSize: 15, fontWeight: '700', color: C.ink, marginTop: 6 }}>
            {mandateStatus(t)[mandate.status] ?? titleCase(mandate.status)} · {naira(mandate.contributionMinor)} {t.mw_a_month}
          </Text>
          <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 2 }}>
            {fill(t.ph_contrib_mandate_from, { date: dayFirst(mandate.effectiveFrom) })}
          </Text>
        </Card>
      )}
      {!mandate && noMandate && (
        <Text style={{ fontSize: 13.5, lineHeight: 20, color: C.mut, marginTop: 14 }}>
          {t.ph_contrib_no_mandate}
        </Text>
      )}

      <Kicker>{t.ph_contrib_months_kicker}</Kicker>
      <Table>
        <TableHeader left={t.ph_table_month} right={t.mw_ben2_amount_label} />
        {ledger.rows.map((row, i) => {
          /* One month. The state is the loudest thing on it after the amount. */
          const look = {
            confirmed: { label: t.ph_contrib_state_received, color: C.g },
            expected: { label: t.ph_contrib_state_expected, color: C.ochre },
            failed: { label: t.ph_contrib_state_failed, color: C.clay },
            reversed: { label: t.ph_contrib_state_reversed, color: C.clay },
          }[row.status]
          const source = row.source === 'reversal' ? t.ph_contrib_src_reversal : t.ph_contrib_src_payroll
          return (
            <TableRow key={`${row.period}-${i}`} last={i === ledger.rows.length - 1}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={s.period}>{periodLabel(row.period)}</Text>
                <Text style={s.meta}>
                  {source}
                  {row.receivedAt ? ` · ${dayFirst(row.receivedAt)}` : ''}
                  {row.railRef ? ` · ${row.railRef}` : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                {/* A reversal is shown as a negative rather than as a positive with a
                    label. A member scanning this column is reading signs, not words. */}
                <Text style={[s.amount, { color: look.color }]}>
                  {row.status === 'reversed' ? '−' : ''}
                  {naira(row.amountMinor)}
                </Text>
                <Text style={[s.status, { color: look.color }]}>{look.label}</Text>
              </View>
            </TableRow>
          )
        })}
        {ledger.rows.length === 0 && (
          <Text style={s.empty}>{t.ph_contrib_empty}</Text>
        )}
      </Table>
    </Screen>
  )
}

/** The mandate's own state, in words — active, suspended or ended — not the raw enum. */
function mandateStatus(t: Strings): Record<string, string> {
  return {
    active: t.ph_mandate_active,
    suspended: t.ph_mandate_suspended,
    ended: t.ph_mandate_ended,
  }
}

const s = StyleSheet.create({
  period: { fontSize: 15, fontWeight: '600', color: C.ink },
  meta: { fontSize: 12.5, color: C.faint, marginTop: 2 },
  amount: { fontSize: 15.5, fontWeight: '700' },
  status: { fontSize: 9.5, fontWeight: '700', letterSpacing: 0.8, marginTop: 2 },
  empty: { fontSize: 13.5, color: C.mut, paddingVertical: 10 },
  warn: { color: C.ochreInk, fontSize: 13.5, lineHeight: 20 },
})
