import { Icon } from '../../../components/Icon'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import { useRemittances, useSponsorDashboard } from '../../../api/queries'
import { NotLive, dayFirst, naira, periodLabel, useLive } from '../../../api/live'

/**
 * Remittances. One transfer covers thousands of members, so the credit alone
 * tells you nothing — it only becomes membership once matched to the return file.
 */
export function ConsoleRemit() {
  const { profile } = useConsole()
  const { data: dash } = useLive(useSponsorDashboard())
  const { data: paid, failed } = useLive(useRemittances(dash?.sponsor.id ?? ''))
  if (!paid) {
    return (
      <>
        <PageTitle>Remittances and receipts</PageTitle>
        {failed ? <NotLive what="These payments" /> : <PageSub>Loading…</PageSub>}
      </>
    )
  }

  const [latest, ...earlier] = paid.remittances
  const allocated =
    latest && latest.scheduledMinor > 0
      ? (latest.receivedMinor / latest.scheduledMinor) * 100
      : 100

  const stats = latest
    ? [
        { v: naira(latest.receivedMinor), k: `Received for ${periodLabel(latest.period)}`, green: false },
        { v: `${allocated.toFixed(1)}%`, k: 'Allocated to members', green: true },
        {
          v: naira(Math.abs(latest.varianceMinor)),
          k: latest.varianceMinor === 0 ? 'Nothing unallocated' : 'Still unallocated',
          alert: latest.varianceMinor !== 0,
        },
      ]
    : []

  const detail = latest
    ? [
        { k: 'Value date', v: latest.valueDate ? dayFirst(latest.valueDate) : 'Not yet' },
        { k: 'Bank reference', v: latest.railRef ?? '—' },
        { k: 'From', v: profile.dest },
        { k: 'Scheduled', v: naira(latest.scheduledMinor) },
        {
          k: 'Variance',
          v: latest.varianceMinor === 0 ? '—' : `−${naira(Math.abs(latest.varianceMinor))}`,
        },
        { k: 'Members credited', v: latest.creditedCount.toLocaleString('en-NG') },
      ]
    : []

  return (
    <>
      <PageTitle>Remittances and receipts</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 660 }}>
        One transfer covers thousands of members, so the credit alone tells you nothing. It only becomes real membership once it is matched to the return file, member by member.
      </PageSub>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 20 }}>
        {stats.map((s) => (
          <Panel key={s.k} pad={16} style={{ padding: '15px 16px' }}>
            <div
              style={{
                fontSize: 24, fontWeight: 700, letterSpacing: '-.03em',
                color: s.alert ? C.clay : s.green ? C.gd : C.ink,
              }}
            >
              {s.v}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.35, color: C.mut, marginTop: 3 }}>{s.k}</div>
          </Panel>
        ))}
      </div>

      {failed && <NotLive what="These payments" />}

      {latest && (
      <div style={{ marginTop: 22, padding: 18, border: `1.5px solid ${C.gBorder}`, borderRadius: 12, background: C.white }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Icon
                name={latest.varianceMinor === 0 ? 'ph-fill ph-check-circle' : 'ph ph-scales'}
                size={16}
                color={latest.varianceMinor === 0 ? C.g : C.ochre}
              />
              {/* "Fully allocated" only when it is. The variance is the reason
                  somebody opens this screen, and a green tick over a shortfall
                  is the screen lying to the person who has to explain it. */}
              <Mono
                size={9.5}
                color={latest.varianceMinor === 0 ? C.g : C.ochre}
                style={{ letterSpacing: '.12em' }}
              >
                {latest.varianceMinor === 0 ? 'FULLY ALLOCATED' : 'VARIANCE OPEN'} ·{' '}
                {periodLabel(latest.period)}
              </Mono>
            </div>
            <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-.03em', marginTop: 7 }}>
              {naira(latest.receivedMinor)}
            </div>
            <div style={{ fontSize: 13, color: C.mut, marginTop: 2 }}>
              {latest.valueDate ? `Credited ${dayFirst(latest.valueDate)}` : 'Not yet credited'} ·
              allocated to {latest.creditedCount.toLocaleString('en-NG')} members
            </div>
          </div>
          <button type="button" className="btn btn-sm btn-outline" style={{ height: 44, padding: '0 18px', gap: 7 }}>
            <Icon name="ph ph-file-pdf" size={16} />
            Receipt
          </button>
        </div>

        <div
          style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))',
            gap: '0 20px', marginTop: 16, paddingTop: 14, borderTop: `1px solid ${C.line7}`,
          }}
        >
          {detail.map((d) => (
            <div key={d.k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0' }}>
              <span style={{ fontSize: 12.5, color: C.mut }}>{d.k}</span>
              <Mono size={12.5} weight={500} style={{ textAlign: 'right' }}>{d.v}</Mono>
            </div>
          ))}
        </div>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 12 }}>
          The credit and the return file are reconciled separately.{' '}
          {latest.openExceptions > 0
            ? `${naira(Math.abs(latest.varianceMinor))} stays unallocated until the ${latest.openExceptions} open row(s) are cleared.`
            : 'Every row on this file has been accounted for.'}
        </div>
      </div>
      )}

      <Kicker size={9.5} style={{ marginTop: 24 }}>EARLIER PAYMENTS</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 7 }}>
        {earlier.map((r) => {
          const short = r.varianceMinor !== 0
          const skin = tone(short ? 'ochre' : 'green')
          return (
            <div
              key={r.cycleId}
              style={{
                display: 'flex', alignItems: 'center', gap: 13, padding: '13px 15px',
                border: `1px solid ${C.line}`, borderRadius: 11, background: C.white, flexWrap: 'wrap',
              }}
            >
              <Mono size={12} color={C.faint} style={{ minWidth: 62 }}>{periodLabel(r.period)}</Mono>
              <Mono size={14} weight={500} style={{ minWidth: 104 }}>{naira(r.receivedMinor)}</Mono>
              <Mono size={11.5} color={C.faint} style={{ flex: 1, minWidth: 130 }}>{r.railRef ?? '—'}</Mono>
              <span style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, minWidth: 126 }}>
                <Icon name={short ? 'ph ph-scales' : 'ph-fill ph-check-circle'} size={14} color={skin.ic} />
                <span style={{ fontSize: 12.5, fontWeight: 500, color: skin.ic }}>
                  {short ? `${naira(Math.abs(r.varianceMinor))} short` : 'Fully allocated'}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Download ${periodLabel(r.period)} receipt`}
                style={{
                  flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  width: 32, height: 32, border: `1px solid ${C.line}`, borderRadius: '50%',
                  background: C.white, color: C.faint, cursor: 'pointer',
                }}
              >
                <Icon name="ph ph-download-simple" size={15} />
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}
