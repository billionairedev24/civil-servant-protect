import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { MonthlyContributionsChart } from '../../../components/charts'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { usePayrollBatches, useAttention, useRemittances, useRoster, useSponsorDashboard } from '../../../api/queries'
import { NotLive, dayFirst, monthName, naira, periodLabel, titleCase, useLive } from '../../../api/live'
import { useAuth } from '../../../api/auth'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import { attentionCardItem } from '../attention'
import type { ConsoleScreen } from '../nav'
import { SchemeDashboardView } from './SchemeDashboard'

/**
 * The console's home screen.
 *
 * CSP back-office staff can switch between the All-MDAs scheme overview
 * and their currently selected MDA's deduction cycle. An MDA-pinned officer
 * sees their own MDA directly.
 */
export function ConsoleDashboard() {
  const { session } = useAuth()
  const { isBackOffice, sponsors } = useConsole()
  // Back-office staff work across ministries (D1b), so home defaults to the
  // all-ministries view with the "Needs your decision" card on top (D6).
  // A sponsor-scoped officer has one ministry and lands on its workspace.
  const [viewMode, setViewMode] = useState<'mda' | 'scheme'>(() =>
    session?.sponsorId == null ? 'scheme' : 'mda',
  )

  return (
    <>
      <NeedsYourDecisionCard />
      {isBackOffice && viewMode === 'scheme' ? (
        <>
          <ScopeSwitch mode={viewMode} setMode={setViewMode} count={sponsors.length} />
          <SchemeDashboardView onPickMda={() => setViewMode('mda')} />
        </>
      ) : (
        <>
          {isBackOffice && (
            <ScopeSwitch mode={viewMode} setMode={setViewMode} count={sponsors.length} />
          )}
          <SponsorDashboardView />
        </>
      )}
    </>
  )
}

/**
 * "Needs your decision" — the scheme-wide card at the top of every
 * officer's home screen (workflow proposal, change 1).
 *
 * It lists only items needing this officer, across all ministries they work
 * on — never only the working MDA. Each item names the ministry, the month,
 * the amount, and who built or proposed it, and its button opens the right
 * screen with the right ministry already selected. A viewer gets the same
 * list read-only — what is waiting, and on whom — with no buttons at all.
 * When nothing needs the officer, it says so in plain words, and never
 * offers a next step that does not exist.
 */
function NeedsYourDecisionCard() {
  const { data: attention, failed } = useLive(useAttention())
  const { selectSponsor, go } = useConsole()
  if (!attention) {
    if (!failed) return null
    return (
      <div style={{ fontSize: 12.5, color: C.faint, marginBottom: 14 }}>
        Could not load what needs your decision — open the screens to check.
      </div>
    )
  }

  return (
    <div style={{ marginBottom: 18 }}>
      <Kicker size={9.5}>
        {attention.readOnly ? 'WHAT IS WAITING, AND ON WHOM' : 'NEEDS YOUR DECISION'}
      </Kicker>
      <Panel pad={16} style={{ marginTop: 9 }}>
        {attention.items.length === 0 ? (
          <div style={{ fontSize: 13.5, color: C.mut }}>Nothing needs your decision right now.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
            {attention.items.map((item, i) => {
              const text = attentionCardItem(item)
              const key = `${item.kind}-${item.ref ?? ''}-${item.sponsorId ?? ''}-${item.payrollMonth ?? ''}-${i}`
              const open = () => {
                if (!item.target) return
                if (item.sponsorId) selectSponsor(item.sponsorId)
                go(item.target as ConsoleScreen)
              }
              const body = (
                <>
                  <Icon
                    name={text.action ? 'ph-fill ph-arrow-circle-right' : 'ph ph-eye'}
                    size={20}
                    color={text.action ? C.g : C.faint}
                  />
                  <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{text.title}</span>
                    {text.sub && (
                      <span style={{ display: 'block', fontSize: 12, lineHeight: 1.4, color: C.mut, marginTop: 2 }}>
                        {text.sub}
                      </span>
                    )}
                  </span>
                  {text.action && (
                    <span style={{ flex: 'none', fontSize: 12.5, fontWeight: 700, color: C.g }}>
                      {text.action}
                    </span>
                  )}
                </>
              )
              return text.action ? (
                <button
                  key={key}
                  type="button"
                  className="pick"
                  onClick={open}
                  style={{ gap: 12, padding: '14px 15px', border: `1px solid ${C.gBorder}`, background: C.white }}
                >
                  {body}
                </button>
              ) : (
                <div
                  key={key}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                    padding: '14px 15px', border: `1px solid ${C.line}`, borderRadius: 12,
                    background: C.white, textAlign: 'left',
                  }}
                >
                  {body}
                </div>
              )
            })}
          </div>
        )}
      </Panel>
    </div>
  )
}

function ScopeSwitch({
  mode,
  setMode,
  count,
}: {
  mode: 'mda' | 'scheme'
  setMode: (next: 'mda' | 'scheme') => void
  count: number
}) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
      {[
        { id: 'mda' as const, label: 'Selected MDA workspace', icon: 'ph ph-buildings' },
        { id: 'scheme' as const, label: `All MDAs overview (${count || 'scheme'})`, icon: 'ph ph-globe-hemisphere-west' },
      ].map((tab) => {
        const on = mode === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            className="chip"
            onClick={() => setMode(tab.id)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '8px 13px', borderRadius: 999,
              border: `1.5px solid ${on ? C.g : C.line3}`,
              background: on ? C.gTint : C.white,
              color: on ? C.gd : C.ink,
              fontSize: 12.5, fontWeight: on ? 600 : 500, cursor: 'pointer',
            }}
          >
            <Icon name={tab.icon} size={14} color={on ? C.g : C.faint} />
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

function SponsorDashboardView() {
  const { profile, late, activeSponsorId, go } = useConsole()
  const { can } = useAuth()
  const { data: dash, failed } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  /* The roster, for the starters task below: who is invited and not yet
     enrolled, and who declined. Read at a 200 limit, not the usual 50 — the
     task counts people, and a page of fifty would undercount a sponsor whose
     starters are not all on the first page. The counts are the roster's own
     `status` field, so an invited member is one the server says is invited. */
  const { data: roster } = useLive(useRoster(dash?.sponsor.id ?? '', '', 200))
  /*
   * The month's batches, for the next step below: the step follows the
   * batch through its whole life — draft, authorised, submitted, remitted,
   * reconciled — not only the draft stage. Read only for the two roles that
   * work a batch; a viewer has no next step here, and the read is not fired
   * for them.
   */
  const canWorkBatch = can('BATCH_BUILD') || can('BATCH_AUTHORISE')
  const { data: batchList } = useLive(
    usePayrollBatches(dash?.sponsor.id ?? '', {}, canWorkBatch),
  )
  /*
   * The money, from the same read Money uses: what actually arrived for
   * this cycle, and how many members it credited. The dashboard used to
   * derive "returned" from exception counts — (scheduled − exceptions) /
   * scheduled — which disagreed with Money's received / scheduled by the
   * unmatched row, whose money arrived in full but counted as "not
   * returned". One source for both screens, or the two screens disagree.
   */
  const { data: remit } = useLive(useRemittances(dash?.sponsor.id ?? '', { limit: 1 }))
  const monthRemit = remit?.remittances.find((r) => r.period === dash?.cycle?.period)
    ?? remit?.remittances[0]
  if (!dash) {
    return (
      <>
        <PageTitle>Deduction cycle</PageTitle>
        {failed ? <NotLive what="This cycle" /> : <PageSub>Loading…</PageSub>}
      </>
    )
  }

  /*
   * Whether the return file has arrived, from the record: a cycle carries
   * `returnedAt` once the file is in. The `late` harness flag only exists
   * so the overdue story can be shown without waiting a month for it, and
   * it may only declare a file overdue when no return is recorded — with a
   * return on record, the month is reconciling however the URL reads. The
   * cycle_state enum has no overdue value, so a state check here would be
   * dead.
   */
  const hasReturn = dash.cycle?.returnedAt != null
  const overdue = late && !hasReturn
  const cycleState = overdue ? 'File overdue' : dashboardCycleState(dash.cycle?.state)
  const cycleSkin = overdue
    ? tone('clay')
    : dash.cycle?.state === 'closed'
      ? tone('green')
      : tone('ochre')
  const exceptions = String(dash.exceptions.open)

  /*
   * Your next step, by role — the first screen shows what this officer
   * actually does, not the same generic page for everyone. The step follows
   * the batch for the month on screen through its whole life, so once a
   * batch exists for a ministry and month, nobody is ever told to build
   * another one for that month: a draft waits for its checker, an authorised
   * batch waits to be sent, a submitted one waits for the return file, a
   * remitted one waits to be reconciled, and a reconciled one waits for its
   * exceptions to clear — or, with none open, for the month to be closed.
   * A viewer has no next step: the status cards below are the whole of their
   * view, and a button that led nowhere they may go would be the old dead
   * end again.
   */
  const batch = (batchList?.batches ?? []).find((b) => b.payrollMonth === dash.cycle?.period)
  const nextStep =
    batch?.status === 'draft' && can('BATCH_AUTHORISE')
      ? {
          title: `Batch for ${periodLabel(batch.payrollMonth)} waiting for authorisation`,
          sub: 'You are the checker — a maker built this, and only a different approver can sign it off.',
          action: 'Authorise the batch',
          to: 'upload' as const,
        }
      : batch?.status === 'draft' && can('BATCH_BUILD')
        ? {
            title: `Draft batch for ${periodLabel(batch.payrollMonth)} is waiting for an approver`,
            sub: 'Built and waiting. The checker cannot be the person who built it.',
            action: 'Open the batch panel',
            to: 'upload' as const,
          }
        : batch?.status === 'authorised' && can('BATCH_BUILD')
          ? {
              title: `Authorised batch for ${periodLabel(batch.payrollMonth)} is ready to send`,
              sub: 'Authorised and waiting. Next: send the deduction instruction to IPPIS.',
              action: 'Send the deduction instruction',
              to: 'upload' as const,
            }
          : batch?.status === 'submitted'
            ? {
                title: 'Sent to IPPIS — waiting for the return file',
                sub: `The ${periodLabel(batch.payrollMonth)} instruction is with IPPIS. The return file arrives on its own; the manual upload lives on Remittances.`,
                action: 'Open Remittances',
                to: 'remit' as const,
              }
            : batch?.status === 'remitted'
              ? {
                  title: 'Return file received — ready to reconcile',
                  sub: `The ${periodLabel(batch.payrollMonth)} return is in. Reconcile the batch to account for every line.`,
                  action: 'Open the batch panel',
                  to: 'upload' as const,
                }
              : batch?.status === 'reconciled' && dash.exceptions.open > 0
                ? {
                    title: `Reconciled — ${dash.exceptions.open} exceptions to clear`,
                    sub: 'Every line is accounted for. Clear the exceptions before the month can close.',
                    action: 'Open reconciliation',
                    to: 'recon' as const,
                  }
                : batch?.status === 'reconciled' && can('CYCLE_CLOSE')
                  ? {
                      title: `${periodLabel(batch.payrollMonth)} reconciled — ready to finish and close`,
                      sub: 'No exceptions are open. Finishing the month tells every member their contribution cleared.',
                      action: 'Open reconciliation',
                      to: 'recon' as const,
                    }
                  : !batch && can('BATCH_BUILD')
                    ? {
                        title: 'Build this month’s batch',
                        sub: 'From the mandate register — one batch per MDA per month, built once.',
                        action: 'Build the batch',
                        to: 'upload' as const,
                      }
                    : can('MEMBERS_MANAGE')
                      ? {
                          title: 'New starters to enrol',
                          sub: 'Workers who were invited and have not joined yet — enrol them with HR assistance.',
                          action: 'Add or remove members',
                          to: 'members' as const,
                        }
                      : null

  const scheduled = dash.cycle?.scheduledCount ?? 0
  /*
   * Of what was scheduled, how much money came back — from the remittance,
   * the same read Money shows, not from exception counts. Counting rows
   * said 91.3% where the money said 91.9%: the unmatched row's money
   * arrived in full, so counting it as "not returned" was wrong. Before
   * the file arrives there is no percentage to show.
   */
  const returnedPct =
    !hasReturn || monthRemit == null || monthRemit.scheduledMinor === 0
      ? '—'
      : `${((monthRemit.receivedMinor / monthRemit.scheduledMinor) * 100).toFixed(1)}%`

  const stats = [
    {
      v: dash.roster.members.toLocaleString('en-NG'),
      k: 'Members on this sponsor', tag: 'ROSTER', icon: 'ph ph-users-three', alert: false,
    },
    { v: millions(dash.cycle?.scheduledMinor), k: `Scheduled for ${monthName(dash.cycle?.period)}`, tag: 'SCHEDULED', icon: 'ph ph-arrow-up-right', alert: false },
    {
      v: hasReturn ? returnedPct : '—',
      k: hasReturn ? `Returned in the ${monthName(dash.cycle?.period)} file` : 'No file returned yet',
      tag: 'RETURNED', icon: 'ph ph-file-text', alert: overdue,
    },
    {
      v: overdue ? scheduled.toLocaleString('en-NG') : exceptions,
      k: overdue ? 'Members waiting on the file' : 'Exceptions to clear',
      tag: 'EXCEPTIONS', icon: 'ph ph-warning-diamond', alert: true,
    },
  ]

  /* New starters, from the roster's own status field: invited and not yet
     enrolled, and declined — shown separately, never chased, because a
     decline is recorded and the member may join at a later enrolment window.
     The count is over the page fetched above, at a 200 limit so a page of
     fifty cannot undercount the starters. */
  const invitedCount = (roster?.members ?? []).filter((m) => m.status === 'invited').length
  const declinedCount = (roster?.members ?? []).filter((m) => m.status === 'declined').length

  const tasks = [
    {
      title: 'Clear the exceptions queue',
      sub: 'Blocks the next payroll run',
      count: exceptions,
      icon: 'ph ph-git-diff', skin: tone('clay'),
      to: 'recon' as const,
    },
    {
      title: 'Members with no beneficiary',
      sub: 'Chase before annual confirmation',
      count: String(dash.roster.withoutBeneficiary),
      icon: 'ph ph-user-minus', skin: tone('ochre'), to: 'roster' as const,
    },
    // The starters card joins only once the roster has answered — a 0 shown
    // while it loads would be a lie about a queue.
    ...(roster
      ? [
          {
            title: 'New starters to enrol',
            sub:
              `Invited, not yet enrolled` +
              (declinedCount > 0 ? ` · ${declinedCount} declined — recorded, not chased` : '') +
              (roster.members.length >= 200 ? ' · first 200 shown' : ''),
            count: String(invitedCount),
            icon: 'ph ph-user-plus', skin: tone('green'), to: 'roster' as const,
          },
        ]
      : []),
  ]

  /* The cycle is the console's spine: a file goes out, it sits on someone's
     desk for most of a month, a return file comes back, and only then can
     anything be reconciled. */
  const sent = dayFirst(dash.cycle?.sentAt)
  const returned = dayFirst(dash.cycle?.returnedAt)
  const scheduledLine = `${scheduled.toLocaleString('en-NG')} members · ${naira(dash.cycle?.scheduledMinor)}`

  const cycle = [
    { title: 'Schedule sent', sub: scheduledLine, when: sent, done: true },
    {
      title: `With ${profile.destShort}`,
      sub: 'No API — the file sits on a desk for the month',
      when: hasReturn ? `${sent}–${returned}` : `since ${sent}`,
      done: true,
    },
    {
      title: overdue ? 'Return file overdue' : hasReturn ? 'Return file received' : 'Return file not received yet',
      sub: overdue
        ? 'Chased twice · nothing back'
        : hasReturn
          ? monthRemit
            ? `${monthRemit.creditedCount.toLocaleString('en-NG')} deductions · ${dash.exceptions.byKind.unmatched ?? 0} with no matching member`
            : 'Counting what arrived…'
          : 'Waiting for IPPIS to send the return file',
      when: overdue ? 'overdue' : hasReturn ? returned : 'pending',
      done: hasReturn && !overdue,
    },
    {
      title: 'Reconciled and members told',
      sub: overdue
        ? 'Cannot start until the file arrives'
        : hasReturn
          ? `Blocked until the ${dash.exceptions.open} exceptions are cleared`
          : 'Cannot start until the return file arrives',
      when: 'pending', done: false,
    },
  ]

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <PageTitle>
            {dash.sponsor.name} · {monthName(dash.cycle?.period)}
          </PageTitle>
          <PageSub style={{ lineHeight: 1.5 }}>
            {dash.sponsor.railCode} · Schedule sent {dayFirst(dash.cycle?.sentAt)} · return file{' '}
            {hasReturn ? `received ${dayFirst(dash.cycle?.returnedAt)}` : 'still outstanding'}
          </PageSub>
        </div>
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px',
            border: `1px solid ${cycleSkin.bc}`, borderRadius: 10, background: cycleSkin.bg,
          }}
        >
          <Icon name={overdue ? 'ph-fill ph-warning-circle' : dash.cycle?.state === 'closed' ? 'ph-fill ph-check-circle' : 'ph-fill ph-circle-notch'} size={17} color={cycleSkin.ic} />
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: cycleSkin.fg }}>{cycleState}</div>
            <Mono size={10} color={C.faint}>{periodLabel(dash.cycle?.period)} CYCLE</Mono>
          </div>
        </div>
      </div>

      {failed && <NotLive what="This cycle" />}

      {nextStep && (
        <div
          style={{
            display: 'flex', alignItems: 'center', gap: 12, marginTop: 18,
            padding: '13px 15px', border: `1px solid ${C.gBorder}`, borderRadius: 12,
            background: C.gTint, flexWrap: 'wrap',
          }}
        >
          <Icon name="ph-fill ph-arrow-circle-right" size={19} color={C.g} style={{ flex: 'none' }} />
          <div style={{ flex: 1, minWidth: 200 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: C.gd }}>{nextStep.title}</div>
            <div style={{ fontSize: 12.5, lineHeight: 1.45, color: C.mut, marginTop: 2 }}>{nextStep.sub}</div>
          </div>
          <button
            type="button"
            className="btn btn-md btn-primary"
            style={{ height: 44, padding: '0 18px', gap: 7 }}
            onClick={() => go(nextStep.to)}
          >
            {nextStep.action}
          </button>
        </div>
      )}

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

      {/* Contributions by month — the chart owns its role gate, so a role
          without SPONSOR_READ sees nothing here and no query fires. */}
      <div style={{ marginTop: 20 }}>
        <MonthlyContributionsChart sponsorId={dash.sponsor.id} />
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>NEEDS YOU THIS WEEK</Kicker>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(250px,1fr))', gap: 9, marginTop: 9 }}>
        {tasks.map((task) => (
          <button
            key={task.title}
            type="button"
            className="pick"
            onClick={() => go(task.to)}
            style={{ gap: 12, padding: '14px 15px', border: `1px solid ${task.skin.bc}`, background: C.white }}
          >
            <Icon name={task.icon} size={20} color={task.skin.ic} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>{task.title}</span>
              <span style={{ display: 'block', fontSize: 12, lineHeight: 1.4, color: C.mut, marginTop: 2 }}>{task.sub}</span>
            </span>
            <span style={{ flex: 'none', fontSize: 17, fontWeight: 700, color: task.skin.ic }}>{task.count}</span>
          </button>
        ))}
      </div>

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))',
          gap: 14, marginTop: 26, alignItems: 'start',
        }}
      >
        <div>
          <Kicker size={9.5}>DEDUCTION CYCLE · {monthName(dash.cycle?.period).toUpperCase()}</Kicker>
          <Panel pad={16} style={{ marginTop: 9 }}>
            {cycle.map((c, i) => {
              const last = i === cycle.length - 1
              return (
                <div key={c.title} style={{ display: 'grid', gridTemplateColumns: '24px 1fr auto', gap: 11, alignItems: 'start' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', height: '100%' }}>
                    <Icon
                      name={c.done ? 'ph-fill ph-check-circle' : 'ph-fill ph-circle-notch'}
                      size={19}
                      color={c.done ? C.g : C.ochre}
                    />
                    <div
                      style={{
                        width: 2, flex: 1, minHeight: last ? 0 : 12, borderRadius: 1,
                        background: last ? 'transparent' : C.gBorder,
                      }}
                    />
                  </div>
                  <div style={{ paddingBottom: last ? 12 : 18 }}>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>{c.title}</div>
                    <div style={{ fontSize: 12.5, lineHeight: 1.45, color: C.faint, marginTop: 2 }}>{c.sub}</div>
                  </div>
                  <Mono size={11} color={C.faint} style={{ whiteSpace: 'nowrap' }}>{c.when}</Mono>
                </div>
              )
            })}

            <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              {/* The primary takes the slack rather than splitting the row
                  evenly — "Open reconciliation" does not survive an equal
                  split at this column width, and the labels must not clip. */}
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                style={{ flex: '0 1 auto', gap: 7 }}
                onClick={() => go('remit')}
              >
                <Icon name="ph ph-receipt" size={16} />
                Remittances
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ flex: '1 1 auto', minWidth: 'fit-content', gap: 7 }}
                onClick={() => go('recon')}
              >
                <Icon name="ph ph-git-diff" size={16} />
                Open reconciliation
              </button>
            </div>
            <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 11 }}>
              {'A federal MDA sends this to the IPPIS unit. One file, one exceptions queue.'}
            </div>
          </Panel>
        </div>

      </div>
    </>
  )
}

/**
 * The badge, in plain words: the cycle's own state, never a hardcoded
 * label. A cycle that has only been sent is "Schedule sent", not
 * "Reconciling": nothing has been reconciled yet, and no return has
 * arrived to reconcile.
 */
function dashboardCycleState(state: string | undefined): string {
  switch (state) {
    case 'draft':
      return 'Draft'
    case 'sent':
      return 'Schedule sent'
    case 'awaiting_return':
      return 'Waiting for the return file'
    case 'reconciling':
      return 'Reconciling'
    case 'closed':
      return 'Closed'
    default:
      return state ? titleCase(state) : 'No cycle yet'
  }
}

/** "₦21.0m" — the scale a cycle is read at, not the kobo it is stored in. */
function millions(minor: number | null | undefined): string {
  if (minor == null) return '—'
  const naira = minor / 100
  if (naira >= 1_000_000) return `₦${(naira / 1_000_000).toFixed(1)}m`
  if (naira >= 1_000) return `₦${Math.round(naira / 1_000)}k`
  return `₦${Math.round(naira)}`
}
