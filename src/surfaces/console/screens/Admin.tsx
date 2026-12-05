import { friendly } from '../../../api/problems'
import { Fragment, useEffect, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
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
import { reports, tone } from '../data'
import { useConsole } from '../state'
import {
  useAuditTrail, useBenefitAmounts, useBenefitAmountsHistory, useConsoleUsers, useReport,
  useResetDemoData, useSponsorDashboard, useStuckIntegrationCalls, useUpdateBenefitAmounts,
} from '../../../api/queries'
import { useAuth } from '../../../api/auth'
import { useApi } from '../../../api/provider'
import type { BenefitAmounts, ConsoleUser } from '../../../api/types'
import { LONG_MONTHS, NotLive, dayFirst, naira, useLive } from '../../../api/live'
import { initialsOf } from '../../../api/format'
import { fill, useT, type Strings } from '../../../i18n'
import { kindLabel } from './Assessing'

/**
 * When somebody was last here, in the words an admin uses.
 *
 * "Never signed in" is the one that matters: an account nobody has used is an
 * account nobody would notice being used.
 */
function lastSeen(t: Strings, at: string | null): string {
  if (!at) return t.con_adm_never
  const days = Math.floor((Date.now() - new Date(at).getTime()) / 86_400_000)
  if (days <= 0) return t.con_adm_today
  if (days === 1) return t.con_adm_yesterday
  if (days < 21) return fill(t.con_adm_days_ago, { days: String(days) })
  return dayFirst(at)
}

export function ConsoleSettings() {
  const t = useT()
  const { activeSponsorId, profile, sponsor } = useConsole()
  const { can, session } = useAuth()
  /* The demo reset below is scheme operations only: the permission alone
     (ROLES_MANAGE) would also offer it to the sponsor admin, and wiping the
     demo is the scheme operator's call, not the roster admin's. */
  const isOps = session?.role === 'csp_admin'
  /* The admin password reset is Ibrahim's alone: the sponsor admin runs the
     roster. Ops also holds ROLES_MANAGE and sees this list, but the server
     refuses an admin reset from anyone but the sponsor admin — the button is
     not shown for them either. */
  const isAdmin = session?.role === 'sponsor_admin'
  const [resetTarget, setResetTarget] = useState<ConsoleUser | null>(null)
  const { data: dash } = useLive(useSponsorDashboard(activeSponsorId || undefined))
  /*
   * The users list is the one read on this screen that needs ROLES_MANAGE.
   * The audit trail underneath needs only SPONSOR_READ, which a read-only
   * officer already holds (decision D19) — so the list is only asked for
   * when the session may see it, and a viewer never fires a request the
   * server would refuse. The screen renders the trail without the list.
   */
  const mayManageRoles = can('ROLES_MANAGE')
  const { data: people, failed: peopleFailed } = useLive(
    useConsoleUsers(mayManageRoles ? (dash?.sponsor.id ?? '') : ''),
  )
  const { data: trail, failed: trailFailed } = useLive(useAuditTrail(dash?.sponsor.id ?? ''))
  if (!dash || !trail) {
    return (
      <>
        <PageTitle>{t.con_nav_settings}</PageTitle>
        {trailFailed ? <NotLive what={t.sh_notlive_what_audit_trail} /> : <PageSub><LoadingLine /></PageSub>}
      </>
    )
  }

  const settings = [
    { k: t.con_adm_deduction_code, v: dash.sponsor.tag || profile.code, note: t.con_adm_code_note },
    { k: t.con_adm_cutoff, v: '5th', note: t.con_adm_cutoff_note },
    { k: t.con_adm_expected, v: '28th', note: t.con_adm_expected_note },
    { k: t.con_adm_grace, v: '60 days', note: t.con_adm_grace_note },
  ]

  return (
    <>
      <PageTitle>{t.con_nav_settings}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        {fill(t.con_adm_settings_sub, { name: dash.sponsor.name ?? sponsor?.org ?? t.con_ppl_this_mda })}
      </PageSub>
      {/* Roles are read-only in the demo: there is no endpoint to grant,
          change or revoke a role, so this screen lists who can do what and
          offers no controls to change it — "roles manage" means seeing the
          list, not editing it. */}
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.faint, marginTop: 8, maxWidth: 640 }}>
        {t.con_adm_roles_readonly}
      </div>

      {mayManageRoles && peopleFailed && <NotLive what={t.sh_notlive_what_list} />}

      {people && (
        <>
      <Kicker size={9.5} style={{ marginTop: 26 }}>{t.con_adm_people}</Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 7 }}>
        {people.users.map((u) => {
          /* Green for the two who move money between them, ochre for an
             account nobody has used, neutral for read-only. The colour is the
             authority, not the person. */
          const toneKind = u.disabled
            ? ('clay' as const)
            : u.lastSeenAt === null
              ? ('ochre' as const)
              : u.permissions.length > 1
                ? ('green' as const)
                : ('neutral' as const)
          const skin = tone(toneKind)
          return (
            <div
              key={u.id}
              style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px',
                border: `1px solid ${C.line7}`, borderRadius: 10, background: '#FDFDFB', flexWrap: 'wrap',
              }}
            >
              <div
                style={{
                  flex: 'none', width: 32, height: 32, borderRadius: '50%',
                  background: toneKind === 'neutral' ? C.hover : skin.bg,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 12, fontWeight: 700, color: toneKind === 'neutral' ? C.mut : skin.fg,
                }}
              >
                {initialsOf(u.name)}
              </div>
              <div style={{ flex: 1, minWidth: 150 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{u.name}</div>
                <div style={{ fontSize: 12, color: C.faint, marginTop: 1 }}>
                  {u.email ?? t.con_adm_no_email}
                </div>
              </div>
              <span
                style={{
                  flex: 'none', fontSize: 12.5, fontWeight: 600, color: toneKind === 'neutral' ? C.mut : skin.fg,
                  background: toneKind === 'neutral' ? C.white : skin.bg,
                  border: `1px solid ${toneKind === 'neutral' ? C.line : skin.bc}`,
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
                {u.disabled ? t.con_adm_disabled : lastSeen(t, u.lastSeenAt)}
              </span>
              {isAdmin && !u.disabled && session?.userId !== u.id && (
                <button
                  type="button"
                  onClick={() => setResetTarget(u)}
                  style={{
                    flex: 'none', padding: '6px 10px', borderRadius: 8,
                    border: `1px solid ${C.line}`, background: C.white, cursor: 'pointer',
                    fontSize: 12.5, fontWeight: 600, color: C.g,
                  }}
                >
                  {t.adm_pwd_reset_btn}
                </button>
              )}
            </div>
          )
        })}
      </div>
        </>
      )}
      {resetTarget && (
        <AdminResetForm user={resetTarget} onClose={() => setResetTarget(null)} />
      )}
      {!mayManageRoles && (
        <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.faint, marginTop: 22, maxWidth: 640 }}>
          {t.con_adm_not_manager}
        </div>
      )}

      {/* The control an internal auditor asks about first. */}
      <Panel pad={16} style={{ marginTop: 14, border: `1px solid ${C.gBorder}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Icon name="ph ph-users-three" size={17} color={C.g} />
          <div style={{ fontSize: 13.5, fontWeight: 700 }}>{t.con_adm_two_people}</div>
        </div>
        <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 5 }}>
          {t.con_adm_two_people_body}
        </div>
      </Panel>

      {/* The trail itself, not a promise that one exists.
          "Showing your working" is the whole design of the maker–checker rule,
          and a control an officer cannot see is one they have to take on
          trust — which is what an auditor is there to not do. */}
      <Kicker size={9.5} style={{ marginTop: 26 }}>
        {trail.entries.length > 0 ? t.con_adm_what_done : t.con_adm_nothing_recorded}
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
            {e.origin === 'demo-ippis-simulator' && (
              <Mono
                size={10.5}
                color={C.clayInk}
                style={{ flex: 'none', background: C.clayBg, borderRadius: 99, padding: '2px 7px' }}
              >
                {t.con_adm_simulator}
              </Mono>
            )}
            <span style={{ flex: 'none', fontSize: 12.5, color: C.mut }}>
              {e.actorName ?? t.con_adm_system}
            </span>
          </div>
        ))}
      </div>

      <Kicker size={9.5} style={{ marginTop: 26 }}>{t.con_adm_collection}</Kicker>
      <div
        style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(258px,1fr))',
          gap: 12, marginTop: 9, alignItems: 'start',
        }}
      >
        <Panel pad={16}>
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

        <Panel pad={16}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{t.con_adm_chase_title}</div>
          <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>{profile.chase}</div>
        </Panel>
      </div>

      {/* The benefit amounts (§8.8: scheme-rule configuration). The editor
          is the scheme admin's; anyone else who may open settings sees the
          figures read-only. */}
      <BenefitAmountsPanel />

      {/* The demo reset lives here, not on the outbox page: the outbox opens
          in a second tab with no session, and a reset needs a signed-in
          officer behind it. Ops only — see isOps above. */}
      {isOps && <DemoResetPanel />}

      {/* Every signed-in officer's own password, on the same screen in the
          console and the scheme admin console — this component is shared. */}
      <ChangePasswordCard />
    </>
  )
}

/**
 * What each benefit pays, and the one place it changes.
 *
 * The figures come from the served configuration, not from a constant in
 * this build: an amount saved here is the amount the member's benefit
 * request flow and the benefit officer's decision screen show on next load,
 * with no redeploy. Every change is written to the change history below and
 * to the audit trail, with who changed it and why.
 */
/**
 * The tier a contribution buys, by the proposal's names (§8). An unknown
 * contribution keeps just the figure — a tier the scheme adds later still
 * renders, without a name the build has to guess.
 */
function tierName(t: Strings, contribution: number): string {
  switch (contribution) {
    case 1500: return t.adm_ben2_tier_basic
    case 2500: return t.adm_ben2_tier_standard
    case 4000: return t.adm_ben2_tier_enhanced
    case 6000: return t.adm_ben2_tier_executive
    default: return ''
  }
}

/**
 * One amount in the benefit-amounts table.
 *
 * The figures are whole naira, so the field shows them grouped (₦3,000,000)
 * when it is not being edited and plain digits while it is — typing a comma
 * is not the officer's job. The ₦ sits inside the field, not in the label,
 * so the label stays one line; a count (maximum weeks) has no ₦. The field
 * is styled exactly like the password fields on this page — one input style
 * on the settings page — because the `field` class it used to carry has no
 * definition anywhere in the app, and the amounts were rendering as bare
 * browser-default boxes. Read-only officers see the same grouped figure in
 * a disabled field.
 */
function AmountInput({ value, onChange, disabled, money }: {
  value: number
  onChange: (n: number) => void
  disabled: boolean
  money: boolean
}) {
  const [focused, setFocused] = useState(false)
  const shown = value === 0 ? '' : focused ? String(value) : value.toLocaleString('en-NG')
  return (
    <span style={{ position: 'relative', display: 'block' }}>
      {money && (
        <span
          style={{
            position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)',
            fontSize: 14, color: C.mut, pointerEvents: 'none',
          }}
        >
          ₦
        </span>
      )}
      <input
        inputMode="numeric"
        value={shown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(Number(e.target.value.replace(/[^\d]/g, '') || '0'))}
        disabled={disabled}
        style={{
          width: '100%', boxSizing: 'border-box', padding: '11px 12px',
          paddingLeft: money ? 27 : 12,
          border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 14, background: C.white,
        }}
      />
    </span>
  )
}

function BenefitAmountsPanel() {
  const t = useT()
  const { can } = useAuth()
  const { data: amounts, failed } = useLive(useBenefitAmounts())
  const { data: history } = useLive(useBenefitAmountsHistory())
  const save = useUpdateBenefitAmounts()
  const mayEdit = can('BENEFIT_AMOUNTS_MANAGE')

  const [draft, setDraft] = useState<BenefitAmounts | null>(null)
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<unknown>(null)

  // Seeded from the served figures the first time they arrive — and only
  // then, so typing is never overwritten by a refetch. A served configuration
  // from before the new kinds existed leaves their fields empty rather than
  // guessed: the admin fills them in and saves.
  useEffect(() => {
    if (amounts && draft === null) {
      setDraft({
        ...amounts,
        accidental_death: amounts.accidental_death ?? {},
        education_support: amounts.education_support ?? 0,
        temporary_disability: amounts.temporary_disability ?? { weekly: 0, max_weeks: 0 },
      })
    }
  }, [amounts, draft])

  if (!amounts || !draft) {
    return (
      <>
        <Kicker size={9.5} style={{ marginTop: 26 }}>{t.adm_ben2_title}</Kicker>
        {failed
          ? <NotLive what={t.adm_ben2_title} />
          : <div style={{ fontSize: 13, color: C.faint, marginTop: 9 }}><LoadingLine /></div>}
      </>
    )
  }

  const tieredKinds = ['death', 'accidental_death', 'disability', 'accident', 'sickness'] as const
  const tiers = Object.keys(draft.death).map(Number).sort((a, b) => a - b)
  const invalid =
    tieredKinds.some((k) => tiers.some((c) => !(draft[k]?.[String(c)] > 0))) ||
    !(draft.funeral_advance > 0) ||
    !(draft.education_support > 0) ||
    !(draft.temporary_disability.weekly > 0) ||
    !(draft.temporary_disability.max_weeks >= 1)
  const dirty = JSON.stringify(draft) !== JSON.stringify(amounts) || note.trim() !== ''

  const setTier = (kind: (typeof tieredKinds)[number], contribution: number, n: number) => {
    setDraft({ ...draft, [kind]: { ...(draft[kind] ?? {}), [String(contribution)]: n } })
    setSaved(false)
    setSaveError(null)
  }

  const setFlat = (patch: Partial<BenefitAmounts>) => {
    setDraft({ ...draft, ...patch })
    setSaved(false)
    setSaveError(null)
  }

  const submit = () => {
    if (!mayEdit || save.isPending || invalid) return
    setSaveError(null)
    save.mutate(
      { ...draft, note: note.trim() || undefined },
      {
        onSuccess: (next) => {
          setDraft({
            ...next,
            accidental_death: next.accidental_death ?? {},
            education_support: next.education_support ?? 0,
            temporary_disability: next.temporary_disability ?? { weekly: 0, max_weeks: 0 },
          })
          setNote('')
          setSaved(true)
        },
        onError: (err) => setSaveError(err),
      },
    )
  }

  return (
    <>
      <Kicker size={9.5} style={{ marginTop: 26 }}>{t.adm_ben2_title}</Kicker>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640, marginTop: 6 }}>
        {t.adm_ben2_sub}
      </PageSub>
      {!mayEdit && (
        <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.faint, marginTop: 8, maxWidth: 640 }}>
          {t.adm_ben2_readonly}
        </div>
      )}

      <Panel pad={16} style={{ marginTop: 12 }}>
        {/* One grid for the whole table: the header row and every benefit row
            share the same columns — a fixed label column and four equal tier
            columns — so a tier's inputs line up down the page and every row's
            inputs share a top edge. On a narrow screen the table scrolls
            sideways rather than restacking: the same answer the Table
            component gives for five columns. */}
        <div style={{ overflowX: 'auto' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(148px, 0.9fr) repeat(4, minmax(100px, 1fr))',
              columnGap: 10, minWidth: 600,
            }}
          >
            <div />
            {tiers.map((c) => (
              <div key={c} style={{ padding: '2px 0 10px' }}>
                {tierName(t, c) !== '' && (
                  <div style={{ fontSize: 12.5, fontWeight: 700 }}>{tierName(t, c)}</div>
                )}
                <div style={{ fontSize: 11.5, color: C.mut, marginTop: 1 }}>
                  {fill(t.adm_ben2_tier, { contribution: `₦${c.toLocaleString('en-NG')}` })}
                </div>
              </div>
            ))}
            {tieredKinds.map((kind) => (
              <Fragment key={kind}>
                <div
                  style={{
                    alignSelf: 'center', fontSize: 13, fontWeight: 600, padding: '11px 0',
                    borderTop: `1px solid ${C.line7}`,
                  }}
                >
                  {kindLabel(t, kind)}
                </div>
                {tiers.map((c) => (
                  <div key={c} style={{ padding: '11px 0', borderTop: `1px solid ${C.line7}` }}>
                    <AmountInput
                      value={draft[kind]?.[String(c)] ?? 0}
                      onChange={(n) => setTier(kind, c, n)}
                      disabled={!mayEdit}
                      money
                    />
                  </div>
                ))}
              </Fragment>
            ))}
          </div>
        </div>
        {/* The flat amounts: their own group under the table, two columns by
            two, so every label is one line and every input sits on the same
            line as its neighbour. The full meaning lives in the heading and
            the caption, so the cell labels stay short. */}
        <div style={{ borderTop: `1px solid ${C.line7}`, marginTop: 4, paddingTop: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{t.adm_ben2_flats_title}</div>
          <div style={{ fontSize: 12, lineHeight: 1.5, color: C.mut, marginTop: 3, maxWidth: 640 }}>
            {t.adm_ben2_flats_sub}
          </div>
          <div
            style={{
              display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 10, marginTop: 12,
            }}
          >
            <label style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 11.5, color: C.mut, marginBottom: 4, whiteSpace: 'nowrap' }}>
                {t.adm_ben2_funeral_label}
              </span>
              <AmountInput
                value={draft.funeral_advance}
                onChange={(n) => setFlat({ funeral_advance: n })}
                disabled={!mayEdit}
                money
              />
            </label>
            <label style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 11.5, color: C.mut, marginBottom: 4, whiteSpace: 'nowrap' }}>
                {t.adm_ben2_education_short}
              </span>
              <AmountInput
                value={draft.education_support}
                onChange={(n) => setFlat({ education_support: n })}
                disabled={!mayEdit}
                money
              />
            </label>
            <label style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 11.5, color: C.mut, marginBottom: 4, whiteSpace: 'nowrap' }}>
                {t.adm_ben2_weekly_short}
              </span>
              <AmountInput
                value={draft.temporary_disability.weekly}
                onChange={(n) => setFlat({
                  temporary_disability: { ...draft.temporary_disability, weekly: n },
                })}
                disabled={!mayEdit}
                money
              />
            </label>
            <label style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 11.5, color: C.mut, marginBottom: 4, whiteSpace: 'nowrap' }}>
                {t.adm_ben2_max_weeks_short}
              </span>
              <AmountInput
                value={draft.temporary_disability.max_weeks}
                onChange={(n) => setFlat({
                  temporary_disability: { ...draft.temporary_disability, max_weeks: n },
                })}
                disabled={!mayEdit}
                money={false}
              />
            </label>
          </div>
        </div>

        {mayEdit && (
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
            <label style={{ flex: '1 1 260px', minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 11.5, color: C.mut, marginBottom: 4 }}>
                {t.adm_ben2_note_label}
              </span>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t.adm_ben2_note_ph}
                style={{ ...pwdInput }}
              />
            </label>
            <button
              type="button"
              className="btn btn-primary"
              style={{ height: 42, padding: '0 18px', fontSize: 14 }}
              disabled={!dirty || invalid || save.isPending}
              onClick={submit}
            >
              {save.isPending && <Spinner size={15} color={C.surface} />}{save.isPending ? t.con_sched_sending : t.adm_ben2_save}
            </button>
            {saved && (
              <span style={{ fontSize: 12.5, color: C.gd, paddingBottom: 12 }}>{t.adm_ben2_saved}</span>
            )}
          </div>
        )}
        {saveError != null && (
          <div
            style={{
              marginTop: 11, padding: '12px 14px', borderRadius: 10,
              border: `1px solid ${C.clay}`, background: C.clayBg,
              fontSize: 13, lineHeight: 1.5, color: C.clayInk,
            }}
          >
            {friendly(saveError, t.con_as_refused)}
          </div>
        )}
      </Panel>

      {/* The change history (§8.8): who changed what, from what, and why. */}
      {history && (
        <>
          <Kicker size={9.5} style={{ marginTop: 22 }}>{t.adm_ben2_history}</Kicker>
          {history.entries.length === 0 ? (
            <div style={{ fontSize: 12.5, color: C.faint, marginTop: 9 }}>{t.adm_ben2_history_empty}</div>
          ) : (
            <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {history.entries.slice(0, 8).map((e, i) => (
                <div
                  key={`${e.changedAt}-${i}`}
                  style={{
                    display: 'flex', alignItems: 'baseline', gap: 12, padding: '11px 14px',
                    border: `1px solid ${C.line7}`, borderRadius: 10, background: '#FDFDFB', flexWrap: 'wrap',
                  }}
                >
                  <Mono size={11.5} color={C.faint} style={{ flex: 'none', minWidth: 92 }}>
                    {dayFirst(e.changedAt)}
                  </Mono>
                  <span style={{ flex: 1, minWidth: 180, fontSize: 13 }}>
                    {kindLabel(t, e.kind)}
                    {e.contributionNaira != null
                      ? ` · ${fill(t.adm_ben2_tier, { contribution: String(e.contributionNaira) })}`
                      : ` · ${t.adm_ben2_flat}`}
                    {' · '}
                    {e.previousAmountNaira == null ? '—' : naira(e.previousAmountNaira * 100)}
                    {' → '}
                    {naira(e.newAmountNaira * 100)}
                    {e.note ? ` · ${e.note}` : ''}
                  </span>
                  <span style={{ flex: 'none', fontSize: 12.5, color: C.mut }}>
                    {e.changedBy ?? t.con_adm_system}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </>
  )
}

const pwdLabel = {
  display: 'block', fontSize: 12, fontWeight: 600, color: C.mut,
  margin: '12px 0 6px', textTransform: 'uppercase', letterSpacing: '.05em',
} as const
const pwdInput = {
  width: '100%', boxSizing: 'border-box', padding: '11px 12px',
  border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 15,
} as const

/**
 * The signed-in officer's own password.
 *
 * The current password must be given: a session alone is not proof the
 * person at the keyboard is the officer, on a shared office machine. This
 * card is shared by the console and the scheme admin console, so it is the
 * admin equivalent too — one component, one endpoint, both apps.
 */
function ChangePasswordCard() {
  const t = useT()
  const { api } = useApi()
  const [current, setCurrent] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!api) return
    if (pw.length < 8) {
      setMsg({ ok: false, text: t.con_pwd_min })
      return
    }
    if (pw !== pw2) {
      setMsg({ ok: false, text: t.con_pwd_mismatch })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      await api.changeOfficerPassword(current, pw)
      setMsg({ ok: true, text: t.con_pwd_changed })
      setCurrent('')
      setPw('')
      setPw2('')
    } catch (e: unknown) {
      setMsg({ ok: false, text: friendly(e, t.con_pwd_err_change) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel pad={16} style={{ marginTop: 26 }}>
      <div style={{ fontSize: 14, fontWeight: 700 }}>{t.con_pwd_change_title}</div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
        {t.con_pwd_change_sub}
      </div>
      <label htmlFor="pwd-current" style={pwdLabel}>{t.con_pwd_current}</label>
      <input
        id="pwd-current"
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        style={pwdInput}
      />
      <label htmlFor="pwd-change-new" style={pwdLabel}>{t.con_pwd_new}</label>
      <input
        id="pwd-change-new"
        type="password"
        autoComplete="new-password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        style={pwdInput}
      />
      <p style={{ fontSize: 12.5, color: C.faint, margin: '6px 0 0' }}>{t.con_pwd_min}</p>
      <label htmlFor="pwd-change-confirm" style={pwdLabel}>{t.con_pwd_confirm}</label>
      <input
        id="pwd-change-confirm"
        type="password"
        autoComplete="new-password"
        value={pw2}
        onChange={(e) => setPw2(e.target.value)}
        style={pwdInput}
      />
      {msg && (
        <div style={{ fontSize: 13, lineHeight: 1.45, marginTop: 12, color: msg.ok ? C.gd : C.clayInk }}>
          {msg.text}
        </div>
      )}
      <button
        type="button"
        className="btn btn-primary"
        style={{ marginTop: 16 }}
        disabled={busy || !current || !pw || !pw2}
        onClick={() => void submit()}
      >
        {busy && <Spinner size={16} color={C.surface} />}{t.con_pwd_change_btn}
      </button>
    </Panel>
  )
}

/**
 * Reset another officer's password, for the scheme administrator (Ibrahim).
 *
 * The admin sets the new password directly and tells the officer what it is
 * out of band — there is no temporary-password step, and no email is sent
 * from here. The server refuses anyone but the sponsor admin, a disabled
 * account, a member row, and the admin resetting their own password (that
 * goes through change-password, where the current one is checked).
 */
function AdminResetForm({ user, onClose }: { user: ConsoleUser; onClose: () => void }) {
  const t = useT()
  const { api } = useApi()
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!api) return
    if (pw.length < 8) {
      setMsg({ ok: false, text: t.con_pwd_min })
      return
    }
    if (pw !== pw2) {
      setMsg({ ok: false, text: t.con_pwd_mismatch })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      await api.adminResetOfficerPassword(user.id, pw)
      setMsg({ ok: true, text: fill(t.adm_pwd_reset_done, { name: user.name }) })
      setPw('')
      setPw2('')
    } catch (e: unknown) {
      setMsg({ ok: false, text: friendly(e, t.adm_pwd_err_reset) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel pad={16} style={{ marginTop: 16 }}>
      <div style={{ fontSize: 14, fontWeight: 700 }}>
        {fill(t.adm_pwd_reset_for, { name: user.name })}
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
        {t.adm_pwd_reset_sub}
      </div>
      <label htmlFor="pwd-admin-new" style={pwdLabel}>{t.con_pwd_new}</label>
      <input
        id="pwd-admin-new"
        type="password"
        autoComplete="new-password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        style={pwdInput}
      />
      <p style={{ fontSize: 12.5, color: C.faint, margin: '6px 0 0' }}>{t.con_pwd_min}</p>
      <label htmlFor="pwd-admin-confirm" style={pwdLabel}>{t.con_pwd_confirm}</label>
      <input
        id="pwd-admin-confirm"
        type="password"
        autoComplete="new-password"
        value={pw2}
        onChange={(e) => setPw2(e.target.value)}
        style={pwdInput}
      />
      {msg && (
        <div style={{ fontSize: 13, lineHeight: 1.45, marginTop: 12, color: msg.ok ? C.gd : C.clayInk }}>
          {msg.text}
        </div>
      )}
      <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !pw || !pw2}
          onClick={() => void submit()}
        >
          {busy && <Spinner size={16} color={C.surface} />}{t.adm_pwd_reset_btn}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          {t.back}
        </button>
      </div>
    </Panel>
  )
}

const RESET_PHRASE = 'RESET DEMO DATA'

/**
 * Wipe this demo database and re-seed it from empty.
 *
 * Restarts no longer wipe anything — the seed runs only on an empty database —
 * so this is the only way back to a clean demo, and it is deliberately hard to
 * do by accident: it is labelled DEMO throughout, it is offered only to scheme
 * operations, and the officer has to type the phrase rather than click a
 * button. What it wipes is everything the seed owns, including anything
 * demo-created since the last seed: batches, schedules, returns, proposals,
 * resolutions, benefit cases and the audit trail. The fresh seed restores the
 * December batch flow ready to run again (build → authorise → submit → return
 * → reconcile), and the reset itself is the first row of the new audit trail.
 */
function DemoResetPanel() {
  const t = useT()
  const reset = useResetDemoData()
  const [arming, setArming] = useState(false)
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const done = reset.data ?? null
  const matches = typed === RESET_PHRASE

  const run = () => {
    if (!matches || reset.isPending) return
    setProblem(null)
    reset.mutate(RESET_PHRASE, {
      onSuccess: () => {
        setArming(false)
        setTyped('')
      },
      onError: (e) => setProblem(friendly(e, t.con_adm_reset_fail)),
    })
  }

  // The reset keeps its clay border — it wipes the demo — but it is a Panel
  // like every other section on this page now, full width, same padding and
  // radius, not a narrower box of its own.
  return (
    <Panel pad={16} style={{ marginTop: 26, border: `1px solid ${C.clayBorder2}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{t.con_adm_reset}</div>
        <Mono
          size={10}
          color={C.ochreInk}
          style={{ background: C.ochreBg, border: `1px solid ${C.ochreBorder}`, borderRadius: 99, padding: '3px 9px', letterSpacing: '.1em' }}
        >
          {t.con_adm_demo_only}
        </Mono>
      </div>
      <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 6 }}>
        {fill(t.con_adm_reset_body, {
          counts: fill(t.con_adm_reset_counts, {
            sponsors: String(done?.sponsors ?? 5),
            members: String(done?.members ?? 170),
          }),
        })}
      </div>

      {done && (
        <div
          role="status"
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '11px 12px',
            border: `1px solid ${C.gBorder}`, borderRadius: 10, background: C.gTint,
          }}
        >
          <Icon name="ph-fill ph-check-circle" size={16} color={C.g} />
          <span style={{ flex: 1, fontSize: 12.5, lineHeight: 1.45, color: C.gd }}>
            {fill(t.con_adm_reset_done, {
              counts: fill(t.con_adm_reset_counts, {
                sponsors: String(done.sponsors),
                members: String(done.members),
              }),
            })}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 'none', height: 34, padding: '0 12px', fontSize: 12.5 }}
            onClick={() => window.location.reload()}
          >
            {t.con_adm_reload}
          </button>
        </div>
      )}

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

      {!done && !arming && (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ marginTop: 13, height: 38, padding: '0 14px', fontSize: 13 }}
          onClick={() => setArming(true)}
        >
          {t.con_adm_reset_btn}
        </button>
      )}

      {!done && arming && (
        <div style={{ marginTop: 13 }}>
          <label htmlFor="demo-reset-confirm" style={{ display: 'block', fontSize: 12.5, fontWeight: 600, color: C.clayInk }}>
            {fill(t.con_adm_reset_type, { phrase: RESET_PHRASE })}
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <input
              id="demo-reset-confirm"
              type="text"
              value={typed}
              autoComplete="off"
              placeholder={RESET_PHRASE}
              onChange={(e) => setTyped(e.target.value)}
              disabled={reset.isPending}
              style={{
                flex: 1, minWidth: 220, height: 38, padding: '0 11px', borderRadius: 8,
                border: `1px solid ${C.clayBorder2}`, background: C.white,
                fontSize: 13, color: C.ink, fontFamily: 'inherit',
              }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              style={{
                height: 38, padding: '0 14px', fontSize: 13, fontWeight: 700,
                color: matches ? C.clayInk : C.mut,
                background: matches ? C.clayBg : C.white,
                borderColor: matches ? C.clay : undefined,
              }}
              disabled={!matches || reset.isPending}
              title={!matches ? fill(t.con_adm_reset_type_title, { phrase: RESET_PHRASE }) : undefined}
              onClick={run}
            >
              {reset.isPending && <Spinner size={14} />}{reset.isPending ? t.con_adm_resetting : t.con_adm_wipe}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 38, padding: '0 14px', fontSize: 13 }}
              disabled={reset.isPending}
              onClick={() => {
                setArming(false)
                setTyped('')
                setProblem(null)
              }}
            >
              {t.con_cancel}
            </button>
          </div>
        </div>
      )}
    </Panel>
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

const PRESET_IDS: Exclude<RangePreset, 'custom'>[] = ['3m', '6m', '12m', 'ytd', 'all']

/** Preset labels, in the active locale. */
function presetLabel(t: Strings, id: Exclude<RangePreset, 'custom'>): string {
  switch (id) {
    case '3m': return t.con_adm_last3m
    case '6m': return t.con_adm_last6m
    case '12m': return t.con_adm_last12m
    case 'ytd': return t.con_adm_ytd
    case 'all': return t.con_adm_all_history
  }
}

export function ConsoleReports() {
  const t = useT()
  const { activeSponsorId, isBackOffice, selectSponsor } = useConsole()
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
      ? t.con_adm_all_history
      : fromMonth && toMonth
        ? `${monthLabel(fromMonth)} – ${monthLabel(toMonth)}`
        : fromMonth
          ? fill(t.con_adm_from_month, { month: monthLabel(fromMonth) })
          : fill(t.con_adm_through_month, { month: monthLabel(toMonth) })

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
          setProblem(friendly(e, t.con_adm_report_fail)),
        onSettled: () => setTaking(null),
      },
    )
  }

  return (
    <>
      <PageTitle>{t.con_nav_reports}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 680 }}>
        {fill(t.con_adm_reports_sub, { rest: dash ? ` · ${dash.sponsor.name}` : '' })}
      </PageSub>

      <Panel pad={14} style={{ marginTop: 18 }}>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Kicker size={9.5} style={{ marginRight: 4 }}>{t.con_adm_date_range}</Kicker>
            {PRESET_IDS.map((id) => {
              const on = preset === id
              return (
                <button
                  key={id}
                  type="button"
                  className="chip"
                  onClick={() => applyPreset(id)}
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
                  {presetLabel(t, id)}
                </button>
              )
            })}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <label htmlFor="report-from-month" style={{ fontSize: 12, fontWeight: 600, color: C.mut }}>
                {t.con_adm_from}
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
                {t.con_adm_to}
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

            {/*
             * No MDA picker here: the shell's picker is the one ministry
             * picker (change 20), and this screen follows the ministry it
             * names. A second picker on this screen was a second truth
             * about which ministry the reports were for.
             */}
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
        {fill(t.con_adm_analytics, { range: rangeSummary.toUpperCase() })}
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
        {fill(t.con_adm_audit_exports, { range: rangeSummary.toUpperCase() })}
      </Kicker>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 268px), 1fr))',
          gap: 10,
          marginTop: 9,
        }}
      >
        {reports(t).map((rp) => {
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
                  aria-label={fill(t.con_adm_download_csv_for, { title: rp.title })}
                  style={{ flex: 1, minWidth: 96, height: 40, padding: '0 13px', fontSize: 13, gap: 6 }}
                  disabled={taking !== null || sponsorId === ''}
                  title={
                    sponsorId === ''
                      ? t.con_adm_still_loading
                      : undefined
                  }
                  onClick={() => take(rp.kind)}
                >
                  <Icon name="ph ph-download-simple" size={15} color={C.ink} />
                  {taking === rp.kind ? t.con_adm_taking : t.con_adm_download_csv}
                </button>
              </div>
            </div>
          )
        })}
      </div>

    </>
  )
}

/**
 * How long a call has been stuck, in the words Ops uses when they chase it.
 */
function ageOf(t: Strings, startedAt: string): string {
  const ms = Date.now() - new Date(startedAt).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  const mins = Math.floor(ms / 60_000)
  if (mins < 1) return t.con_adm_just_now
  if (mins < 60) return fill(t.con_adm_min_ago, { s: mins === 1 ? '' : 's', mins: String(mins) })
  const hours = Math.floor(mins / 60)
  if (hours < 24) return fill(t.con_adm_hour_ago, { s: hours === 1 ? '' : 's', hours: String(hours) })
  const days = Math.floor(hours / 24)
  return fill(t.con_adm_day_ago, { s: days === 1 ? '' : 's', days: String(days) })
}

/**
 * Calls to outside systems that are stuck or failed, for scheme operations.
 *
 * Decision D18. The list is read-only on purpose: a payout that timed out
 * sits here as `attempting`, and until a person checks with the bank and
 * decides, that benefit case is neither paid nor safe to pay again. There is
 * no replay button — replaying a payout is a decision with a bank statement
 * behind it, not a click — and no way to re-send a call from this screen.
 *
 * The endpoint refuses any session that is not scheme operations, and the
 * query only fires for Ops, so another role opening this screen sees the
 * explanation instead of a request the server would refuse.
 *
 * Not wired into the navigation yet: the screen id, URLs and nav entry live
 * in the nav files, which belong to the coordinator this round. Wire
 * `ConsoleStuckCalls` into the SCREENS maps once the `stuck` screen exists
 * there; until then this screen is built and verified but unreachable.
 */
export function ConsoleStuckCalls() {
  const { session } = useAuth()
  const t = useT()
  const { data, failed } = useLive(useStuckIntegrationCalls())
  const isOps = session?.role === 'csp_admin'

  if (!isOps) {
    return (
      <>
        <PageTitle>{t.adm_nav_stuck}</PageTitle>
        <PageSub style={{ lineHeight: 1.55, maxWidth: 660 }}>
          {t.con_adm_stuck_sub}
        </PageSub>
        <div
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 16, padding: '14px 15px',
            border: `1px solid ${C.line}`, borderRadius: 12, background: C.white, maxWidth: 660,
          }}
        >
          <Icon name="ph-fill ph-info" size={16} color={C.mut} style={{ marginTop: 1 }} />
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut }}>
            {t.con_adm_stuck_ops_only}
          </div>
        </div>
      </>
    )
  }

  if (!data) {
    return (
      <>
        <PageTitle>{t.adm_nav_stuck}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_list} /> : <PageSub><LoadingLine /></PageSub>}
      </>
    )
  }

  return (
    <>
      <PageTitle>{t.adm_nav_stuck}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 680 }}>
        {t.con_adm_stuck_sub_ops}
      </PageSub>

      <div
        style={{
          display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 16, padding: '14px 15px',
          border: `1px solid ${C.gBorder}`, borderRadius: 12, background: C.gTint, maxWidth: 680,
        }}
      >
        <Icon name="ph-fill ph-info" size={16} color={C.g} style={{ marginTop: 1 }} />
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.gd }}>
          {t.con_adm_stuck_readonly}
        </div>
      </div>

      {failed && <NotLive what={t.sh_notlive_what_list} />}

      <Kicker size={9.5} style={{ marginTop: 24 }}>
        {data.calls.length > 0 ? fill(t.con_adm_stuck_count, { n: String(data.calls.length) }) : t.con_adm_nothing_stuck}
      </Kicker>
      <div style={{ marginTop: 9, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {data.calls.map((call) => {
          const isFailed = call.state === 'failed'
          return (
            <div
              key={call.id}
              style={{ padding: 15, border: `1px solid ${isFailed ? C.clay : C.ochreBorder}`, borderRadius: 11, background: C.white }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 180 }}>
                  <span style={{ display: 'block', fontSize: 14, fontWeight: 600 }}>
                    {call.system} · {call.operation}
                  </span>
                  <span style={{ display: 'block', fontSize: 12, color: C.faint, marginTop: 1 }}>
                    <Mono size={11.5} color={C.faint}>{call.subject}</Mono>
                    {' '}· {fill(t.con_adm_started, { date: dayFirst(call.startedAt) })}
                    {ageOf(t, call.startedAt) ? ` (${ageOf(t, call.startedAt)})` : ''}
                    {' '}· {fill(t.con_adm_attempt, { n: String(call.attempt) })}
                  </span>
                </span>
                <span
                  style={{
                    flex: 'none', fontSize: 12.5, fontWeight: 600,
                    color: isFailed ? C.clayInk : C.ochreInk,
                    background: isFailed ? C.clayBg : C.ochreBg,
                    border: `1px solid ${isFailed ? C.clay : C.ochreBorder}`,
                    borderRadius: 99, padding: '4px 11px',
                  }}
                >
                  {isFailed ? t.con_adm_failed : t.con_adm_stuck_trying}
                </span>
              </div>
              {call.error && (
                <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 9, wordBreak: 'break-word' }}>
                  {call.error}
                </div>
              )}
            </div>
          )
        })}
        {data.calls.length === 0 && (
          <div style={{ fontSize: 13.5, color: C.mut, padding: '14px 0' }}>
            {t.con_adm_nothing_stuck_body}
          </div>
        )}
      </div>
    </>
  )
}
