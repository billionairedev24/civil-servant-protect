import { useState } from 'react'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { Kicker, Mono } from '../../../components/primitives'
import { C, MONO } from '../../../theme/tokens'
import { WEB_ONLY_COVER } from '../data'
import { FeatureRow, PageSub, PageTitle, Panel, ParityNote, StatusPill, Table, TableHead } from '../../../components/surface'
import {
  useAddDependant, useBeneficiaries, useCard, useContributions, useDependants,
  useRemoveDependant, useSchedule, useSummary,
} from '../../../api/queries'
import {
  BENEFIT_LABEL_INDEX, NotLive, benefitValue, dayFirst, naira, periodLabel, titleCase, useLive,
} from '../../../api/live'
import { fill } from '../../../i18n'
import { useWeb } from '../state'

export function WebDashboard() {
  const { t, sponsor, late, go } = useWeb()
  const { data: summary, failed } = useLive(useSummary())
  const { data: paid } = useLive(useContributions())
  const { data: nominated } = useLive(useBeneficiaries())
  if (!summary || !paid || !nominated) {
    return (
      <div className="rise page">
        <PageTitle>{t.greeting}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_account} /> : <PageSub><LoadingLine /></PageSub>}
      </div>
    )
  }
  const ledger = paid.rows.slice(0, 3)
  const payees = nominated.people.filter((b) => b.sharePct > 0)
  const payeeNames = payees.map((b) => b.name).join(', ').replace(/, ([^,]*)$/, ` ${t.and} $1`)

  /* The banner shows whichever is more urgent: a sponsor that has not remitted,
     or the beneficiary confirmation that is overdue. */
  // The record's own view of the month, not only the demo flag.
  const sponsorLate = late || summary.collection.state === 'late'
  const period = periodLabel(summary.collection.lastPeriod)
  const attn = sponsorLate
    ? {
        title: fill(t.mw_sponsor_not_sent, { period }),
        body: fill(t.mw_sponsor_not_sent_body, { sponsor: sponsor?.org ?? t.mw_your_sponsor, period }),
        cta: t.mw_banner_what_means,
        to: 'contrib' as const,
      }
    : {
        title: t.confirm_benes,
        body: `${t.confirm_benes_sub} · ${t.mw_shares_still_100}`,
        cta: t.mw_banner_review,
        to: 'benes' as const,
      }

  const quick = [
    {
      label: t.confirm_benes,
      sub: fill(t.mw_people_pct, { n: String(payees.length), pct: String(payees.reduce((n, b) => n + b.sharePct, 0)) }),
      icon: 'ph ph-users-three', to: 'benes' as const,
    },
    { label: t.card_title, sub: t.mw_print_a4, icon: 'ph ph-identification-card', to: 'card' as const },
    {
      label: t.paid_title,
      sub: `${paid.totals.monthsCovered} months`,
      icon: 'ph ph-receipt', to: 'contrib' as const,
    },
    { label: t.fam_title, sub: `${nominated.people.length} dependants`, icon: 'ph ph-house-line', to: 'family' as const },
  ]

  const stages = t.stages.slice(0, 3)
  const stageState = ['done', 'done', 'now'] as const

  return (
    <div className="rise page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 20 }}>
        <div>
          <PageTitle>
            {t.greeting}, {summary.member.name.split(' ')[0]}
          </PageTitle>
          <PageSub>
            {titleCase(summary.benefit.tier)} plan · member since {dayFirst(summary.benefit.memberSince)} ·{' '}
            {sponsor?.short ?? ''}
          </PageSub>
          {failed && <NotLive what={t.sh_notlive_what_account} />}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          style={{
            border: `1.5px solid ${C.clay}`,
            background: C.white, color: C.clay, gap: 8,
          }}
          onClick={() => go('claim')}
        >
          <Icon name="ph ph-first-aid-kit" size={16} />
          {t.make_claim}
        </button>
      </div>

      <div
        style={{
          marginTop: 18, display: 'flex', alignItems: 'center', gap: 14, padding: '15px 17px',
          borderRadius: 11, background: C.ochreBg, border: `1px solid ${C.ochreBorder}`,
        }}
      >
        <Icon name="ph-fill ph-warning-circle" size={22} color={C.ochre} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 15, fontWeight: 600, color: '#6E4800' }}>{attn.title}</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.45, color: C.ochre, marginTop: 2 }}>{attn.body}</div>
        </div>
        <button
          type="button"
          className="btn btn-xs"
          style={{ border: 0, background: C.ochre, color: C.ochreBg }}
          onClick={() => go(attn.to)}
        >
          {attn.cta}
        </button>
      </div>

      <div className="lead" style={{ marginTop: 16 }}>
        <div style={{ padding: 22, borderRadius: 13, background: C.g, color: C.gTint }}>
          <Kicker size={9.5} color="rgba(241,246,243,.85)">{t.if_you_die}</Kicker>
          <div style={{ fontSize: 40, fontWeight: 700, letterSpacing: '-.03em', marginTop: 8 }}>{naira(summary.benefit.benefitAmountMinor)}</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.5, color: 'rgba(241,246,243,.82)', marginTop: 6 }}>
            {t.paid_to} {payeeNames}.
          </div>
          <button
            type="button"
            className="btn btn-xs btn-on-green"
            style={{ marginTop: 16 }}
            onClick={() => go('benefits')}
          >
            {t.see_cover}
          </button>
        </div>

        <Panel pad={16} style={{ display: 'flex', flexDirection: 'column' }}>
          <Kicker size={9.5}>{t.mw_how_you_pay}</Kicker>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginTop: 9 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: sponsorLate ? C.ochre : C.g }} />
            <span style={{ fontSize: 17, fontWeight: 600 }}>
              {sponsorLate ? fill(t.mw_period_not_received, { period }) : t.mw_deducted_payslip}
            </span>
          </div>
          <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 7 }}>
            {fill(t.mw_payslip_sentence, { amount: naira(summary.benefit.contributionMinor), sponsor: sponsor?.org ?? t.mw_your_sponsor })}
          </div>
          <div style={{ flex: 1 }} />
          <Mono
            size={10.5}
            color={C.faint}
            style={{ display: 'block', lineHeight: 1.5, marginTop: 14, paddingTop: 12, borderTop: '1px solid #EFEEE8' }}
          >
            {sponsor?.rail ?? ''}
          </Mono>
        </Panel>
      </div>

      <div className="cards" style={{ marginTop: 14 }}>
        <Panel pad={16}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
            <div style={{ fontSize: 15.5, fontWeight: 600 }}>{t.paid_title}</div>
            <button
              type="button"
              onClick={() => go('contrib')}
              className="btn-inline"
                  style={{ fontSize: 13 }}
            >
              {t.mw_all}
            </button>
          </div>
          <Mono size={26} weight={500} style={{ display: 'block', marginTop: 8 }}>
            {naira(paid.totals.paidMinor)}
          </Mono>
          <div style={{ fontSize: 13, color: C.faint }}>{t.across_months}</div>
          {/* The last three months, on one shared grid with a header row, so
              the amounts and the state badges line up down the card. */}
          <div style={{ marginTop: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', columnGap: 10 }}>
              <div style={{ fontFamily: MONO, fontSize: 9.5, letterSpacing: '.1em', color: C.g, paddingBottom: 8 }}>
                {t.mw_month_header}
              </div>
              <div style={{ fontFamily: MONO, fontSize: 9.5, letterSpacing: '.1em', color: C.g, textAlign: 'right', paddingBottom: 8 }}>
                {t.mw_amount_header}
              </div>
              <div style={{ fontFamily: MONO, fontSize: 9.5, letterSpacing: '.1em', color: C.g, textAlign: 'right', paddingBottom: 8 }}>
                {t.mw_status_header}
              </div>
            </div>
            {ledger.map((r) => (
              <div
                key={r.period}
                style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', columnGap: 10, alignItems: 'center', padding: '8px 0', borderTop: '1px solid #EFEEE8' }}
              >
                <span style={{ fontSize: 13.5 }}>{periodLabel(r.period)}</span>
                <Mono size={13} color={C.mut}>{naira(r.amountMinor)}</Mono>
                <StatusPill
                  status={r.status !== 'confirmed' ? 'Pending' : 'Received'}
                  label={r.status !== 'confirmed' ? t.mw_status_pending : t.mw_status_received}
                />
              </div>
            ))}
          </div>
        </Panel>

        <Panel pad={16} style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 15.5, fontWeight: 600 }}>{t.claim_status}</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.5, color: C.mut, marginTop: 5 }}>{t.claim_status_sub}</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 14 }}>
            {stages.map((title, i) => {
              const st = stageState[i]
              return (
                <div key={title} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <Icon
                    name={st === 'done' ? 'ph-fill ph-check-circle' : 'ph-fill ph-circle-notch'}
                    size={16}
                    color={C.g}
                  />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13.5, fontWeight: st === 'now' ? 700 : 500 }}>
                    {title}
                  </span>
                  <Mono size={9.5} color={C.ghost}>{t.stage_when[i]}</Mono>
                </div>
              )
            })}
          </div>
          <div style={{ flex: 1 }} />
          <button
            type="button"
            className="btn btn-xs btn-secondary"
            style={{ marginTop: 14, alignSelf: 'flex-start' }}
            onClick={() => go('track')}
          >
            {t.mw_open_case}
          </button>
        </Panel>
      </div>

      <div className="cards-sm" style={{ marginTop: 14 }}>
        {quick.map((q) => (
          <button
            key={q.label}
            type="button"
            className="pick"
            onClick={() => go(q.to)}
            style={{
              flexDirection: 'column', alignItems: 'flex-start', gap: 7, padding: 15,
              border: `1px solid ${C.line}`, borderRadius: 11, background: C.white,
            }}
          >
            <Icon name={q.icon} size={19} color={C.g} />
            <span style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.3 }}>{q.label}</span>
            <span style={{ fontSize: 11.5, lineHeight: 1.4, color: C.faint }}>{q.sub}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

/** Cover detail — all four tiers side by side, which the phone shows one at a time. */
export function WebBenefits() {
  const { t, tier } = useWeb()
  const template = '1.6fr repeat(4,1fr)'
  const { data: schedule, failed } = useLive(useSchedule())
  if (!schedule) {
    return (
      <div className="rise page">
        <PageTitle>{t.cover_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_schedule} /> : <PageSub><LoadingLine /></PageSub>}
      </div>
    )
  }

  /*
   * The rows are the API's benefits, in the API's order, and the columns are
   * the API's tiers at the API's prices. Nothing here is a figure this screen
   * knows: what a tier pays out is what a family will be told they are owed,
   * and a client holding its own copy is a client that is wrong the day the
   * benefit wording changes.
   */
  const rows = schedule.tiers[0]?.benefits ?? []

  return (
    <div className="rise page">
      <PageTitle>{t.cover_title}</PageTitle>
      <PageSub>{t.cover_sub} · {t.mw_cover_every_tier}</PageSub>
      {failed && <NotLive what={t.sh_notlive_what_schedule} />}
      {/* The wording these figures belong to. A benefit schedule without a
          version is a promise nobody can date. */}
      <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 6 }}>
        {fill(t.mw_wording_version, { version: schedule.wordingVersion, date: dayFirst(schedule.effectiveFrom) })}
      </Mono>

      <div style={{ marginTop: 18 }}>
        <Table>
          <div style={{ display: 'grid', gridTemplateColumns: template, background: C.gTint, borderBottom: '1px solid #DDE9E2' }}>
            <div style={{ padding: '11px 16px', fontFamily: MONO, fontSize: 9.5, letterSpacing: '.1em', color: C.g }}>
              {t.mw_benefit_header}
            </div>
            {schedule.tiers.map((plan, i) => (
              <div key={plan.code} style={{ padding: '11px 12px', textAlign: 'right' }}>
                <span style={{ display: 'block', fontSize: 12.5, fontWeight: tier === i ? 700 : 500, color: tier === i ? C.gd : C.mut }}>
                  {plan.name}
                </span>
                <Mono size={10} color={C.faint} style={{ display: 'block', marginTop: 1 }}>
                  {naira(plan.contributionMinor)}
                </Mono>
              </div>
            ))}
          </div>

          {rows.map((row, r) => (
            <div
              key={row.key}
              style={{ display: 'grid', gridTemplateColumns: template, borderTop: '1px solid #EFEEE8', background: r % 2 ? '#FCFCFA' : C.white }}
            >
              <div style={{ padding: '12px 16px', fontSize: 14, fontWeight: 500 }}>
                {t.sched[BENEFIT_LABEL_INDEX[row.key]] ?? t.sh_unknown_benefit}
              </div>
              {schedule.tiers.map((plan, c) => (
                <div
                  key={plan.code}
                  style={{
                    padding: 12, textAlign: 'right', fontFamily: MONO, fontSize: 12.5,
                    fontWeight: tier === c ? 600 : 400, color: tier === c ? C.ink : C.mut,
                  }}
                >
                  {benefitValue(plan.benefits.find((b) => b.key === row.key)?.valueMinor)}
                </div>
              ))}
            </div>
          ))}
        </Table>
      </div>

      <div style={{ marginTop: 14 }}>
        <Panel pad={16}>
          <Kicker size={9.5}>{t.mw_web_only}</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 11 }}>
            {WEB_ONLY_COVER.map((w) => (
              <FeatureRow key={w.titleKey} icon={w.icon} title={t[w.titleKey]} body={t[w.bodyKey]} />
            ))}
          </div>
          <div
            style={{ marginTop: 13, paddingTop: 11, borderTop: '1px solid #EFEEE8', fontSize: 12, lineHeight: 1.5, color: C.faint }}
          >
            {t.disclaimer}
          </div>
        </Panel>
      </div>
    </div>
  )
}

/** Printable protection card. Web's version of the offline card: A4 and PDF. */
export function WebCard() {
  const { t, sponsor } = useWeb()
  const { data: card, failed } = useLive(useCard())
  const { data: summary } = useLive(useSummary())
  if (!card || !summary) {
    return (
      <div className="rise page">
        <PageTitle>{t.card_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_card} /> : <PageSub><LoadingLine /></PageSub>}
      </div>
    )
  }

  /* Print is the one card action with a real action behind it: the browser's
     own print dialog, which also offers Save as PDF. There is no PDF
     generator and no share channel, so those two buttons are gone rather
     than offered dead. */
  const actions = [
    { label: t.sh_card_print_a4, icon: 'ph ph-printer', primary: true, onClick: () => window.print() },
  ]

  return (
    <div className="rise page">
      <PageTitle>{t.card_title}</PageTitle>
      <PageSub>{t.mw_card_held} {t.card_sub}</PageSub>
      {failed && <NotLive what={t.sh_notlive_what_card} />}

      <div className="lead" style={{ marginTop: 18 }}>
        <div style={{ padding: 24, borderRadius: 14, background: C.ink, color: C.surface }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 14 }}>
            <div>
              <Mono size={9.5} color="rgba(247,246,242,.55)" style={{ display: 'block', letterSpacing: '.13em' }}>
                CIVIL SERVANT PROTECT
              </Mono>
              <div style={{ fontSize: 21, fontWeight: 700, letterSpacing: '-.02em', marginTop: 9 }}>
                {summary.member.fullName}
              </div>
              <div style={{ fontSize: 13, color: 'rgba(247,246,242,.7)', marginTop: 2 }}>
                {sponsor?.org ?? ''} · {summary.member.grade}
              </div>
            </div>
            <div
              style={{
                width: 74, height: 74, borderRadius: 9, background: C.surface,
                display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
              }}
            >
              <Icon name="ph ph-qr-code" size={52} color={C.ink} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 26, marginTop: 22, paddingTop: 16, borderTop: '1px solid rgba(247,246,242,.16)' }}>
            {[
              [t.csp_id, card.cspId],
              [t.in_force, dayFirst(card.memberSince)],
              [t.sh_card_tier, titleCase(card.tier)],
            ].map(([k, v]) => (
              <div key={k}>
                <Mono size={9} color="rgba(247,246,242,.5)" style={{ display: 'block', letterSpacing: '.12em' }}>{k}</Mono>
                <Mono size={15} weight={500} style={{ display: 'block', marginTop: 3 }}>{v}</Mono>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Panel pad={16}>
            <div style={{ fontSize: 15.5, fontWeight: 600 }}>{t.sh_card_print_or_save}</div>
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 4 }}>{t.scan_note}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 13 }}>
              {actions.map((a) => (
                <button
                  key={a.label}
                  type="button"
                  className={`btn btn-xs ${a.primary ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ gap: 7 }}
                  onClick={a.onClick}
                >
                  <Icon name={a.icon} size={15} />
                  {a.label}
                </button>
              ))}
            </div>
            <div
              style={{ marginTop: 12, paddingTop: 11, borderTop: '1px solid #EFEEE8', fontSize: 12, lineHeight: 1.5, color: C.faint }}
            >
              {t.sh_card_print_note}
            </div>
          </Panel>

          <ParityNote kind="phone-only" title={t.sh_card_phone_only}>
            {t.sh_card_phone_only_body}
          </ParityNote>
        </div>
      </div>
    </div>
  )
}

/** The one input style this screen uses, so three fields cannot drift apart.
 * The password fields' style from the settings page (7020444). */
const FIELD: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '11px 12px',
  border: `1.5px solid ${C.line}`, borderRadius: 10, background: C.white,
  fontSize: 15, color: C.ink, outline: 'none', fontFamily: 'inherit',
}

export function WebFamily() {
  const { t } = useWeb()
  const template = '1.5fr 1fr 96px'

  const { data: family, failed } = useLive(useDependants())
  const { data: summary } = useLive(useSummary())
  /*
   * Every hook above the early return. These four used to sit below it, so
   * the loading render called fewer hooks than the loaded render and React
   * threw "rendered more hooks than during the previous render" the moment
   * the data arrived — the whole tree unmounted and /family went blank.
   * The mutations fire only on click and the form state starts empty, so
   * calling them before the data loads changes nothing but the hook order.
   */
  const remove = useRemoveDependant()
  const add = useAddDependant()
  const [adding, setAdding] = useState(false)
  const [person, setPerson] = useState({ name: '', relation: '', dob: '' })
  if (!family || !summary) {
    return (
      <div className="rise page">
        <PageTitle>{t.fam_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_family_benefit} /> : <PageSub><LoadingLine /></PageSub>}
      </div>
    )
  }

  /*
   * Everyone, and whether they are still on the record. A removed dependant
   * is not deleted — the row is what says they were on the record from March
   * to September — so the screen shows them greyed rather than pretending
   * they never were.
   */

  return (
    <div className="rise page">
      <PageTitle>{t.fam_title}</PageTitle>
      <PageSub>{t.fam_sub}</PageSub>
      {failed && <NotLive what={t.sh_notlive_what_family_benefit} />}

      <div style={{ marginTop: 18 }}>
        <Table>
          <TableHead
            template={template}
            columns={[
              { label: t.mw_person_header },
              { label: t.mw_relation_header },
              { label: '', align: 'right' },
            ]}
          />
          {family.dependants.map((d) => (
            <div
              key={d.id}
              style={{
                display: 'grid', gridTemplateColumns: template, borderTop: '1px solid #EFEEE8',
                alignItems: 'center', opacity: d.active ? 1 : 0.55,
              }}
            >
              <div style={{ padding: '13px 16px' }}>
                <span style={{ display: 'block', fontSize: 14.5, fontWeight: 600 }}>{d.name}</span>
                <span style={{ display: 'block', fontSize: 12, color: C.faint }}>{dayFirst(d.dob)}</span>
              </div>
              <div style={{ padding: '13px 16px', fontSize: 13.5, color: C.mut }}>{d.relation}</div>
              <div style={{ padding: '13px 16px', textAlign: 'right' }}>
                {d.active && (
                  <button
                    type="button"
                    className="btn-inline"
                    style={{ fontSize: 13 }}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(d.id)}
                  >
                    {remove.isPending && <Spinner size={13} />}{t.benes_remove}
                  </button>
                )}
              </div>
            </div>
          ))}
        </Table>
      </div>

      <Panel pad={16} style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
          <div>
            <div style={{ fontSize: 15.5, fontWeight: 600 }}>{t.new_total}</div>
            <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 3 }}>
              {t.new_total_sub}
            </div>
          </div>
          {/* One figure: the member's own monthly contribution. Dependants are
              people on the record, not priced lines, so there is nothing to add. */}
          <Mono size={26} weight={500}>{naira(summary.benefit.contributionMinor)}</Mono>
        </div>
      </Panel>

      {remove.data && (
        <div
          role="status"
          style={{
            marginTop: 12, padding: '12px 14px', borderRadius: 10,
            border: `1px solid ${C.gBorder}`, background: C.gTint,
            fontSize: 13, lineHeight: 1.5, color: C.mut,
          }}
        >
          {fill(t.mw_removed_from, { name: remove.data.name, date: dayFirst(remove.data.effectiveFrom) })}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          style={{ gap: 8 }}
          onClick={() => setAdding((open) => !open)}
        >
          <Icon name="ph ph-user-plus" size={17} />
          {t.add_family}
        </button>
      </div>

      {adding && (
        <Panel pad={16} style={{ marginTop: 12 }}>
          <div className="cards" style={{ gap: 11 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <Kicker size={9.5}>{t.benes_name_label}</Kicker>
              <input
                type="text"
                value={person.name}
                onChange={(e) => setPerson({ ...person, name: e.target.value })}
                placeholder="Chinedu Okafor"
                style={FIELD}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <Kicker size={9.5}>{t.benes_relation_label}</Kicker>
              <input
                type="text"
                value={person.relation}
                onChange={(e) => setPerson({ ...person, relation: e.target.value })}
                placeholder={t.mw_placeholder_spouse}
                style={FIELD}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <Kicker size={9.5}>{t.mw_dob_label}</Kicker>
              <input
                type="date"
                value={person.dob}
                onChange={(e) => setPerson({ ...person, dob: e.target.value })}
                style={FIELD}
              />
            </label>
          </div>

          {/* Dependants are people on the record, not priced lines — adding one
              changes nothing about what the member pays. */}
          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 10 }}>
            {t.mw_adding_free}
          </div>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            style={{ marginTop: 12 }}
            disabled={!person.name.trim() || !person.relation.trim() || !person.dob || add.isPending}
            onClick={() =>
              add.mutate(
                { name: person.name.trim(), relation: person.relation.trim(), dob: person.dob },
                { onSuccess: () => setPerson({ name: '', relation: '', dob: '' }) },
              )
            }
          >
            {add.isPending && <Spinner size={15} color={C.surface} />}{add.isPending ? t.mw_adding : t.mw_add_family_benefit}
          </button>

          {add.data && (
            <div
              role="status"
              style={{
                marginTop: 12, padding: '12px 14px', borderRadius: 10,
                border: `1px solid ${C.gBorder}`, background: C.gTint,
                fontSize: 13, lineHeight: 1.5, color: C.mut,
              }}
            >
              {fill(t.mw_added_from, { name: add.data.name, date: dayFirst(add.data.effectiveFrom) })}
            </div>
          )}
        </Panel>
      )}
    </div>
  )
}
