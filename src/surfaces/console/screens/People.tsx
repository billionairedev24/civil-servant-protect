import { friendly } from '../../../api/problems'
import { useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { Pagination } from '../../../components/Pagination'
import { Sheet } from '../../../components/Sheet'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { tone } from '../data'
import { useConsole } from '../state'
import {
  useAssistedJoining, useLeave, useLeavers, useMemberDetail, useRoster, useSchedule, useSponsorBenefitCases,
  useSponsorDashboard,
} from '../../../api/queries'
import { NotLive, dayFirst, naira, periodLabel, titleCase, useLive } from '../../../api/live'
import { useAuth } from '../../../api/auth'
import { initialsOf } from '../../../api/format'
import type { Enrolled, Leaver, MemberDetail, RosterMember, SponsorBenefitCase } from '../../../api/types'
import { useT } from '../../../i18n'

/**
 * What a member's month looks like, as a row.
 *
 * The collection state is the reason this screen exists — an HR officer opens
 * it to find who was not deducted — so it is the loudest thing on the row after
 * the name. "No beneficiary named" outranks a good payment, because a member
 * who is paying and has nobody nominated is the one whose family will wait a
 * year.
 */
function standingOf(m: RosterMember): {
  label: string
  tone: 'green' | 'ochre' | 'clay'
  icon: string
} {
  /*
   * A leaver outranks everything, including a missing beneficiary.
   *
   * They will not be in the next file and that is not a fault — showing "not
   * deducted" against somebody who retired in August is how an officer spends a
   * morning chasing a payroll office about a person who left.
   */
  if (m.leftOn) {
    return {
      label: m.graceUntil ? `Left · membership until ${dayFirst(m.graceUntil)}` : 'Left the payroll',
      tone: 'ochre',
      icon: 'ph ph-sign-out',
    }
  }
  if (!m.hasBeneficiary) {
    return { label: 'No beneficiary named', tone: 'ochre', icon: 'ph ph-user-minus' }
  }
  switch (m.collectionState) {
    case 'confirmed':
      return { label: 'Paid', tone: 'green', icon: 'ph-fill ph-check-circle' }
    case 'failed':
      return { label: 'Collection failed', tone: 'clay', icon: 'ph ph-warning-circle' }
    case 'expected':
      return { label: 'Not in the last file', tone: 'ochre', icon: 'ph ph-clock-countdown' }
    case 'reversed':
      return { label: 'Reversed', tone: 'clay', icon: 'ph ph-arrow-u-up-left' }
    default:
      // Never collected from at all — enrolled but never deducted, which is a
      // different problem from a missed month and should not read as one.
      return { label: 'Never collected', tone: 'clay', icon: 'ph ph-question' }
  }
}

/**
 * One member's full record, rendered inside the slide-over Sheet.
 */
function MemberDetailSheetBody({
  detail,
  loading,
}: {
  detail: MemberDetail | null
  loading: boolean
}) {
  if (loading || !detail) {
    return (
      <div style={{ padding: '24px 0', color: C.mut, fontSize: 13.5 }}>
        Loading member record…
      </div>
    )
  }

  return (
    <>
      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))',
          gap: 12,
        }}
      >
        <DetailFact label="Grade" value={detail.grade ?? '—'} />
        <DetailFact label="MDA" value={detail.mda} />
        <DetailFact label="Status" value={titleCase(detail.status)} />
        <DetailFact label="Plan" value={titleCase(detail.tier)} />
        <DetailFact label="Member since" value={detail.memberSince ? dayFirst(detail.memberSince) : 'Not enrolled yet'} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 12, marginTop: 18 }}>
        <div style={{ padding: '13px 14px', border: `1px solid ${C.line}`, borderRadius: 11, background: '#FDFDFB' }}>
          <Kicker size={9.5}>CONSENT</Kicker>
          {detail.consent ? (
            <div style={{ fontSize: 13, lineHeight: 1.6, color: C.mut, marginTop: 7 }}>
              {detail.consent.tierId ? `${titleCase(detail.consent.tierId)} plan · ` : ''}
              agreed {dayFirst(detail.consent.consentedAt)}
              <br />
              Method: {detail.consent.method.replace(/_/g, ' ')}
              <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 3, wordBreak: 'break-all' }}>
                {detail.consent.consentRecordId}
              </Mono>
            </div>
          ) : (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
              No consent record yet — this member has not agreed to join.
            </div>
          )}
        </div>
        <div style={{ padding: '13px 14px', border: `1px solid ${C.line}`, borderRadius: 11, background: '#FDFDFB' }}>
          <Kicker size={9.5}>DEDUCTION MANDATE</Kicker>
          {detail.mandate ? (
            <div style={{ fontSize: 13, lineHeight: 1.6, color: C.mut, marginTop: 7 }}>
              {titleCase(detail.mandate.status)} · {naira(detail.mandate.contributionMinor)} a month
              <br />
              From {dayFirst(detail.mandate.effectiveFrom)}
              <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 3, wordBreak: 'break-all' }}>
                {detail.mandate.mandateId}
              </Mono>
            </div>
          ) : (
            <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
              No mandate yet — nothing is deducted from this member's pay.
            </div>
          )}
        </div>
      </div>

      <Kicker size={9.5} style={{ marginTop: 22 }}>RECENT CONTRIBUTIONS</Kicker>
      {detail.contributions.length === 0 ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
          No contributions yet.
        </div>
      ) : (
        <div style={{ marginTop: 6 }}>
          {detail.contributions.map((r) => (
            <div
              key={`${r.period}-${r.railRef ?? ''}`}
              style={{
                display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'baseline',
                padding: '9px 0', borderBottom: `1px solid ${C.line7}`,
              }}
            >
              <span style={{ fontSize: 13.5, fontWeight: 500 }}>
                {periodLabel(r.period)}
                <span style={{ color: C.faint, fontWeight: 400 }}>
                  {' '}· {r.source}{r.railRef ? ` · ${r.railRef}` : ''}
                </span>
              </span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}>
                <Mono size={13}>{naira(r.amountMinor)}</Mono>
                <span style={{ fontSize: 12.5, color: r.status === 'confirmed' ? C.gd : C.ochreInk }}>
                  {titleCase(r.status)}
                </span>
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function DetailFact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Mono size={10} color={C.faint} style={{ letterSpacing: '.1em' }}>{label.toUpperCase()}</Mono>
      <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 3 }}>{value}</div>
    </div>
  )
}

const ROSTER_FILTER_KEYS = ['all', 'paid', 'not_deducted', 'no_beneficiary'] as const

export function ConsoleRoster() {
  const { rfilter, activeSponsorId, set, go } = useConsole()
  const t = useT()
  const { can } = useAuth()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(15)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const filterKey = ROSTER_FILTER_KEYS[rfilter] ?? 'all'
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const sponsorId = dash?.sponsor.id ?? ''
  const { data: roster, failed } = useLive(useRoster(sponsorId, search, pageSize, page, filterKey))
  const detailQuery = useMemberDetail(sponsorId, selectedId)
  const detail = detailQuery.data

  useEffect(() => {
    setPage(0)
    setSelectedId(null)
  }, [activeSponsorId])

  useEffect(() => {
    setPage(0)
  }, [search, rfilter, pageSize])

  if (!roster) {
    return (
      <>
        <PageTitle>Members</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_roster} /> : <PageSub>{t.loading}</PageSub>}
      </>
    )
  }

  const counts = roster.counts
  const shown = roster.members
  const totalMatching = roster.total ?? counts.all
  const selectedIndex = selectedId ? shown.findIndex((m) => m.id === selectedId) : -1
  const selectedSummary = selectedIndex >= 0 ? shown[selectedIndex] : null
  const filters: [string, string][] = [
    ['All', counts.all.toLocaleString('en-NG')],
    ['Paid', counts.paid.toLocaleString('en-NG')],
    ['Not deducted', counts.notDeducted.toLocaleString('en-NG')],
    ['No beneficiary', counts.noBeneficiary.toLocaleString('en-NG')],
  ]

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <PageTitle>Members · {dash?.sponsor.name ?? 'Roster'}</PageTitle>
          <PageSub style={{ lineHeight: 1.5 }}>
            {counts.all.toLocaleString('en-NG')} on {dash?.sponsor.shortName ?? 'this MDA'} ·{' '}
            {counts.noBeneficiary.toLocaleString('en-NG')} with no beneficiary named ·{' '}
            {counts.notDeducted.toLocaleString('en-NG')} not deducted in the last cycle
          </PageSub>
        </div>
        {can('MEMBERS_MANAGE') && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            style={{ height: 44, padding: '0 18px', gap: 7 }}
            onClick={() => go('members')}
          >
            <Icon name="ph ph-user-plus" size={16} />
            Add members
          </button>
        )}
      </div>

      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 9, marginTop: 18, padding: '0 14px',
          height: 48, border: `1px solid ${C.line3}`, borderRadius: 999, background: C.white,
        }}
      >
        <Icon name="ph ph-magnifying-glass" size={17} color={C.faint} />
        <input
          type="text"
          aria-label="Search members"
          placeholder="Name, service number or CSP-ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ flex: 1, minWidth: 0, border: 0, background: 'transparent', fontSize: 14, color: C.ink, outline: 'none' }}
        />
        <Mono size={11} color={C.faint}>
          {totalMatching.toLocaleString('en-NG')} matching
        </Mono>
      </div>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
        {filters.map(([label, n], i) => {
          const on = rfilter === i
          return (
            <button
              key={label}
              type="button"
              className="chip"
              onClick={() => set({ rfilter: i })}
              style={{
                padding: '8px 13px', borderRadius: 999,
                border: `1.5px solid ${on ? C.g : C.line3}`,
                background: on ? C.gTint : C.white,
                color: on ? C.gd : C.ink,
                fontSize: 12.5, fontWeight: on ? 600 : 500,
              }}
            >
              {label}
              <Mono size={11} color={on ? C.g : C.faint}>{n}</Mono>
            </button>
          )
        })}
      </div>

      {failed && <NotLive what={t.sh_notlive_what_roster} />}

      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 7 }}>
        {shown.map((m) => {
          const standing = standingOf(m)
          const skin = tone(standing.tone)
          const active = selectedId === m.id
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setSelectedId(m.id)}
              aria-expanded={active}
              aria-label={`Open member record for ${m.name}`}
              style={{
                display: 'flex', alignItems: 'center', gap: 13, padding: '13px 15px',
                border: active ? `1.5px solid ${C.g}` : `1px solid ${C.line}`,
                borderRadius: 11,
                background: active ? C.gTint : C.white,
                flexWrap: 'wrap',
                width: '100%',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <div
                style={{
                  flex: 'none', width: 32, height: 32, borderRadius: '50%', background: skin.bg,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 700, color: skin.fg,
                }}
              >
                {initialsOf(m.name)}
              </div>
              <div style={{ flex: 1, minWidth: 160 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: C.ink }}>{m.name}</div>
                <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                  {m.cspId ? `CSP ${m.cspId}` : titleCase(m.status)}
                  {m.serviceNo ? ` · SVC ${m.serviceNo}` : ''}
                </Mono>
              </div>
              <div style={{ flex: 'none', minWidth: 88 }}>
                <div style={{ fontSize: 12.5, fontWeight: 500, color: C.ink }}>{titleCase(m.tier)}</div>
                <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                  {m.grade ?? '—'}
                </Mono>
              </div>
              <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, minWidth: 150 }}>
                <Icon name={standing.icon} size={14} color={skin.ic} />
                <span style={{ fontSize: 12.5, fontWeight: 500, color: skin.ic }}>{standing.label}</span>
              </div>
              <span
                style={{
                  flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 4,
                  fontSize: 12, fontWeight: 600, color: active ? C.gd : C.mut,
                }}
              >
                View
                <Icon name="ph ph-caret-right" size={14} color={active ? C.g : C.faint} />
              </span>
            </button>
          )
        })}
      </div>

      <Pagination
        page={page}
        pageSize={pageSize}
        total={totalMatching}
        noun="members"
        onPageChange={(next) => {
          setPage(next)
          setSelectedId(null)
        }}
        onPageSizeChange={(nextSize) => {
          setPageSize(nextSize)
          setPage(0)
          setSelectedId(null)
        }}
      />

      <Sheet
        open={selectedId !== null}
        onClose={() => setSelectedId(null)}
        kicker="MEMBER RECORD"
        title={detail?.name ?? selectedSummary?.name ?? 'Member record'}
        subtitle={
          detail
            ? `${detail.cspId ? `CSP ${detail.cspId}` : titleCase(detail.status)}${detail.serviceNo ? ` · SVC ${detail.serviceNo}` : ''}`
            : selectedSummary
              ? `${selectedSummary.cspId ? `CSP ${selectedSummary.cspId}` : titleCase(selectedSummary.status)}${selectedSummary.serviceNo ? ` · SVC ${selectedSummary.serviceNo}` : ''}`
              : undefined
        }
        positionLabel={
          selectedIndex >= 0
            ? `Record ${page * pageSize + selectedIndex + 1} of ${totalMatching.toLocaleString('en-NG')}`
            : undefined
        }
        onPrev={selectedIndex > 0 ? () => setSelectedId(shown[selectedIndex - 1].id) : undefined}
        onNext={selectedIndex >= 0 && selectedIndex < shown.length - 1 ? () => setSelectedId(shown[selectedIndex + 1].id) : undefined}
      >
        <MemberDetailSheetBody
          detail={detail ?? null}
          loading={detailQuery.isFetching && !detail}
        />
      </Sheet>
    </>
  )
}

/** Empty, and what the form goes back to once somebody is enrolled. */
const BLANK = { nin: '', serviceNo: '' }

/**
 * Why somebody came off the payroll.
 *
 * Four, and no fifth. Death is not on this list and must not be added to it:
 * that is a benefit case, with a benefit officer, and recording it as a reason
 * for leaving a payroll would let an officer close the record of somebody
 * whose family is owed five million naira. The server refuses it too.
 */
const LEAVE_REASONS = [
  { code: 'retired', label: 'Retired' },
  { code: 'transferred', label: 'Transferred' },
  { code: 'resigned', label: 'Resigned' },
  { code: 'dismissed', label: 'Dismissed' },
] as const satisfies readonly { code: Leaver['reason']; label: string }[]

/** Green for the ones who keep membership easily, clay for the one who may not. */
function reasonTone(reason: Leaver['reason']) {
  return tone(reason === 'retired' ? 'green' : reason === 'dismissed' ? 'clay' : 'ochre')
}

/**
 * Add and remove. The important half is removal: taking someone off the
 * schedule stops the deduction, it does not end their membership.
 *
 * <p>Adding here is HR-assisted joining (§4.3), and only that: the officer
 * verifies one worker in person, with documents, and their agreement is
 * recorded as assisted consent with the officer's name on it. The worker must
 * already be on the invited roster — the officer gives the NIN or the service
 * number, not the name and date of birth, because those already exist on the
 * record. Most workers join themselves, on their own phone, with a code to the
 * number on that record; this screen is for the ones who cannot.
 */
export function ConsoleMembers() {
  const { tier, activeSponsorId, set, go } = useConsole()
  const { can } = useAuth()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: schedule } = useLive(useSchedule())

  const [form, setForm] = useState(BLANK)
  const [problem, setProblem] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [reason, setReason] = useState<Leaver['reason']>('retired')
  const [lastDay, setLastDay] = useState('')
  const [leaveProblem, setLeaveProblem] = useState<string | null>(null)

  const enrol = useAssistedJoining(dash?.sponsor.id ?? '')
  const leave = useLeave(dash?.sponsor.id ?? '')

  /*
   * The search goes to the server, because the person being removed is as
   * likely to be on page eighty of the roster as on page one. One match and one
   * only: "take this person off the payroll" is not a thing to do to whoever
   * happened to sort first.
   */
  const { data: roster } = useLive(useRoster(dash?.sponsor.id ?? '',  search.length > 1 ? search : ''))
  const matches = search.length > 1 ? (roster?.members ?? []).filter((m) => !m.leftOn) : []
  const found = matches.length === 1 ? matches[0] : null

  const { data: left } = useLive(useLeavers(dash?.sponsor.id ?? ''))
  const leavers = left?.leavers ?? []

  /*
   * The same string the server's @PreAuthorize names. An officer who cannot
   * enrol should see the screen and not the button that will be refused.
   *
   * A POST fired before the dashboard loads would try to enrol somebody
   * onto a sponsor that does not exist yet — the one request on this screen
   * where being briefly wrong creates a person.
   */
  // The sponsor id comes from the dashboard: until it has loaded there is
  // no sponsor to enrol onto, so the button stays off.
  const mayEnrol = can('MEMBERS_MANAGE') && !!dash

  const field = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }))

  /*
   * One worker, verified in person. The NIN or the service number is enough —
   * the record already exists on the invited roster, and the server matches on
   * it. The NIN goes up as typed: eleven digits, or a sixteen-character vNIN
   * token. Nothing else is collected here, because nothing else is needed.
   */
  const assistOne = () => {
    if (!mayEnrol || enrol.isPending) return
    const nin = form.nin.trim()
    const serviceNo = form.serviceNo.trim()
    if (nin === '' && serviceNo === '') return
    const tierCode = schedule?.tiers[tier]?.code
    if (!tierCode) return
    setProblem(null)
    enrol.mutate(
      {
        ...(nin !== '' ? { nin } : {}),
        ...(serviceNo !== '' ? { serviceNo } : {}),
        tier: tierCode,
      },
      {
        // Cleared on success, and the NIN with it: this screen holds L3 data for
        // as long as somebody is typing it and no longer.
        onSuccess: () => setForm(BLANK),
        onError: (e) => setProblem(friendly(e, 'That did not work.')),
      },
    )
  }

  const removeOne = () => {
    if (!found || !mayEnrol || !lastDay || leave.isPending) return
    setLeaveProblem(null)
    leave.mutate(
      { memberId: found.id, reason, lastDay },
      {
        onSuccess: () => {
          // Cleared, so the next removal starts from nothing. The date is not:
          // a batch of retirements usually shares one last payday.
          setSearch('')
        },
        onError: (e) =>
          setLeaveProblem(friendly(e, 'That could not be recorded.')),
      },
    )
  }

  const complete = form.nin.trim() !== '' || form.serviceNo.trim() !== ''

  return (
    <>
      <button type="button" className="btn-back" onClick={() => go('roster')} style={{ padding: '2px 0 10px' }}>
        <Icon name="ph ph-arrow-left" size={16} />
        Members
      </button>

      <PageTitle>Add and remove members</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        Changes here take effect on the next schedule, not today. Anyone added after the payroll cut-off starts on the
        following month.
      </PageSub>

      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(292px,1fr))',
          gap: 14, marginTop: 20, alignItems: 'start',
        }}
      >
        <div style={{ padding: 18, border: `1px solid ${C.gBorder}`, borderRadius: 12, background: C.white }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="ph ph-user-plus" size={18} color={C.g} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Enrol with HR assistance</div>
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
            For a worker who cannot join on their own phone — no number on the record, or they need
            help in person. You verify them with documents; their agreement is recorded as
            assisted consent, with your name on it. They must already be on the invited roster.
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 11, marginTop: 16 }}>
            {/* A <label> rather than a <div>: the mono caption above each box
                is the field's only name, and a placeholder is not one. */}
            <Field
              label="NIN"
              placeholder="11 digits"
              value={form.nin}
              onChange={field('nin')}
              /* Never filled from the browser's saved data and never offered
                 to it. A NIN is the one field on this screen the server will
                 not store in the clear, and autofill is a copy of it kept
                 somewhere nobody decided to keep it. */
              autoComplete="off"
              note="11 digits, or a 16-character vNIN token. Checked against the roster before anyone is enrolled."
            />
            <Field
              label="SERVICE / IPPIS NUMBER"
              placeholder="4471208"
              value={form.serviceNo}
              onChange={field('serviceNo')}
              note="Either the NIN or the service number is enough."
            />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <Mono size={10} color={C.faint} style={{ letterSpacing: '.1em' }}>STARTING PLAN</Mono>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {(schedule?.tiers ?? []).map((plan, i) => {
                  const on = tier === i
                  return (
                    <button
                      key={plan.code}
                      type="button"
                      onClick={() => set({ tier: i })}
                      style={{
                        flex: 1, minWidth: 66, padding: '9px 8px', borderRadius: 9, cursor: 'pointer',
                        border: `1.5px solid ${on ? C.g : C.line3}`,
                        background: on ? C.gTint : C.white,
                        color: on ? C.gd : C.ink,
                        fontSize: 12, fontWeight: on ? 600 : 500,
                      }}
                    >
                      {plan.name}
                      <Mono size={10.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                        {naira(plan.contributionMinor)}
                      </Mono>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {problem && <Problem message={problem} />}
          {enrol.data && <EnrolledNote enrolled={enrol.data} />}

          <button
            type="button"
            className="btn btn-md btn-primary"
            style={{ width: '100%', marginTop: 16, height: 46, gap: 8 }}
            disabled={!mayEnrol || !complete || enrol.isPending}
            title={can('MEMBERS_MANAGE') ? undefined : 'Your role cannot enrol members.'}
            onClick={assistOne}
          >
            {enrol.isPending ? 'Enrolling…' : 'Verify and enrol'}
          </button>

        </div>

        <div style={{ padding: 18, border: `1px solid ${C.clayBorder}`, borderRadius: 12, background: C.white }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="ph ph-user-minus" size={18} color={C.clay} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Remove from the schedule</div>
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
            Removing someone stops the payroll deduction. It does <strong>not</strong> end their membership — what happens
            next depends on why they left.
          </div>

          {/* Who to take off, found the way an officer knows them: by name, by
              CSP-ID, or by the service number on the payroll file. */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 11, marginTop: 14 }}>
            <Field
              label="WHO IS LEAVING"
              placeholder="Name, service number or CSP-ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              note={
                found
                  ? `${found.name} · ${found.cspId}${found.grade ? ` · ${found.grade}` : ''}`
                  : search.length > 1
                    ? 'Nobody in this MDA matches that.'
                    : undefined
              }
            />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <Mono size={10} color={C.faint} style={{ letterSpacing: '.1em' }}>WHY</Mono>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {LEAVE_REASONS.map((r) => {
                  const on = reason === r.code
                  return (
                    <button
                      key={r.code}
                      type="button"
                      onClick={() => setReason(r.code)}
                      style={{
                        flex: 1, minWidth: 74, padding: '9px 8px', borderRadius: 9, cursor: 'pointer',
                        border: `1.5px solid ${on ? C.clay : C.line3}`,
                        background: on ? C.clayBg : C.white,
                        color: on ? C.clayInk : C.ink,
                        fontSize: 12, fontWeight: on ? 600 : 500,
                      }}
                    >
                      {r.label}
                    </button>
                  )
                })}
              </div>
              {/* A death is a benefit case. Said here, on the screen where somebody
                  would otherwise look for it, rather than only in the 400. */}
              <span style={{ fontSize: 11.5, lineHeight: 1.45, color: C.faint }}>
                Someone who has died is not removed here — the family benefit pays out. Start a
                benefit case instead.
              </span>
            </div>

            <Field
              label="LAST DAY ON THE PAYROLL"
              type="date"
              value={lastDay}
              onChange={(e) => setLastDay(e.target.value)}
              note="Membership continues for sixty days from this date, whatever happens next."
            />
          </div>

          <button
            type="button"
            className="btn btn-sm"
            style={{
              width: '100%', marginTop: 14, height: 46, border: `1.5px solid ${C.clay}`,
              background: C.white, color: C.clay,
            }}
            disabled={!mayEnrol || !found || !lastDay || leave.isPending}
            title={can('MEMBERS_MANAGE') ? undefined : 'Your role cannot remove members.'}
            onClick={removeOne}
          >
            {leave.isPending ? 'Taking them off…' : 'Take off the schedule'}
          </button>

          {leaveProblem && <Problem message={leaveProblem} />}
          {leave.data && <LeftNote leaver={leave.data} />}

          <Kicker size={9.5} style={{ marginTop: 18 }}>
            {leavers.length > 0 ? 'IN GRACE, SOONEST LAST' : 'NOBODY HAS LEFT'}
          </Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {leavers.map((lv) => (
              <div key={lv.memberId} style={{ padding: '13px 14px', border: `1px solid ${C.line}`, borderRadius: 11, background: '#FDFDFB' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 150 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>{lv.name}</div>
                    <Mono size={11.5} color={C.faint} style={{ display: 'block', marginTop: 2 }}>
                      {lv.cspId}
                      {lv.serviceNo ? ` · SVC ${lv.serviceNo}` : ''}
                    </Mono>
                  </div>
                  <span
                    style={{
                      flex: 'none', fontSize: 12, fontWeight: 600,
                      color: reasonTone(lv.reason).ic, background: reasonTone(lv.reason).bg,
                      border: `1px solid ${reasonTone(lv.reason).bc}`, borderRadius: 99, padding: '3px 9px',
                    }}
                  >
                    {titleCase(lv.reason)}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.line7}` }}>
                  <Icon name="ph ph-shield-check" size={15} color={reasonTone(lv.reason).ic} style={{ marginTop: 1 }} />
                  <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut }}>{lv.outcome}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}

/** One labelled box, with the sentence that says why it matters underneath. */
function Field({
  label,
  note,
  ...input
}: { label: string; note?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <Mono size={10} color={C.faint} style={{ letterSpacing: '.1em' }}>{label}</Mono>
      <input
        type="text"
        {...input}
        style={{
          width: '100%', boxSizing: 'border-box', padding: '12px 13px',
          border: `1px solid ${C.line3}`, borderRadius: 9, background: '#FDFDFB',
          fontSize: 14, color: C.ink, outline: 'none', fontFamily: 'inherit',
        }}
      />
      {note && <span style={{ fontSize: 11.5, lineHeight: 1.45, color: C.faint }}>{note}</span>}
    </label>
  )
}

function Problem({ message }: { message: string }) {
  return (
    <div
      role="alert"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '11px 12px',
        border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
      }}
    >
      <Icon name="ph-fill ph-warning-circle" size={16} color={C.clay} />
      <span style={{ fontSize: 12.5, lineHeight: 1.45, color: C.clayInk }}>{message}</span>
    </div>
  )
}

/**
 * One person, enrolled.
 *
 * The CSP-ID is the thing to write on the personnel file, and the date is the
 * one an officer will be asked about: the plan starts on the first of next month
 * because that is when the first deduction is made.
 */
function EnrolledNote({ enrolled }: { enrolled: Enrolled }) {
  return (
    <div
      role="status"
      style={{
        marginTop: 12, padding: '12px 13px', border: `1px solid ${C.gBorder}`,
        borderRadius: 10, background: C.gTint,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="ph-fill ph-check-circle" size={17} color={C.g} />
        <span style={{ fontSize: 13.5, fontWeight: 700, color: C.gd }}>Enrolled</span>
        <Mono size={12.5} color={C.gd}>{enrolled.cspId}</Mono>
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
        {titleCase(enrolled.tier)} plan, {naira(enrolled.contributionMinor)} a month from{' '}
        {dayFirst(enrolled.memberSince)}, collected by payroll deduction.
        {enrolled.beneficiariesNamed ? '' : ' They still need to name who should be paid.'}
      </div>
    </div>
  )
}

/**
 * Somebody taken off the schedule.
 *
 * Green, not red. The officer has just done a correct and ordinary thing, and
 * the member is still in membership — a warning colour here would teach the desk that
 * removing a retiree is a kind of damage.
 */
function LeftNote({ leaver }: { leaver: Leaver }) {
  return (
    <div
      role="status"
      style={{
        marginTop: 12, padding: '12px 13px', border: `1px solid ${C.gBorder}`,
        borderRadius: 10, background: C.gTint,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Icon name="ph-fill ph-check-circle" size={17} color={C.g} />
        <span style={{ fontSize: 13.5, fontWeight: 700, color: C.gd }}>
          {leaver.name} comes off the schedule
        </span>
        <Mono size={12.5} color={C.gd}>{leaver.cspId}</Mono>
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 6 }}>
        Last day {dayFirst(leaver.leftOn)}. {leaver.outcome} They have been texted.
      </div>
    </div>
  )
}

/**
 * Benefit cases, as much of them as a sponsor is allowed to see.
 *
 * The sponsor is shown a case exists so they can support the family — nothing
 * is asked of them, and no case waits on an answer from the MDA. The Benefit
 * Fund verifies the death certificate and the beneficiary, and checks
 * membership against the contribution ledger (design §7). An earlier version
 * of this screen told the sponsor their confirmation was the one thing only
 * they could give; there was never an endpoint for it, and the design never
 * asked for one — so the screen no longer says so.
 */
export function ConsoleBenefitCases() {
  const t = useT()
  const { activeSponsorId } = useConsole()
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  const { data: cases, failed } = useLive(useSponsorBenefitCases(dash?.sponsor.id ?? ''))
  if (!cases) {
    return (
      <>
        <PageTitle>Benefit cases — my ministry (read-only)</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_benefit_cases} /> : <PageSub>{t.loading}</PageSub>}
      </>
    )
  }

  const stats = [
    { v: String(cases.open), k: 'Open on your members', alert: false },
    { v: String(cases.paidThisYear), k: 'Paid this year', alert: false, green: true },
    // Aggregate only. What any one family received is not the employer's to know.
    { v: millions(cases.paidThisYearMinor), k: 'Paid to families this year', alert: false, green: true },
  ]

  return (
    <>
      <PageTitle>Benefit cases — my ministry (read-only)</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 660 }}>
        Benefit cases are between the member's family and the Benefit Fund. You see that a case exists, so you can
        support the family — nothing more.
      </PageSub>

      <div
        style={{
          display: 'flex', gap: 11, alignItems: 'flex-start', marginTop: 18, padding: '14px 15px',
          border: `1px solid ${C.gBorder}`, borderRadius: 12, background: C.gTint,
        }}
      >
        <Icon name="ph-fill ph-eye-slash" size={19} color={C.g} />
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: C.gd }}>What is hidden from you</div>
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 3 }}>
            Cause of death, medical documents, hospital names, diagnoses and beneficiary bank details are never shown to
            a sponsor. Members are told this during enrolment — it is why they trust the scheme with a NIN.
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))', gap: 10, marginTop: 18 }}>
        {stats.map((s) => (
          <Panel key={s.k} pad={16} style={{ padding: '15px 16px' }}>
            <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-.03em', color: s.green ? C.gd : C.ink }}>
              {s.v}
            </div>
            <div style={{ fontSize: 12.5, lineHeight: 1.35, color: C.mut, marginTop: 3 }}>{s.k}</div>
          </Panel>
        ))}
      </div>

      {failed && <NotLive what={t.sh_notlive_what_benefit_cases} />}

      <Kicker size={9.5} style={{ marginTop: 24 }}>OPEN BENEFIT CASES ON YOUR MEMBERS</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {cases.cases.map((cl) => {
          const look = caseLook(cl)
          const skin = tone(look.tone)
          return (
            <div key={cl.ref} style={{ padding: 15, border: `1px solid ${skin.bc}`, borderRadius: 11, background: C.white }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <Mono size={11.5} color={C.faint} style={{ minWidth: 110 }}>{cl.ref}</Mono>
                <span style={{ flex: 1, minWidth: 150 }}>
                  <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>
                    Late {cl.memberName}
                  </span>
                  <span style={{ display: 'block', fontSize: 12, color: C.faint, marginTop: 1 }}>
                    {/* One string: the same line read "reported30.11.2026" live when the
                        date sat in an expression between two words. */}
                    {`${look.kind} · reported ${dayFirst(cl.reportedAt)}`}
                  </span>
                </span>
                {/* No amount. See SponsorBenefitCase — what a family is paid is
                    between them and the Benefit Fund. */}
                <span
                  style={{
                    flex: 'none', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600,
                    color: skin.ic, background: skin.bg, border: `1px solid ${skin.bc}`, borderRadius: 99, padding: '4px 11px',
                  }}
                >
                  <Icon name={look.icon} size={13} />
                  {look.state}
                </span>
              </div>

              {cl.awaitingSponsor && (
                <div
                  style={{
                    display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 11,
                    paddingTop: 11, borderTop: `1px solid ${C.line7}`, flexWrap: 'wrap',
                  }}
                >
                  <Icon name="ph-fill ph-info" size={16} color={C.mut} style={{ marginTop: 1 }} />
                  <div style={{ flex: 1, minWidth: 160 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: C.ink }}>
                      Nothing is asked of you
                    </div>
                    <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 2 }}>
                      The Benefit Fund verifies the death certificate and the beneficiary's identity, and checks
                      membership against the contribution ledger. If the family comes to you, point them to the
                      Benefit Fund.
                    </div>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div style={{ marginTop: 14, fontSize: 12.5, lineHeight: 1.55, color: C.faint, maxWidth: 640 }}>
        The Benefit Fund decides the case from its own records — the death certificate, the nominated beneficiary, and
        the contribution ledger. Your part is the human one: knowing a case exists, so a family walking into your
        office is met with an answer, not a shrug.
      </div>
    </>
  )
}

/**
 * A benefit case's row, from the little a sponsor is given.
 *
 * The status words are the employer's view of it, not the Fund's: `verifying`
 * means "with the Benefit Fund" to somebody who cannot see the verification,
 * and `reported` means newly reported — still with the Benefit Fund, and
 * nothing is asked of the sponsor.
 */
function caseLook(cl: SponsorBenefitCase): {
  kind: string
  state: string
  tone: 'green' | 'ochre' | 'clay' | 'neutral'
  icon: string
} {
  const kind = 'Family benefit · family requesting'

  // `awaitingSponsor` is the projection's name for status 'reported' — a newly
  // reported case, not a case waiting on the sponsor. Nothing is asked of
  // them, so the badge says so plainly instead of "Awaiting you".
  if (cl.awaitingSponsor) {
    return { kind, state: 'Reported', tone: 'neutral', icon: 'ph-fill ph-circle-notch' }
  }
  if (cl.status === 'approved') {
    return { kind, state: 'Approved', tone: 'green', icon: 'ph-fill ph-check-circle' }
  }
  if (cl.status === 'declined') {
    return { kind, state: 'Declined', tone: 'clay', icon: 'ph ph-x-circle' }
  }
  return { kind, state: 'With the Benefit Fund', tone: 'neutral', icon: 'ph-fill ph-circle-notch' }
}

/** "₦18.4m" — the scale a sponsor reads a year's benefit cases at. */
function millions(minor: number): string {
  const naira = minor / 100
  if (naira >= 1_000_000) return `₦${(naira / 1_000_000).toFixed(1)}m`
  if (naira >= 1_000) return `₦${Math.round(naira / 1_000)}k`
  return `₦${Math.round(naira)}`
}
