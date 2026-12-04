import { friendly } from '../../../api/problems'
import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import {
  BatchStatusChart,
  BenefitCasesByStatusChart,
  ExceptionsByKindChart,
  MdaComparisonChart,
  MonthlyContributionsChart,
} from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { REPORTS, tone } from '../data'
import { useConsole } from '../state'
import {
  useAuditTrail, useConsoleUsers, useReport, useSponsorDashboard,
} from '../../../api/queries'
import { LONG_MONTHS, NotLive, dayFirst, useLive } from '../../../api/live'
import { initialsOf } from '../../../api/format'

/**
 * When somebody was last here, in the words an admin uses.
 *
 * "Never signed in" is the one that matters: an account nobody has used is an
 * account nobody would notice being used.
 */
function lastSeen(at: string | null): string {
  if (!at) return 'Never signed in'
  const days = Math.floor((Date.now() - new Date(at).getTime()) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 21) return `${days} days ago`
  return dayFirst(at)
}

export function ConsoleSettings() {
  const { activeSponsorId, profile, sponsor } = useConsole()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: people, failed } = useLive(useConsoleUsers(dash?.sponsor.id ?? ''))
  const { data: trail } = useLive(useAuditTrail(dash?.sponsor.id ?? ''))
  if (!dash || !people || !trail) {
    return (
      <>
        <PageTitle>Sponsor settings</PageTitle>
        {failed ? <NotLive what="This list" /> : <PageSub>Loading…</PageSub>}
      </>
    )
  }

  const settings = [
    { k: 'Deduction code', v: dash.sponsor.tag || profile.code, note: 'Quoted on every row of the schedule' },
    { k: 'Payroll cut-off', v: '5th', note: 'Schedule must be with them by this date' },
    { k: 'Expected return', v: '28th', note: 'When the file should come back' },
    { k: 'Grace period', v: '60 days', note: 'Before membership ends for non-payment' },
  ]

  return (
    <>
      <PageTitle>Sponsor settings</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        Who can act on behalf of {dash.sponsor.name ?? sponsor?.org ?? 'this MDA'}, and the details that decide how money is collected.
      </PageSub>
      {/* Roles are read-only in the demo: there is no endpoint to grant,
          change or revoke a role, so this screen lists who can do what and
          offers no controls to change it — "roles manage" means seeing the
          list, not editing it. */}
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.faint, marginTop: 8, maxWidth: 640 }}>
        Roles are read-only here — this lists who can do what; it cannot grant or change a role.
      </div>

      {failed && <NotLive what="This list" />}

      <Kicker size={9.5} style={{ marginTop: 22 }}>PEOPLE WITH ACCESS</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 7 }}>
        {people.users.map((u) => {
          /* Green for the two who move money between them, ochre for an
             account nobody has used, neutral for read-only. The colour is the
             authority, not the person. */
          const t = u.disabled
            ? ('clay' as const)
            : u.lastSeenAt === null
              ? ('ochre' as const)
              : u.permissions.length > 1
                ? ('green' as const)
                : ('neutral' as const)
          const skin = tone(t)
          return (
            <div
              key={u.id}
              style={{
                display: 'flex', alignItems: 'center', gap: 13, padding: '13px 15px',
                border: `1px solid ${C.line}`, borderRadius: 11, background: C.white, flexWrap: 'wrap',
              }}
            >
              <div
                style={{
                  flex: 'none', width: 32, height: 32, borderRadius: '50%',
                  background: t === 'neutral' ? C.hover : skin.bg,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 700, color: t === 'neutral' ? C.mut : skin.fg,
                }}
              >
                {initialsOf(u.name)}
              </div>
              <div style={{ flex: 1, minWidth: 150 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{u.name}</div>
                <div style={{ fontSize: 12, color: C.faint, marginTop: 1 }}>
                  {u.email ?? 'No email on file'}
                </div>
              </div>
              <span
                style={{
                  flex: 'none', fontSize: 12.5, fontWeight: 600, color: t === 'neutral' ? C.mut : skin.fg,
                  background: t === 'neutral' ? C.white : skin.bg,
                  border: `1px solid ${t === 'neutral' ? C.line : skin.bc}`,
                  borderRadius: 99, padding: '4px 11px', minWidth: 78, textAlign: 'center',
                }}
                /* What the role may actually do, rather than a word for it.
                   This screen hands out authority; the tooltip is the list the
                   server checks. */
                title={u.permissions.join(', ').toLowerCase().replace(/_/g, ' ')}
              >
                {u.roleLabel}
              </span>
              <span style={{ flex: 'none', fontSize: 12, color: C.faint, minWidth: 104 }}>
                {u.disabled ? 'Disabled' : lastSeen(u.lastSeenAt)}
              </span>
            </div>
          )
        })}
      </div>

      {/* The control an internal auditor asks about first. */}
      <div style={{ marginTop: 14, padding: '15px 16px', border: `1px solid ${C.gBorder}`, borderRadius: 12, background: C.white }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="ph ph-users-three" size={17} color={C.g} />
          <div style={{ fontSize: 13.5, fontWeight: 700 }}>Two people, always</div>
        </div>
        <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 5 }}>
          A preparer builds the payroll batch and a different approver authorises it before it is submitted. Nobody can change what payroll deducts on their own —
          this is the control an internal auditor will ask about first. The schedule file itself is sent by one officer; the two-person control is on the batch.
        </div>
      </div>

      {/* The trail itself, not a promise that one exists.
          "Showing your working" is the whole design of the maker–checker rule,
          and a control an officer cannot see is one they have to take on
          trust — which is what an auditor is there to not do. */}
      <Kicker size={9.5} style={{ marginTop: 26 }}>
        {trail.entries.length > 0 ? 'WHAT HAS BEEN DONE HERE' : 'NOTHING RECORDED YET'}
      </Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {trail.entries.slice(0, 8).map((e, i) => (
          <div
            key={`${e.at}-${i}`}
            style={{
              display: 'flex', alignItems: 'baseline', gap: 12, padding: '11px 14px',
              border: `1px solid ${C.line7}`, borderRadius: 10, background: '#FDFDFB', flexWrap: 'wrap',
            }}
          >
            <Mono size={11.5} color={C.faint} style={{ flex: 'none', minWidth: 92 }}>
              {dayFirst(e.at)}
            </Mono>
            <span style={{ flex: 1, minWidth: 180, fontSize: 13 }}>
              {/* The action as the server recorded it. Prettified, never
                  reworded: "exception.resolved" is what the audit row says and
                  what somebody will search for. */}
              {e.action.replace(/[._]/g, ' ')}
            </span>
            <span style={{ flex: 'none', fontSize: 12.5, color: C.mut }}>
              {e.actorName ?? 'System'}
            </span>
          </div>
        ))}
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>COLLECTION DETAILS</Kicker>
      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(258px,1fr))',
          gap: 12, marginTop: 9, alignItems: 'start',
        }}
      >
        <Panel pad={16} style={{ padding: '4px 16px' }}>
          {settings.map((sr, i) => (
            <div
              key={sr.k}
              style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                padding: '13px 0',
                borderBottom: `1px solid ${i === settings.length - 1 ? 'transparent' : C.line7}`,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500 }}>{sr.k}</div>
                <div style={{ fontSize: 11.5, lineHeight: 1.4, color: C.faint, marginTop: 1 }}>{sr.note}</div>
              </div>
              <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Mono size={12.5} weight={500} style={{ textAlign: 'right' }}>{sr.v}</Mono>
                <Icon name="ph ph-pencil-simple" size={13} color={C.ghost2} />
              </div>
            </div>
          ))}
        </Panel>

        <Panel pad={17}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>Who to chase when the file is late</div>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>{profile.chase}</div>
        </Panel>
      </div>
    </>
  )
}

/**
 * The last four months, as chips and as the dates the API takes.
 *
 * Replaces "August 2026 · Q3 · Year to date · 2025 full year". A quarter and a
 * year are ranges no export is defined over, and a chip that selects one and
 * then hands back a single month is a file somebody sends an auditor under the
 * wrong name.
 */
type RangePreset = '3m' | '6m' | '12m' | 'ytd' | 'all' | 'custom'

function ymOffset(monthsBack: number): string {
  const now = new Date()
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1))
  return d.toISOString().slice(0, 7)
}

function monthLabel(ym: string): string {
  if (!ym || ym.length < 7) return ''
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return `${LONG_MONTHS[m - 1] ?? ''} ${y}`
}

const PRESETS: { id: Exclude<RangePreset, 'custom'>; label: string }[] = [
  { id: '3m', label: 'Last 3M' },
  { id: '6m', label: 'Last 6M' },
  { id: '12m', label: 'Last 12M' },
  { id: 'ytd', label: 'Year to date' },
  { id: 'all', label: 'All history' },
]

export function ConsoleReports() {
  const { activeSponsorId, isBackOffice, sponsors, selectSponsor } = useConsole()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const sponsorId = dash?.sponsor.id ?? ''
  const report = useReport(sponsorId)
  const [taking, setTaking] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const [preset, setPreset] = useState<RangePreset>('12m')
  const [fromMonth, setFromMonth] = useState<string>(() => ymOffset(11))
  const [toMonth, setToMonth] = useState<string>(() => ymOffset(0))

  const applyPreset = (id: Exclude<RangePreset, 'custom'>) => {
    setPreset(id)
    const nowYm = ymOffset(0)
    if (id === '3m') {
      setFromMonth(ymOffset(2))
      setToMonth(nowYm)
    } else if (id === '6m') {
      setFromMonth(ymOffset(5))
      setToMonth(nowYm)
    } else if (id === '12m') {
      setFromMonth(ymOffset(11))
      setToMonth(nowYm)
    } else if (id === 'ytd') {
      setFromMonth(`${nowYm.slice(0, 4)}-01`)
      setToMonth(nowYm)
    } else {
      setFromMonth('')
      setToMonth('')
    }
  }

  const fromDate = fromMonth ? `${fromMonth}-01` : undefined
  const toDate = toMonth ? `${toMonth}-01` : undefined
  const rangeSummary =
    preset === 'all' || (!fromMonth && !toMonth)
      ? 'All history'
      : fromMonth && toMonth
        ? `${monthLabel(fromMonth)} – ${monthLabel(toMonth)}`
        : fromMonth
          ? `From ${monthLabel(fromMonth)}`
          : `Through ${monthLabel(toMonth)}`

  /*
   * A download, from a response that needed a bearer token.
   */
  const take = (kind: string) => {
    // The buttons stay disabled until the dashboard names the sponsor; this
    // guard is the second half — an export must never fire with an empty
    // sponsor id, which would request /v1/sponsors//reports/{kind}.
    if (!sponsorId) return
    setProblem(null)
    setTaking(kind)
    report.mutate(
      {
        kind,
        from: fromDate,
        to: toDate,
        period: !fromDate && !toDate ? `${ymOffset(0)}-01` : undefined,
      },
      {
        onSuccess: ({ filename, csv }) => {
          const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
          const link = document.createElement('a')
          link.href = url
          link.download = filename
          link.click()
          URL.revokeObjectURL(url)
        },
        onError: (e) =>
          setProblem(friendly(e, 'That report could not be produced.')),
        onSettled: () => setTaking(null),
      },
    )
  }

  return (
    <>
      <PageTitle>Reports</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 680 }}>
        Collections trajectory, batch pipeline, exception resolution, benefit funnel, and audit exports
        {dash ? ` · ${dash.sponsor.name}` : ''}.
      </PageSub>

      <Panel pad={14} style={{ marginTop: 18 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Kicker size={9.5} style={{ marginRight: 4 }}>DATE RANGE</Kicker>
            {PRESETS.map((p) => {
              const on = preset === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  className="chip"
                  onClick={() => applyPreset(p.id)}
                  style={{
                    padding: '7px 12px',
                    borderRadius: 999,
                    border: `1.5px solid ${on ? C.g : C.line3}`,
                    background: on ? C.gTint : C.white,
                    color: on ? C.gd : C.ink,
                    fontSize: 12.5,
                    fontWeight: on ? 600 : 500,
                  }}
                >
                  {p.label}
                </button>
              )
            })}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <label htmlFor="report-from-month" style={{ fontSize: 12, fontWeight: 600, color: C.mut }}>
                From
              </label>
              <input
                id="report-from-month"
                type="month"
                value={fromMonth}
                max={toMonth || undefined}
                onChange={(e) => {
                  setPreset('custom')
                  setFromMonth(e.target.value)
                }}
                style={{
                  height: 36,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: `1px solid ${C.line3}`,
                  background: C.white,
                  fontSize: 12.5,
                  color: C.ink,
                }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <label htmlFor="report-to-month" style={{ fontSize: 12, fontWeight: 600, color: C.mut }}>
                To
              </label>
              <input
                id="report-to-month"
                type="month"
                value={toMonth}
                min={fromMonth || undefined}
                onChange={(e) => {
                  setPreset('custom')
                  setToMonth(e.target.value)
                }}
                style={{
                  height: 36,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: `1px solid ${C.line3}`,
                  background: C.white,
                  fontSize: 12.5,
                  color: C.ink,
                }}
              />
            </div>

            {isBackOffice && sponsors.length > 1 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label htmlFor="reports-mda-select" style={{ fontSize: 12, fontWeight: 600, color: C.mut }}>
                  MDA
                </label>
                <select
                  id="reports-mda-select"
                  value={sponsorId}
                  onChange={(e) => selectSponsor(e.target.value)}
                  style={{
                    height: 36,
                    padding: '0 10px',
                    borderRadius: 8,
                    border: `1px solid ${C.line3}`,
                    background: C.white,
                    fontSize: 12.5,
                    fontWeight: 600,
                    color: C.ink,
                  }}
                >
                  {sponsors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.tag})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      </Panel>

      {problem && (
        <div
          role="alert"
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '11px 12px',
            border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
          }}
        >
          <Icon name="ph-fill ph-warning-circle" size={16} color={C.clay} />
          <span style={{ fontSize: 12.5, lineHeight: 1.45, color: C.clayInk }}>{problem}</span>
        </div>
      )}

      {/* Analytics bento: distinct visualizations across the selected [from, to] range */}
      <Kicker size={9.5} style={{ marginTop: 22 }}>
        ANALYTICS OVERVIEW · {rangeSummary.toUpperCase()}
      </Kicker>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 9 }}>
        <MonthlyContributionsChart sponsorId={sponsorId} from={fromDate} to={toDate} />
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
            gap: 12,
            alignItems: 'stretch',
          }}
        >
          <BatchStatusChart sponsorId={sponsorId} from={fromDate} to={toDate} />
          <ExceptionsByKindChart sponsorId={sponsorId} from={fromDate} to={toDate} />
          <BenefitCasesByStatusChart scope="sponsor" sponsorId={sponsorId} />
        </div>
        {isBackOffice && (
          <MdaComparisonChart activeSponsorId={sponsorId} onSelectSponsor={selectSponsor} />
        )}
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>
        AUDIT EXPORTS · {rangeSummary.toUpperCase()}
      </Kicker>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 268px), 1fr))',
          gap: 10,
          marginTop: 9,
        }}
      >
        {REPORTS.map((rp) => {
          const skin = tone(rp.tone)
          return (
            <div
              key={rp.title}
              style={{
                display: 'flex', flexDirection: 'column', padding: 17,
                border: `1px solid ${rp.tone === 'neutral' ? C.line : skin.bc}`,
                borderRadius: 12, background: C.white,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <Icon name={rp.icon} size={19} color={rp.tone === 'clay' ? C.clay : C.g} />
                <div style={{ flex: 1, fontSize: 14.5, fontWeight: 700 }}>{rp.title}</div>
              </div>
              <div style={{ flex: 1, fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 7 }}>{rp.sub}</div>
              <div style={{ display: 'flex', gap: 7, marginTop: 13, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-label={`Download CSV for ${rp.title}`}
                  style={{ flex: 1, minWidth: 96, height: 40, padding: '0 13px', fontSize: 13, gap: 6 }}
                  disabled={taking !== null || sponsorId === ''}
                  title={
                    sponsorId === ''
                      ? 'Still loading this MDA — the export is ready once its details arrive.'
                      : undefined
                  }
                  onClick={() => take(rp.kind)}
                >
                  <Icon name="ph ph-download-simple" size={15} color={C.ink} />
                  {taking === rp.kind ? 'Taking…' : 'Download CSV'}
                </button>
              </div>
            </div>
          )
        })}
      </div>

    </>
  )
}
