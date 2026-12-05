import { friendly } from '../../../api/problems'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { Mono, ScreenTitle, Sub } from '../../../components/primitives'
import { fill, type Strings } from '../../../i18n'
import {
  useBeneficiaries, useCard, useConfirmBeneficiaries, useDependants, useSchedule, useSummary,
} from '../../../api/queries'
import {
  BENEFIT_LABEL_INDEX, NotLive, benefitValue, dayFirst, naira, useLive,
} from '../../../api/live'
import { C } from '../../../theme/tokens'
import { Screen } from '../Screen'
import { usePhone } from '../state'
import { TierList } from './Tiers'
import { Table, TableHead } from '../../../components/surface'

/** Digital CSP-ID. Saved on the handset and openable with no network — the
    whole point of it is that it works when nothing else does. */
export function ProtectionCardScreen() {
  const { t, sponsor } = usePhone()
  /* The card and the name on it come from two different reads: the card is the
     signed offline token and is cached for an hour, the summary is who the
     member is. Both stand in their fixture while in flight. */
  const { data: card, failed } = useLive(useCard())
  const { data: summary } = useLive(useSummary())
  if (!card || !summary) {
    return (
      <Screen scroll>
        <ScreenTitle style={{ paddingTop: 12 }}>{t.card_title}</ScreenTitle>
        {failed ? <NotLive what={t.sh_notlive_what_card} /> : <Sub><LoadingLine /></Sub>}
      </Screen>
    )
  }

  return (
    <Screen scroll>
      <ScreenTitle style={{ paddingTop: 12 }}>{t.card_title}</ScreenTitle>
      <Sub>{t.card_sub}</Sub>
      {/* A card that could not be refreshed still opens at a hospital gate —
          that is the point of an offline token — so this says the figures are
          not live rather than hiding the card. */}
      {failed && <NotLive what={t.sh_notlive_what_card} />}

      <div
        style={{
          marginTop: 16, borderRadius: 16, background: C.ink, color: C.surface,
          padding: '20px 18px', position: 'relative', overflow: 'hidden',
        }}
      >
        <div
          style={{
            position: 'absolute', right: -30, top: -30, width: 130, height: 130,
            borderRadius: '50%', background: 'rgba(4,106,56,.4)',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="ph-fill ph-shield-check" size={19} color={C.gBright} />
            <Mono size={9} style={{ letterSpacing: '.13em' }}>CIVIL SERVANT PROTECT</Mono>
          </div>
          <Mono
            size={9}
            style={{
              letterSpacing: '.1em', border: '1px solid rgba(247,246,242,.4)',
              borderRadius: 5, padding: '3px 7px',
            }}
          >
            {card.tier.toUpperCase()}
          </Mono>
        </div>

        <div style={{ fontSize: 24, fontWeight: 700, marginTop: 18, letterSpacing: '-.02em' }}>
          {summary.member.fullName}
        </div>
        <div style={{ fontSize: 13.5, lineHeight: 1.45, opacity: 0.7, marginTop: 3 }}>
          {summary.member.grade ?? ''}
          <br />
          {summary.sponsor.name}
        </div>

        <div style={{ display: 'flex', gap: 26, marginTop: 18 }}>
          <div>
            <Mono size={8.5} style={{ letterSpacing: '.12em', opacity: 0.6 }}>{t.csp_id}</Mono>
            <Mono size={16} weight={500} style={{ display: 'block', marginTop: 3 }}>{card.cspId}</Mono>
          </div>
          <div>
            <Mono size={8.5} style={{ letterSpacing: '.12em', opacity: 0.6 }}>{t.in_force}</Mono>
            <Mono size={16} weight={500} style={{ display: 'block', marginTop: 3 }}>
              {dayFirst(card.memberSince)}
            </Mono>
          </div>
        </div>

        <div
          style={{
            marginTop: 14, paddingTop: 12, borderTop: '1px solid rgba(247,246,242,.18)',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
          }}
        >
          <div>
            <Mono size={8.5} style={{ letterSpacing: '.12em', opacity: 0.6 }}>COLLECTED BY</Mono>
            <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 3 }}>
              {card.collectedBy}
            </div>
          </div>
          <Mono
            size={9}
            color={C.gBright}
            style={{
              letterSpacing: '.1em', border: '1px solid rgba(95,191,140,.5)',
              borderRadius: 5, padding: '3px 7px',
            }}
          >
            {sponsor?.tag ?? ''}
          </Mono>
        </div>

        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 14, marginTop: 20 }}>
          <div style={{ fontSize: 12.5, lineHeight: 1.45, opacity: 0.72, maxWidth: 165 }}>{t.scan_note}</div>
          {/*
            The real code, drawn by the API.

            This was a CSS checkerboard from the mockup — a picture of a QR that
            decoded to nothing, on the one screen whose entire job is being
            scanned. The image is a data URI, so it renders with no second
            request and survives the gate having no signal.

            `image-rendering: pixelated` matters: the PNG is one pixel block per
            module and the browser's default smoothing blurs the edges at this
            size, which is exactly what a cheap scanner fails to read.

            120px rather than the mockup's 78. That 78 was a decorative square
            and this is a functional one: the signed token is ~150 characters,
            which is a 45-module code, and at 78px that is 1.7px per module —
            marginal for the cheap reader on a scratched screen this is actually
            for. At 120 it is closer to three, and it still fits beside the note
            at 390px, which the layout test checks.
          */}
          <img
            src={card.qrImage}
            alt={t.scan_note}
            width={120}
            height={120}
            style={{
              width: 120, height: 120, borderRadius: 8, display: 'block',
              border: `4px solid ${C.surface}`, background: C.surface,
              imageRendering: 'pixelated',
            }}
          />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 9, marginTop: 12 }}>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          style={{ flex: 1, gap: 8 }}
          /* The card's code, as a file on the handset. The QR is a data URI
             from the card read, so saving it is a link click, not an endpoint
             — and it is the one part of the card another device can scan. */
          onClick={() => {
            const link = document.createElement('a')
            link.href = card.qrImage
            link.download = `civil-servant-protect-card-${card.cspId}.png`
            link.click()
          }}
        >
          <Icon name="ph ph-download-simple" size={17} />
          {t.save_phone}
        </button>
      </div>
    </Screen>
  )
}

export function BenefitsScreen() {
  const { t, tier, set } = usePhone()
  const { data: schedule, failed } = useLive(useSchedule())
  if (!schedule) {
    return (
      <Screen scroll>
        <ScreenTitle style={{ paddingTop: 12 }}>{t.cover_title}</ScreenTitle>
        {failed ? <NotLive what={t.sh_notlive_what_schedule} /> : <Sub><LoadingLine /></Sub>}
      </Screen>
    )
  }

  /*
   * The tier being looked at — the member's own plan, chosen on this screen.
   * Its benefits, in the API's order, with the API's figures — the same
   * numbers the web app shows in its four-column table, because both read
   * the one schedule.
   */
  const plan = schedule.tiers[tier] ?? schedule.tiers[1] ?? schedule.tiers[0]

  const template = '1fr auto'

  return (
    <Screen scroll>
      <ScreenTitle style={{ paddingTop: 12 }}>{t.cover_title}</ScreenTitle>
      <Sub>{t.cover_sub}</Sub>
      {failed && <NotLive what={t.sh_notlive_what_schedule} />}

      {/* One shared grid for the header and every benefit row, so the figures
          line up — the same table the web app shows in four columns, one tier
          at a time here. */}
      <div style={{ marginTop: 14 }}>
        <Table minWidth={320}>
          <TableHead
            template={template}
            columns={[
              { label: t.mw_benefit_header },
              { label: t.mw_amount_header, align: 'right' },
            ]}
          />
          {plan?.benefits.map((benefit) => (
            <div
              key={benefit.key}
              style={{ display: 'grid', gridTemplateColumns: template, borderTop: '1px solid #EFEEE8', alignItems: 'center' }}
            >
              <div style={{ padding: '13px 16px', fontSize: 15, fontWeight: 500 }}>
                {t.sched[BENEFIT_LABEL_INDEX[benefit.key]] ?? t.sh_unknown_benefit}
              </div>
              <div
                style={{
                  padding: '13px 16px', fontSize: 15.5, fontWeight: 700, whiteSpace: 'nowrap', textAlign: 'right',
                  // A benefit this tier does not include is grey and "—", not a
                  // green figure. It is the difference between a promise to pay
                  // nothing and no promise at all.
                  color: benefit.valueMinor == null ? C.faint : C.g,
                }}
              >
                {benefitValue(benefit.valueMinor)}
              </div>
            </div>
          ))}
        </Table>
      </div>

      <div style={{ marginTop: 26 }}>
        <TierList selected={tier} onSelect={(i) => set({ tier: i })} />
      </div>
      <div style={{ marginTop: 20, fontSize: 12, lineHeight: 1.6, color: C.ghost }}>{t.disclaimer}</div>
    </Screen>
  )
}

/** Unnominated or stale beneficiaries are what turn a 20-day claim into a
    12-month dispute, so this screen nags and the share validator is visible. */
export function BeneficiariesScreen() {
  const { t, go } = usePhone()
  const { data: nominated, failed } = useLive(useBeneficiaries())
  if (!nominated) {
    return (
      <Screen scroll>
        <ScreenTitle style={{ paddingTop: 12 }}>{t.benes_title}</ScreenTitle>
        {failed ? <NotLive what={t.sh_notlive_what_named} /> : <Sub><LoadingLine /></Sub>}
      </Screen>
    )
  }

  // The set is whatever the member has named — including anyone holding no
  // share, which is the unshared state this screen exists to catch.
  const shown = nominated.people

  return (
    <Screen scroll>
      <ScreenTitle style={{ paddingTop: 12 }}>{t.benes_title}</ScreenTitle>
      <Sub>{t.benes_sub}</Sub>
      {failed && <NotLive what={t.sh_notlive_what_named} />}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 16 }}>
        {shown.map((b) => (
          <div key={b.id} className="card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{b.name}</div>
                <div style={{ fontSize: 13, color: C.mut, marginTop: 2 }}>
                  {/* No number on file is its own fact — this screen exists so a
                      benefit officer can reach these people, and an em dash says
                      "we cannot" where a blank says nothing. */}
                  {b.relation} · {b.msisdn ?? t.benes_no_number}
                </div>
              </div>
              <div style={{ fontSize: 21, fontWeight: 700, color: C.g }}>{b.sharePct}%</div>
            </div>
            <div style={{ height: 5, borderRadius: 3, background: C.line8, marginTop: 12, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: `${b.sharePct}%`, background: C.g }} />
            </div>
          </div>
        ))}

      </div>

      <div className="card" style={{ marginTop: 16, padding: 15 }}>
        <button
          type="button"
          className="pick"
          onClick={() => go('beneconf')}
          style={{
            gap: 11, marginBottom: 14, padding: 15,
            border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
          }}
        >
          <Icon name="ph ph-calendar-check" size={19} color={C.ochre} />
          <span style={{ flex: 1 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 600, color: C.ochreInk }}>
              {t.beneconf_due_card}
            </span>
            <span style={{ display: 'block', fontSize: 12.5, lineHeight: 1.4, color: C.ochre, marginTop: 2 }}>
              {t.beneconf_due_card_sub}
            </span>
          </span>
          <Icon name="ph ph-caret-right" size={15} color={C.ochre} />
        </button>

        <div style={{ fontSize: 14.5, fontWeight: 600 }}>{t.shares_title}</div>
        <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 3 }}>
          {shareSummary(shown, t)}
        </div>
      </div>

      {/*
        No confirm button here. This list is pre-loaded from the source
        roster and the member changed nothing on this screen — there is no
        add, remove or edit here — so Sam's rule says there is nothing to
        confirm: the button appears only after the member adds or changes
        something in the session, never over an untouched list (or an empty
        one). The button that was here only went home; it recorded no
        confirmation at all. The yearly check lives on the BeneConfirm
        screen, and the button returns here with the edit flow that can
        mark the set dirty, still disabled until the shares total 100%.
      */}
      <div style={{ marginTop: 10, textAlign: 'center', fontSize: 12.5, color: C.faint }}>{t.ask_again}</div>
    </Screen>
  )
}

/** Annual re-confirmation. Runs once a year against the payroll cycle. */
export function BeneConfirmScreen() {
  const { t, go } = usePhone()
  const { data: nominated, failed } = useLive(useBeneficiaries())
  const confirm = useConfirmBeneficiaries()
  if (!nominated) {
    return (
      <Screen scroll>
        {failed ? <NotLive what={t.sh_notlive_what_named} /> : <Sub><LoadingLine /></Sub>}
      </Screen>
    )
  }

  /* Only the payees. Someone named with no share is not who a benefit case pays, and
     this screen's whole question is "are these still the right people to send
     the money to" — see the beneficiary set from the API. */
  const rows = nominated.people
    .filter((b) => b.sharePct > 0)
    .map((b) => ({
      b,
      // A beneficiary we cannot telephone is the practical failure this annual
      // check exists to find — a benefit officer with no number has to trace a
      // grieving family through an HR office.
      ok: b.msisdn !== null,
      note: b.msisdn !== null ? t.beneconf_named_since : t.beneconf_unreachable,
    }))

  /* Confirming is a write, so it gets the two states a write needs: it cannot
     be pressed twice, and a refusal says so instead of navigating away as if it
     had worked. */
  const yes = () => {
    if (confirm.isPending) return
    confirm.mutate(undefined, { onSuccess: () => go('home') })
  }

  return (
    <Screen scroll>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, paddingTop: 14 }}>
        <Mono
          size={9.5}
          color={C.ochre}
          style={{ letterSpacing: '.1em', border: `1px solid ${C.ochreBorder}`, borderRadius: 5, padding: '3px 7px' }}
        >
          {t.beneconf_badge}
        </Mono>
        <Mono size={10.5} color={C.faint}>{t.beneconf_due}</Mono>
      </div>

      <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: '-.02em', marginTop: 10, textWrap: 'balance' }}>
        {t.beneconf_title}
      </div>
      <div style={{ fontSize: 14.5, lineHeight: 1.55, color: C.mut, marginTop: 8 }}>{t.beneconf_sub}</div>
      {failed && <NotLive what={t.sh_notlive_what_named} />}

      <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 9 }}>
        {rows.map(({ b, ok, note }) => (
          <div key={b.id} className="card" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{b.name}</div>
                <div style={{ fontSize: 13, color: C.mut, marginTop: 2 }}>
                  {b.relation} · {b.msisdn ?? t.benes_no_number}
                </div>
              </div>
              <div style={{ fontSize: 21, fontWeight: 700, color: C.g }}>{b.sharePct}%</div>
            </div>
            <div
              style={{
                display: 'flex', alignItems: 'center', gap: 7, marginTop: 11,
                paddingTop: 11, borderTop: `1px solid ${C.line7}`,
              }}
            >
              <Icon
                name={ok ? 'ph-fill ph-check-circle' : 'ph ph-warning-circle'}
                size={15}
                color={ok ? C.g : C.ochre}
              />
              <span style={{ fontSize: 12.5, lineHeight: 1.4, color: ok ? C.mut : C.ochre }}>{note}</span>
            </div>
          </div>
        ))}
      </div>

      <div
        style={{ marginTop: 16, padding: 15, border: `1px solid ${C.ochreBorder}`, borderRadius: 12, background: C.ochreBg }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="ph-fill ph-info" size={17} color={C.ochre} />
          <div style={{ fontSize: 13.5, fontWeight: 700, color: C.ochreInk }}>{t.beneconf_ignore_title}</div>
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.ochre, marginTop: 5 }}>{t.beneconf_ignore_body}</div>
      </div>

      {confirm.isError && (
        <div
          role="alert"
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 14, padding: '12px 13px',
            border: `1px solid ${C.clayBorder2}`, borderRadius: 10, background: C.clayBg,
          }}
        >
          <Icon name="ph-fill ph-warning-circle" size={17} color={C.clay} />
          <span style={{ fontSize: 13, lineHeight: 1.45, color: C.clayInk }}>
            {confirm.error instanceof Error
              ? friendly(confirm.error, t.ph_beneconf_save_failed)
              : t.ph_beneconf_not_recorded}
          </span>
        </div>
      )}

      <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <button
          type="button"
          className="btn btn-lg btn-primary"
          style={{ width: '100%' }}
          disabled={confirm.isPending}
          onClick={yes}
        >
          {confirm.isPending && <Spinner size={16} color={C.surface} />}{t.beneconf_yes}
        </button>
        <button type="button" className="btn btn-md btn-secondary" style={{ width: '100%' }} onClick={() => go('benes')}>
          {t.beneconf_changed}
        </button>
      </div>
      <div style={{ marginTop: 12, textAlign: 'center', fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
        {t.beneconf_footnote}
      </div>
    </Screen>
  )
}

/** A face for a relation, without needing the API to send an icon name. */
function familyIcon(relation: string): string {
  const r = relation.toLowerCase()
  if (r.includes('spouse') || r.includes('wife') || r.includes('husband')) return 'ph ph-heart'
  if (r.includes('mother') || r.includes('father') || r.includes('parent')) return 'ph ph-user'
  return 'ph ph-baby'
}

export function FamilyScreen() {
  const { t } = usePhone()
  const { data: family, failed } = useLive(useDependants())
  const { data: summary } = useLive(useSummary())
  if (!family || !summary) {
    return (
      <Screen scroll>
        <ScreenTitle style={{ paddingTop: 12 }}>{t.fam_title}</ScreenTitle>
        {failed ? <NotLive what={t.sh_notlive_what_family_benefit} /> : <Sub><LoadingLine /></Sub>}
      </Screen>
    )
  }

  return (
    <Screen scroll>
      <ScreenTitle style={{ paddingTop: 12 }}>{t.fam_title}</ScreenTitle>
      <Sub>{t.fam_sub}</Sub>
      {failed && <NotLive what={t.sh_notlive_what_family_benefit} />}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 16 }}>
        {family.dependants.map((d) => (
          <div
            key={d.id}
            style={{
              padding: 16,
              border: `1.5px solid ${d.active ? C.gBorder : C.line}`,
              borderRadius: 12,
              background: d.active ? C.gTint : C.white,
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <Icon name={familyIcon(d.relation)} size={22} color={d.active ? C.g : C.faint} />
              <div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{d.name}</div>
                <div style={{ fontSize: 13, color: C.mut, marginTop: 1 }}>{d.relation}</div>
              </div>
            </div>
            <div style={{ fontSize: 13, color: d.active ? C.g : C.faint, fontWeight: 600 }}>
              {d.active ? 'On the record' : 'Removed'}
            </div>
          </div>
        ))}
        {/* Adding somebody happens on the web app where there is room to show
            the record. The phone lists and reassures — it used to offer an
            Add button that went nowhere, so the pointer is text now. */}
        <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, textAlign: 'center' }}>
          Add someone on the web app, where there is room to show the record.
        </div>
      </div>

      <div className="card" style={{ marginTop: 18, padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={{ fontSize: 14, color: C.mut }}>{t.new_total}</span>
          <span style={{ fontSize: 23, fontWeight: 700 }}>
            {naira(summary.benefit.contributionMinor)}
          </span>
        </div>
        <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 5 }}>{t.new_total_sub}</div>
      </div>
    </Screen>
  )
}

/**
 * The one line under "How it is shared".
 *
 * Says the arithmetic when it adds up and names the problem when it does not.
 * Derived from the set, because the member looking at this screen is the one
 * whose family it describes.
 */
function shareSummary(people: { name: string; sharePct: number }[], t: Strings): string {
  const paid = people.filter((b) => b.sharePct > 0)
  const unpaid = people.filter((b) => b.sharePct === 0)
  const total = paid.reduce((sum, b) => sum + b.sharePct, 0)

  if (unpaid.length === 1) return fill(t.beneconf_unshared_one, { name: unpaid[0].name })
  if (unpaid.length > 1) {
    return fill(t.beneconf_unshared_many, { names: unpaid.map((b) => b.name).join(', ') })
  }
  if (paid.length === 0) return 'Nobody is named yet. A benefit request cannot be paid until someone is.'
  // "60% + 40% = 100%". A total that is not 100 is worth showing as the sum it
  // actually is, because that is the number the member has to change.
  return `${paid.map((b) => `${b.sharePct}%`).join(' + ')} = ${total}%.`
}
