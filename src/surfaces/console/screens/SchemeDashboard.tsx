import { Icon } from '../../../components/Icon'
import { MdaComparisonChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { useSchemeDashboard } from '../../../api/queries'
import { NotLive, dayFirst, monthName, naira, periodLabel, useLive } from '../../../api/live'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'

/**
 * The scheme-wide dashboard for CSP operations: the whole scheme, all MDAs.
 *
 * This is the screen Ops lands on, not the sponsor dashboard — an unscoped
 * session has no sponsor, so there is no "my MDA" to show. The figures come
 * from the operations endpoint, never from a sponsor-scoped one: totals
 * across sponsors, each sponsor's own cycle and exceptions, and the
 * benefit-case queue counted by what it is waiting for. The per-sponsor rows
 * open that sponsor's oversight — reconciliation first, because the open
 * exceptions are the number that needs work.
 */
export function SchemeDashboardView({ onPickMda }: { onPickMda?: () => void } = {}) {
  const { activeSponsorId, go, selectSponsor } = useConsole()
  const { data: scheme, failed } = useLive(useSchemeDashboard())
  if (!scheme) {
    return (
      <>
        <PageTitle>Scheme overview</PageTitle>
        {failed ? <NotLive what="This overview" /> : <PageSub>Loading…</PageSub>}
      </>
    )
  }

  const stats = [
    {
      v: String(scheme.totals.sponsors),
      k: scheme.totals.sponsors === 1 ? 'Sponsor in the scheme' : 'Sponsors in the scheme',
      tag: 'SPONSORS', icon: 'ph ph-bank', alert: false,
    },
    {
      v: scheme.totals.members.toLocaleString('en-NG'),
      k: 'Members across the scheme', tag: 'MEMBERS', icon: 'ph ph-users-three', alert: false,
    },
    {
      v: naira(scheme.totals.scheduledMinor),
      k: 'Scheduled this cycle', tag: 'SCHEDULED', icon: 'ph ph-arrow-up-right', alert: false,
    },
    {
      v: String(scheme.totals.openExceptions),
      k: 'Exceptions open, all sponsors', tag: 'EXCEPTIONS', icon: 'ph ph-warning-diamond', alert: scheme.totals.openExceptions > 0,
    },
  ]

  const caseStats = [
    { v: scheme.cases.toDecide, k: 'Cases waiting for a decision', tone: 'clay' as const, to: 'assessing' as const },
    { v: scheme.cases.toPay, k: 'Approved, waiting for operations to pay', tone: 'green' as const, to: 'assessing' as const },
    { v: scheme.cases.waitingPapers, k: 'Still missing papers', tone: 'ochre' as const, to: 'assessing' as const },
  ]

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <PageTitle>Scheme overview</PageTitle>
          <PageSub style={{ lineHeight: 1.5 }}>
            Every sponsor, every cycle — the whole scheme, not one MDA.
          </PageSub>
        </div>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px',
            border: `1px solid ${C.gBorder}`, borderRadius: 10, background: C.gTint,
          }}
        >
          <Icon name="ph-fill ph-shield-check" size={17} color={C.g} />
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: C.gd }}>Scheme operations</div>
            <Mono size={10} color={C.faint}>ALL MDAS</Mono>
          </div>
        </div>
      </div>

      {failed && <NotLive what="This overview" />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(158px,1fr))', gap: 10, marginTop: 20 }}>
        {stats.map((s) => (
          <Panel key={s.tag} pad={16} style={{ padding: '15px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Icon name={s.icon} size={14} color={s.alert ? C.clay : C.ink} />
              <Mono size={9.5} color={C.faint} style={{ letterSpacing: '.1em' }}>{s.tag}</Mono>
            </div>
            <div
              style={{
                fontSize: 27, fontWeight: 700, letterSpacing: '-.03em',
                color: s.alert ? C.clay : C.ink, marginTop: 8,
              }}
            >
              {s.v}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.35, color: C.mut, marginTop: 2 }}>{s.k}</div>
          </Panel>
        ))}
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>BENEFIT CASES · THE WHOLE SCHEME</Kicker>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 9, marginTop: 9 }}>
        {caseStats.map((s) => {
          const skin = tone(s.tone)
          return (
            <button
              key={s.k}
              type="button"
              className="pick"
              onClick={() => go(s.to)}
              style={{ gap: 12, padding: '14px 15px', border: `1px solid ${skin.bc}`, background: C.white }}
            >
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{s.k}</span>
                <span style={{ display: 'block', fontSize: 12, lineHeight: 1.4, color: C.mut, marginTop: 2 }}>
                  {s.v === 0 ? 'Nothing waiting' : 'Open the benefit-case queue'}
                </span>
              </span>
              <span style={{ flex: 'none', fontSize: 17, fontWeight: 700, color: skin.ic }}>{s.v}</span>
            </button>
          )
        })}
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
        Deciding a case is the benefit officer's job, not operations'. What operations does here is
        pay the ones already approved — and never one it decided.
      </div>

      <div style={{ marginTop: 22 }}>
        <MdaComparisonChart
          activeSponsorId={activeSponsorId}
          onSelectSponsor={(id) => {
            selectSponsor(id)
            if (onPickMda) onPickMda()
            else go('recon')
          }}
        />
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>SPONSORS</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {scheme.sponsors.map((d) => {
          const skin = tone(d.exceptions.open > 0 ? 'clay' : 'green')
          return (
            <div
              key={d.sponsor.id}
              style={{
                display: 'flex', alignItems: 'center', gap: 13, padding: '14px 15px',
                border: `1px solid ${skin.bc}`, borderRadius: 11, background: C.white, flexWrap: 'wrap',
              }}
            >
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{d.sponsor.name}</div>
                <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                  {d.sponsor.tag} · {d.roster.members.toLocaleString('en-NG')} members
                  {d.cycle
                    ? ` · ${monthName(d.cycle.period)} cycle, ${d.cycle.state}`
                    : ' · no cycle yet'}
                </div>
              </div>
              <div style={{ flex: 'none', textAlign: 'right' }}>
                <div style={{ fontSize: 14, fontWeight: 700, color: skin.ic }}>
                  {d.exceptions.open} open
                </div>
                <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>
                  {d.exceptions.total} exceptions · {naira(d.cycle?.scheduledMinor ?? 0)} scheduled
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  style={{ height: 38, padding: '0 13px', gap: 6 }}
                  onClick={() => {
                    selectSponsor(d.sponsor.id)
                    go('upload')
                  }}
                >
                  <Icon name="ph ph-upload-simple" size={14} />
                  Schedule
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  style={{ height: 38, padding: '0 13px', gap: 6 }}
                  onClick={() => {
                    selectSponsor(d.sponsor.id)
                    if (onPickMda) onPickMda()
                    else go('recon')
                  }}
                >
                  <Icon name="ph ph-git-diff" size={14} />
                  Open MDA
                </button>
              </div>
            </div>
          )
        })}
        {scheme.sponsors.length === 0 && (
          <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
            No sponsors in the scheme yet.
          </div>
        )}
      </div>

      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 12 }}>
        {scheme.sponsors.length > 0 && scheme.sponsors[0].cycle
          ? `Latest cycle: ${periodLabel(scheme.sponsors[0].cycle.period)} · sent ${dayFirst(scheme.sponsors[0].cycle.sentAt)}${scheme.sponsors[0].cycle.returnedAt ? ` · return file received ${dayFirst(scheme.sponsors[0].cycle.returnedAt)}` : ' · return file still outstanding'}.`
          : 'No cycle has been sent yet.'}
      </div>
    </>
  )
}
