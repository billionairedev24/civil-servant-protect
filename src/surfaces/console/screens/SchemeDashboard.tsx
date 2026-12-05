import { Icon } from '../../../components/Icon'
import { LoadingLine } from '../../../components/Spinner'
import { MdaComparisonChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel, Table, TableHead } from '../../../components/surface'
import { useSchemeDashboard } from '../../../api/queries'
import { NotLive, dayFirst, monthName, naira, periodLabel, titleCase, useLive } from '../../../api/live'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import { fill, useT, type Strings } from '../../../i18n'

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
  const t = useT()
  const { activeSponsorId, go, selectSponsor } = useConsole()
  const { data: scheme, failed } = useLive(useSchemeDashboard())
  if (!scheme) {
    return (
      <>
        <PageTitle>{t.con_sch_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_overview} /> : <PageSub><LoadingLine /></PageSub>}
      </>
    )
  }

  /*
   * The scheme's latest cycle is the furthest along, not the first sponsor
   * in the list: the sponsors arrive ordered by name, so sponsors[0] was
   * Agriculture — sent, no return — labelled as the scheme's latest cycle
   * while Works was already reconciling. Latest period first; among cycles
   * of the same month, the furthest advanced; then the name, so the pick
   * is stable.
   */
  const latestEntry = scheme.sponsors.reduce<(typeof scheme.sponsors)[number] | null>((best, d) => {
    if (!d.cycle) return best
    if (!best?.cycle) return d
    const byPeriod = d.cycle.period.localeCompare(best.cycle.period)
    if (byPeriod !== 0) return byPeriod > 0 ? d : best
    const byProgress = cycleProgress(d.cycle.state) - cycleProgress(best.cycle.state)
    if (byProgress !== 0) return byProgress > 0 ? d : best
    return d.sponsor.name.localeCompare(best.sponsor.name) < 0 ? d : best
  }, null)

  const stats = [
    {
      v: String(scheme.totals.sponsors),
      k: scheme.totals.sponsors === 1 ? t.con_sched_stat_sponsor_one : t.con_sched_stat_sponsor_many,
      tag: t.con_sched_tag_sponsors, icon: 'ph ph-bank', alert: false,
    },
    {
      v: scheme.totals.members.toLocaleString('en-NG'),
      k: t.con_sched_stat_members, tag: t.con_sched_tag_members, icon: 'ph ph-users-three', alert: false,
    },
    {
      v: naira(scheme.totals.scheduledMinor),
      k: t.con_sched_stat_sched, tag: t.con_sched_tag_sched, icon: 'ph ph-arrow-up-right', alert: false,
    },
    {
      v: String(scheme.totals.openExceptions),
      k: t.con_sched_stat_exc, tag: t.con_sched_tag_exc, icon: 'ph ph-warning-diamond', alert: scheme.totals.openExceptions > 0,
    },
  ]

  const caseStats = [
    { v: scheme.cases.toDecide, k: t.con_sch_cases_decide, tone: 'clay' as const, to: 'assessing' as const },
    { v: scheme.cases.toPay, k: t.con_sch_cases_pay, tone: 'green' as const, to: 'assessing' as const },
    { v: scheme.cases.waitingPapers, k: t.con_as_missing_papers, tone: 'ochre' as const, to: 'assessing' as const },
  ]

  /* One shared grid for the sponsors table: the header row and every sponsor
     row use this template, so the exceptions column and the actions line up
     down the page instead of drifting with each row's content. */
  const sponsorTemplate = 'minmax(230px, 1.7fr) minmax(180px, 1fr) auto'

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <PageTitle>{t.con_sch_title}</PageTitle>
          <PageSub style={{ lineHeight: 1.5 }}>
            {t.con_sch_sub}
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
            <div style={{ fontSize: 12.5, fontWeight: 700, color: C.gd }}>{t.con_sch_ops}</div>
            <Mono size={10} color={C.faint}>{t.con_sch_all_mdas}</Mono>
          </div>
        </div>
      </div>

      {failed && <NotLive what={t.sh_notlive_what_overview} />}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(158px,1fr))', gap: 10, marginTop: 20 }}>
        {stats.map((s) => (
          <Panel key={s.tag} pad={16}>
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

      <Kicker size={9.5} style={{ marginTop: 26 }}>{t.con_sch_cases_kicker}</Kicker>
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
                  {s.v === 0 ? t.con_sch_nothing_waiting : t.con_sch_open_queue}
                </span>
              </span>
              <span style={{ flex: 'none', fontSize: 17, fontWeight: 700, color: skin.ic }}>{s.v}</span>
            </button>
          )
        })}
      </div>
      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
        {t.con_sch_footnote}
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

      <Kicker size={9.5} style={{ marginTop: 26 }}>{t.con_sched_tag_sponsors}</Kicker>
      <div style={{ marginTop: 9 }}>
        {scheme.sponsors.length > 0 && (
          <Table>
            <TableHead
              template={sponsorTemplate}
              columns={[
                { label: t.con_sched_tag_sponsors },
                { label: t.con_audit_hdr_exceptions },
                { label: '' },
              ]}
            />
            {scheme.sponsors.map((d) => {
              const skin = tone(d.exceptions.open > 0 ? 'clay' : 'green')
              return (
                <div
                  key={d.sponsor.id}
                  style={{ display: 'grid', gridTemplateColumns: sponsorTemplate, borderTop: '1px solid #EFEEE8', alignItems: 'center' }}
                >
                  <div style={{ padding: '12px 16px' }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>{d.sponsor.name}</div>
                    <div style={{ fontSize: 12, color: C.faint, marginTop: 2 }}>
                      {d.sponsor.tag} · {fill(t.con_sch_row_members, { members: d.roster.members.toLocaleString('en-NG') })}
                      {d.cycle
                        ? fill(t.con_sch_row_cycle, { month: monthName(d.cycle.period), state: cycleStateWords(t, d.cycle.state) })
                        : t.con_sched_no_cycle}
                    </div>
                  </div>
                  <div style={{ padding: '12px 16px' }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: skin.ic }}>
                      {fill(t.con_sch_open, { open: String(d.exceptions.open) })}
                    </div>
                    <div style={{ fontSize: 12, color: C.mut, marginTop: 1 }}>
                      {fill(t.con_sch_row_totals, { total: String(d.exceptions.total), amount: naira(d.cycle?.scheduledMinor ?? 0) })}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '12px 16px', justifyContent: 'flex-end' }}>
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
                      {t.con_sch_schedule}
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
                      {t.con_sch_open_mda}
                    </button>
                  </div>
                </div>
              )
            })}
          </Table>
        )}
        {scheme.sponsors.length === 0 && (
          <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
            {t.con_sched_no_sponsors}
          </div>
        )}
      </div>

      <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 12 }}>
        {latestEntry?.cycle
          ? fill(t.con_sch_latest, {
              period: periodLabel(latestEntry.cycle.period),
              name: latestEntry.sponsor.name,
              state: cycleStateWords(t, latestEntry.cycle.state),
              ret: latestEntry.cycle.returnedAt
                ? fill(t.con_sch_latest_return, { date: dayFirst(latestEntry.cycle.returnedAt) })
                : t.con_sch_latest_outstanding,
            })
          : t.con_sch_no_cycle}
      </div>
    </>
  )
}

/** How far along a cycle is, for picking the scheme's latest: a reconciling cycle outranks a merely sent one of the same month. */
function cycleProgress(state: string | undefined): number {
  switch (state) {
    case 'closed':
      return 5
    case 'reconciling':
      return 4
    case 'awaiting_return':
      return 3
    case 'sent':
      return 2
    case 'draft':
      return 1
    default:
      return 0
  }
}

/**
 * The cycle's state, in plain words — the raw enum ("sent", "reconciling")
 * is not something an officer reads. (The same mapping lives in Recon.tsx
 * for the cycle picker and in Schedule.tsx for the month timeline.)
 */
function cycleStateWords(t: Strings, state: string | undefined): string {
  switch (state) {
    case 'draft':
      return t.con_cycle_batch_built
    case 'sent':
      return t.con_cycle_sent_waiting
    case 'awaiting_return':
      return t.con_cycle_awaiting
    case 'reconciling':
      return t.con_cycle_returned
    case 'closed':
      return t.con_status_closed
    default:
      return state ? titleCase(state) : t.con_cycle_none
  }
}
