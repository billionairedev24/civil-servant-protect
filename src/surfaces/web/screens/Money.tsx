import { useRef, useState } from 'react'
import { Icon } from '../../../components/Icon'
import { LoadingLine, Spinner } from '../../../components/Spinner'
import { Kicker, Mono } from '../../../components/primitives'
import { C, MONO } from '../../../theme/tokens'
import { BENE_RULES } from '../data'
import {
  useBeneficiaries, useConfirmBeneficiaries, useContributions, useMyMandate,
  useReplaceBeneficiaries, useSummary,
} from '../../../api/queries'
import { fill } from '../../../i18n'
import { NotLive, dayFirst, naira, periodLabel, titleCase, useLive } from '../../../api/live'
import { ApiError } from '../../../api/client'
import { downloadCsv } from '../../../api/csv'
import { PageSub, PageTitle, Panel, StatusPill, Table, TableHead } from '../../../components/surface'
import { useWeb } from '../state'

/**
 * Contributions. The whole ledger in one table — the phone can only show a
 * sparkline and the last four rows.
 *
 * The framing matters as much as the data: a missing month is almost never the
 * member's fault on payroll, and the screen says so rather than leaving
 * them to assume they are in arrears.
 */
export function WebContributions() {
  const { t, sponsor, late, filter, set } = useWeb()
  const sponsorLate = late
  const { data: ledger, failed } = useLive(useContributions())
  const { data: summary } = useLive(useSummary())
  /* The deduction mandate: status, contribution, from when. A 404 means the
     member has no mandate yet — nothing is deducted — which is a state, not a
     failure, so it renders as a line rather than as an error. */
  const mandateQuery = useMyMandate()
  const mandate = mandateQuery.data
  const noMandate = mandateQuery.error instanceof ApiError && mandateQuery.error.status === 404
  if (!ledger || !summary) {
    return (
      <div className="rise page">
        <PageTitle>{t.paid_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_contributions} /> : <PageSub><LoadingLine /></PageSub>}
      </div>
    )
  }
  const template = '1fr 1.5fr 1.2fr .9fr 1fr'

  /* The statement is the ledger on this screen, as a file. There is no
     statement endpoint — the rows are already here — so the download is
     built from them, with the same amount the table shows for a month still
     waiting. */
  const downloadStatement = () =>
    downloadCsv(
      'contribution-statement.csv',
      ['Month', 'Source', 'Reference', 'Amount (NGN)', 'Status'],
      ledger.rows.map((r) => [
        periodLabel(r.period),
        sponsor?.short ?? '',
        r.railRef ?? '',
        ((r.status === 'confirmed' ? r.amountMinor : outstandingMinor) / 100).toFixed(2),
        statusOf(r),
      ]),
    )

  /* Statuses the member reads, from the row's own state. The English kinds
     stay as the ledger's own values (the CSV download writes them as-is);
     the pill renders the translated label. */
  const statusOf = (r: (typeof ledger.rows)[number]): 'Received' | 'Pending' =>
    r.status !== 'confirmed' ? 'Pending' : 'Received'

  /* The mandate's own state — active, suspended, or ended — in words. An
     unknown value falls back to itself rather than a blank. */
  const mandateStatus = (status: string): string =>
    status === 'suspended' ? t.mw_mandate_suspended : status === 'ended' ? t.mw_mandate_ended : t.mw_mandate_active

  const received = ledger.rows.filter((r) => statusOf(r) === 'Received').length
  const pending = ledger.rows.filter((r) => statusOf(r) === 'Pending').length
  const outstandingMinor = ledger.rows.find((r) => r.status === 'confirmed')?.amountMinor ?? 0

  const rows =
    filter === 0
      ? ledger.rows
      : ledger.rows.filter((r) => statusOf(r) === (['', 'Received', 'Pending'][filter]))

  const stats = [
    { label: t.mw_paid_to_date, value: naira(ledger.totals.paidMinor), sub: t.across_months, alert: false },
    {
      label: t.mw_months_paid,
      value: `${ledger.totals.monthsCovered} / ${ledger.rows.length}`,
      sub: fill(t.mw_no_gap, { period: periodLabel(ledger.rows[ledger.rows.length - 1]?.period) }),
      alert: false,
    },
    sponsorLate
      ? {
          label: t.mw_outstanding,
          value: naira(outstandingMinor),
          sub: fill(t.mw_outstanding_sub, { period: periodLabel(summary.collection.lastPeriod) }),
          alert: true,
        }
      : {
          label: t.mw_next_collection,
          value: dayFirst(summary.collection.nextDate),
          sub: t.mw_from_next_payslip,
          alert: false,
        },
  ]

  const filters: [string, string][] = [
    [t.mw_all, String(ledger.rows.length)],
    [t.mw_status_received, String(received)],
    [t.mw_status_pending, String(pending)],
    [t.mw_filter_adjustments, String(ledger.rows.filter((r) => r.status === 'reversed').length)],
  ]

  return (
    <div className="rise page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 20 }}>
        <div>
          <PageTitle>{t.paid_title}</PageTitle>
          <PageSub>{t.paid_sub}</PageSub>
        </div>
        <button type="button" className="btn btn-md btn-secondary" style={{ gap: 8 }} onClick={downloadStatement}>
          <Icon name="ph ph-download-simple" size={16} color={C.g} />
          {t.download}
        </button>
      </div>

      {failed && <NotLive what={t.sh_notlive_what_contributions} />}

      {mandate && (
        <Panel pad={17} style={{ marginTop: 16 }}>
          <Kicker size={9.5}>{t.mw_mandate_title}</Kicker>
          <div style={{ fontSize: 14.5, fontWeight: 600, marginTop: 7 }}>
            {mandateStatus(mandate.status)} · {naira(mandate.contributionMinor)} {t.mw_a_month}
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 4 }}>
            {fill(t.mw_mandate_line, { tier: titleCase(mandate.tierId), date: dayFirst(mandate.effectiveFrom), mda: mandate.mda })}
          </div>
        </Panel>
      )}
      {!mandate && noMandate && (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 16 }}>
          {t.mw_no_mandate}
        </div>
      )}

      <div className="cards" style={{ marginTop: 16 }}>
        {stats.map((s) => (
          <Panel key={s.label} pad={17}>
            <Kicker size={9.5}>{s.label}</Kicker>
            <Mono size={23} weight={500} color={s.alert ? C.ochre : C.ink} style={{ display: 'block', marginTop: 6 }}>
              {s.value}
            </Mono>
            <div style={{ fontSize: 12.5, lineHeight: 1.45, color: C.faint, marginTop: 3 }}>{s.sub}</div>
          </Panel>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 6, marginTop: 16, flexWrap: 'wrap' }}>
        {filters.map(([label, n], i) => {
          const on = filter === i
          return (
            <button
              key={label}
              type="button"
              className="chip"
              onClick={() => set({ filter: i })}
              style={{
                padding: '6px 13px',
                border: `1.5px solid ${on ? C.g : C.line2}`,
                background: on ? C.gTint : C.white,
                color: on ? C.gd : C.mut,
                fontSize: 12.5, fontWeight: on ? 600 : 500,
              }}
            >
              {label}
              <Mono size={10.5} color={C.faint}>{n}</Mono>
            </button>
          )
        })}
      </div>

      <div style={{ marginTop: 12 }}>
        <Table>
          <TableHead
            template={template}
            columns={[
              { label: t.mw_month_header },
              { label: t.mw_source_header },
              { label: t.mw_reference_header },
              { label: t.mw_amount_header, align: 'right' },
              { label: t.mw_status_header, align: 'right' },
            ]}
          />
          {rows.map((r) => (
            <div
              key={r.period}
              style={{ display: 'grid', gridTemplateColumns: template, borderTop: '1px solid #EFEEE8', alignItems: 'center' }}
            >
              <div style={{ padding: '12px 16px', fontSize: 14, fontWeight: 600 }}>{periodLabel(r.period)}</div>
              <div style={{ padding: '12px 16px', fontSize: 13.5, color: C.mut }}>
                {sponsor?.short ?? ''}
              </div>
              <div style={{ padding: '12px 16px', fontFamily: MONO, fontSize: 12, color: C.faint }}>
                {r.railRef ?? '—'}
              </div>
              <div style={{ padding: '12px 16px', fontFamily: MONO, fontSize: 13.5, textAlign: 'right' }}>
                {naira(r.status === 'confirmed' ? r.amountMinor : outstandingMinor)}
              </div>
              <div style={{ padding: '12px 16px', textAlign: 'right' }}>
                <StatusPill status={statusOf(r)} label={statusOf(r) === 'Received' ? t.mw_status_received : t.mw_status_pending} />
              </div>
            </div>
          ))}
        </Table>
      </div>

      <div style={{ marginTop: 14, padding: '15px 17px', borderRadius: 11, background: C.white, border: `1px solid ${C.line}` }}>
        <div style={{ fontSize: 14.5, fontWeight: 600 }}>
          {t.mw_month_missing}
        </div>
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 4 }}>
          {fill(t.mw_pending_explainer, { sponsor: sponsor?.org ?? t.mw_your_sponsor })}
        </div>
      </div>
    </div>
  )
}

/** The one input style this screen uses, so the table's fields cannot drift apart. */
const FIELD: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '9px 10px',
  border: `1px solid ${C.line3}`, borderRadius: 8, background: '#FDFDFB',
  fontSize: 13.5, color: C.ink, outline: 'none', fontFamily: 'inherit',
}

/** One row of the beneficiary draft. `ninOnFile` is carried, never edited or sent. */
type BeneDraft = {
  id: string
  name: string
  relation: string
  msisdn: string | null
  ninOnFile: boolean
  sharePct: number
}

const toDraft = (b: BeneDraft): BeneDraft => ({
  id: b.id, name: b.name, relation: b.relation, msisdn: b.msisdn, ninOnFile: b.ninOnFile, sharePct: b.sharePct,
})

/**
 * Beneficiaries manager, with the 100% validator made explicit. Stale or
 * unbalanced nominations are what turn a 20-day benefit case into a 12-month dispute.
 *
 * Editing mirrors the phone's Beneficiaries screen: edits are held locally as
 * a draft until saved, and the whole set is replaced in one PUT — a half-saved
 * split is the one state this record must never be in. The web screen goes
 * further than the phone: names, relations and numbers are editable here, and
 * people can be added and removed. Retyping a name on a small screen is how a
 * beneficiary ends up recorded as "Emek", so add and remove live here.
 *
 * Sam's rule, from blocker 6: the confirm button appears only once the member
 * has added or changed something, and never over an untouched list (or an
 * empty one). It appears once a change has been saved in this session — the
 * set is no longer the untouched pre-loaded list — and only while the saved
 * set totals 100% with nobody at 0%. While unsaved edits exist it stays
 * hidden: confirming then would confirm the split on the server, not the one
 * on the screen. Confirming an untouched list is the annual check, on the
 * phone's BeneConfirm screen.
 *
 * A 0% share is not a beneficiary. The server refuses it, and this screen
 * will not let the member even try: save stays disabled while anyone holds
 * 0%, with the reason in words, and a 0% row is flagged until the member
 * raises it above 0% or removes the person. Nobody's nomination is silently
 * deleted: a 0% row saved before this fix stays on the list, flagged, until
 * the member deals with it.
 */
export function WebBeneficiaries() {
  const { t, go } = useWeb()
  const { data: nominated, failed } = useLive(useBeneficiaries())
  /*
   * Every hook above the early return — the same trap as WebFamily: hooks
   * below the return throw "rendered more hooks than during the previous
   * render" the moment the data arrives. The mutations fire only on click
   * and the draft starts empty, so calling them before the data loads
   * changes nothing but the hook order.
   */
  const replace = useReplaceBeneficiaries()
  const confirm = useConfirmBeneficiaries()
  const [draft, setDraft] = useState<BeneDraft[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [person, setPerson] = useState({ name: '', relation: '', msisdn: '', sharePct: '' })
  /** A change has been saved in this session — the set is no longer untouched. */
  const [changed, setChanged] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const idRef = useRef(0)
  if (!nominated) {
    return (
      <div className="rise page">
        <PageTitle>{t.benes_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_named} /> : <PageSub><LoadingLine /></PageSub>}
      </div>
    )
  }
  const people = draft ?? nominated.people
  const total = people.reduce((sum, b) => sum + b.sharePct, 0)
  const balanced = total === 100
  const unshared = people.filter((b) => b.sharePct === 0)
  const unnamed = people.filter((b) => !b.name.trim() || !b.relation.trim())
  const template = '1.3fr .8fr .9fr 104px 76px'

  /* Names joined the way the dashboard joins payee names. */
  const joinNames = (names: string[]) => names.join(', ').replace(/, ([^,]*)$/, ` ${t.and} $1`)

  /** Every edit funnels through here, so a keystroke starts the draft. */
  const editDraft = (fn: (rows: BeneDraft[]) => BeneDraft[]) => {
    setDraft(fn(draft ?? nominated.people.map(toDraft)))
    setJustSaved(false)
  }
  const setField = (id: string, patch: Partial<BeneDraft>) =>
    editDraft((rows) => rows.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  const setShare = (id: string, value: string) =>
    setField(id, { sharePct: Math.max(0, Math.min(100, Number(value.replace(/\D/g, '')) || 0)) })
  const removePerson = (id: string) => editDraft((rows) => rows.filter((p) => p.id !== id))

  /* Save refuses, in words, a set that does not total 100, a set with anyone
     at 0%, and a set with a person missing a name or a relation. */
  const blockers: string[] = []
  if (unnamed.length > 0) blockers.push(t.benes_missing_name)
  if (!balanced) blockers.push(fill(t.benes_total_off, { total: String(total) }))
  if (unshared.length === 1) blockers.push(fill(t.benes_unshared_one, { name: unshared[0].name }))
  else if (unshared.length > 1) {
    blockers.push(fill(t.benes_unshared_many, { names: joinNames(unshared.map((p) => p.name)) }))
  }
  const canSave = draft !== null && blockers.length === 0 && !replace.isPending

  const save = () => {
    if (!draft || !canSave) return
    replace.mutate(
      draft.map((p) => ({
        name: p.name.trim(),
        relation: p.relation.trim(),
        msisdn: p.msisdn?.trim() || undefined,
        sharePct: p.sharePct,
      })),
      {
        onSuccess: () => {
          setDraft(null)
          setChanged(true)
          setJustSaved(true)
        },
      },
    )
  }

  const newShare = Math.max(0, Math.min(100, Number(person.sharePct.replace(/\D/g, '')) || 0))
  const canAdd = person.name.trim() !== '' && person.relation.trim() !== '' && newShare >= 1
  const addPerson = () => {
    if (!canAdd) return
    const id = `new-${idRef.current + 1}`
    idRef.current += 1
    editDraft((rows) => [
      ...rows,
      {
        id,
        name: person.name.trim(),
        relation: person.relation.trim(),
        msisdn: person.msisdn.trim() || null,
        ninOnFile: false,
        sharePct: newShare,
      },
    ])
    setPerson({ name: '', relation: '', msisdn: '', sharePct: '' })
    setAdding(false)
  }

  /* Sam's rule: only once a change has been saved in this session, and only
     while the saved set totals 100% with nobody at 0%. Never over unsaved
     edits, and never over the untouched pre-loaded list. */
  const showConfirm = changed && draft === null && balanced && unshared.length === 0

  /* The accessible name for a row's field: the person's name, then the column. */
  const fieldLabel = (b: { name: string }, column: string) =>
    `${b.name.trim() ? `${b.name.trim()} — ` : ''}${column}`

  return (
    <div className="rise page">
      <PageTitle>{t.benes_title}</PageTitle>
      <PageSub style={{ lineHeight: 1.5, maxWidth: 600 }}>{t.benes_sub}</PageSub>

      {failed && <NotLive what={t.sh_notlive_what_named} />}

      <div style={{ marginTop: 18 }}>
        <Table>
          <TableHead
            template={template}
            columns={[
              { label: t.benes_name_label },
              { label: t.benes_relation_label },
              { label: t.phone_label },
              { label: t.benes_share_label, align: 'right' },
              { label: '', align: 'right' },
            ]}
          />
          {people.map((b) => (
            <div
              key={b.id}
              style={{
                display: 'grid', gridTemplateColumns: template, borderTop: '1px solid #EFEEE8',
                /* Top-aligned, not centred: the name cell carries sub-lines
                   ("NIN on file" / "Birth cert. on file", plus the "No share
                   yet" pill on 0% rows), so it is taller than the single-input
                   cells — centre alignment dropped those inputs below the
                   name input's top edge. All five inputs now share a top edge. */
                alignItems: 'start', background: b.sharePct === 0 ? '#FDF8EC' : undefined,
              }}
            >
              <div style={{ padding: '10px 12px' }}>
                <input
                  type="text"
                  value={b.name}
                  aria-label={fieldLabel(b, t.benes_name_label)}
                  onChange={(e) => setField(b.id, { name: e.target.value })}
                  style={FIELD}
                />
                {/* Whether we hold an identity document, never the number. The
                    NIN is L3 and does not leave the server — see Nin.java. A
                    minor is on file with a birth certificate instead. */}
                <Mono size={11} color={C.faint} style={{ display: 'block', marginTop: 4 }}>
                  {b.ninOnFile ? t.mw_nin_on_file : t.mw_birth_cert_on_file}
                </Mono>
                {b.sharePct === 0 && (
                  <span
                    style={{
                      display: 'inline-block', marginTop: 5, padding: '2px 8px', borderRadius: 20,
                      background: C.ochreBg, border: `1px solid ${C.ochreBorder}`,
                      fontSize: 11, fontWeight: 600, color: C.ochreInk,
                    }}
                  >
                    {t.benes_zero_flag}
                  </span>
                )}
              </div>
              <div style={{ padding: '10px 12px' }}>
                <input
                  type="text"
                  value={b.relation}
                  aria-label={fieldLabel(b, t.benes_relation_label)}
                  onChange={(e) => setField(b.id, { relation: e.target.value })}
                  style={FIELD}
                />
              </div>
              <div style={{ padding: '10px 12px' }}>
                <input
                  type="tel"
                  value={b.msisdn ?? ''}
                  aria-label={fieldLabel(b, t.phone_label)}
                  onChange={(e) => setField(b.id, { msisdn: e.target.value || null })}
                  style={FIELD}
                />
              </div>
              <div style={{ padding: '10px 12px', textAlign: 'right' }}>
                <input
                  type="text"
                  inputMode="numeric"
                  value={String(b.sharePct)}
                  aria-label={b.name.trim() ? fill(t.benes_share_of, { name: b.name.trim() }) : t.benes_share_label}
                  onChange={(e) => setShare(b.id, e.target.value)}
                  style={{ ...FIELD, width: 64, textAlign: 'center', fontWeight: 600, fontSize: 15 }}
                />
              </div>
              <div style={{ padding: '10px 12px', textAlign: 'right' }}>
                <button
                  type="button"
                  className="btn-inline"
                  style={{ fontSize: 13 }}
                  onClick={() => removePerson(b.id)}
                >
                  {t.benes_remove}
                </button>
              </div>
            </div>
          ))}

          {/* The validator is a table row, not a toast — it is part of the record. */}
          <div
            style={{
              display: 'grid', gridTemplateColumns: template,
              borderTop: `1.5px solid ${balanced ? '#DDE9E2' : C.ochreBorder}`,
              background: balanced ? C.gTint : C.ochreBg, alignItems: 'center',
            }}
          >
            <div
              style={{
                padding: '12px 16px', fontSize: 13.5, fontWeight: 600,
                color: balanced ? C.gd : C.ochreInk, gridColumn: 'span 3',
              }}
            >
              {balanced ? t.benes_total_ok : fill(t.benes_total_off, { total: String(total) })}
            </div>
            <div style={{ padding: '12px 16px', textAlign: 'right' }}>
              <Mono size={15} weight={600} color={balanced ? C.gd : C.ochreInk}>{total}%</Mono>
            </div>
            <div style={{ padding: '12px 16px', textAlign: 'right' }}>
              <Icon
                name={balanced ? 'ph-fill ph-check-circle' : 'ph-fill ph-warning-circle'}
                size={17}
                color={balanced ? C.gd : C.ochre}
              />
            </div>
          </div>
        </Table>
      </div>

      {/*
        A 0% row on the loaded set, before any edit: flagged as needing
        attention, not silently dropped. Once the member starts editing, the
        same sentence moves into the save blockers below, so it is said once.
      */}
      {!draft && unshared.length > 0 && (
        <div
          role="status"
          style={{
            marginTop: 12, padding: '13px 15px', borderRadius: 11,
            border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
            fontSize: 13.5, lineHeight: 1.55, color: C.ochreInk,
          }}
        >
          {unshared.length === 1
            ? fill(t.benes_unshared_one, { name: unshared[0].name })
            : fill(t.benes_unshared_many, { names: joinNames(unshared.map((p) => p.name)) })}
        </div>
      )}

      {draft && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!canSave}
              onClick={save}
            >
              {replace.isPending ? t.benes_saving : t.benes_save}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => { setDraft(null); setJustSaved(false) }}
            >
              {t.benes_undo}
            </button>
          </div>

          {!canSave && blockers.length > 0 && (
            <div
              role="status"
              style={{
                marginTop: 10, padding: '12px 14px', borderRadius: 10,
                border: `1px solid ${C.ochreBorder}`, background: C.ochreBg,
                fontSize: 13, lineHeight: 1.6, color: C.ochreInk,
              }}
            >
              {blockers.map((reason) => (
                <div key={reason}>{reason}</div>
              ))}
            </div>
          )}

          {replace.isError && (
            <div
              role="alert"
              style={{
                marginTop: 10, padding: '12px 14px', borderRadius: 10,
                border: `1px solid ${C.clay}`, background: '#FDF3F0',
                fontSize: 13, lineHeight: 1.5, color: C.clayInk,
              }}
            >
              {replace.error instanceof Error ? replace.error.message : t.benes_refused}
            </div>
          )}
        </div>
      )}

      {justSaved && !draft && (
        <div
          role="status"
          style={{
            marginTop: 12, padding: '12px 14px', borderRadius: 10,
            border: `1px solid ${C.gBorder}`, background: C.gTint,
            fontSize: 13, lineHeight: 1.5, color: C.mut,
          }}
        >
          {t.benes_saved}
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          style={{ gap: 8 }}
          onClick={() => setAdding((open) => !open)}
        >
          <Icon name="ph ph-user-plus" size={17} />
          {t.add_person}
        </button>
        {showConfirm && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={confirm.isPending}
            onClick={() => confirm.mutate(undefined, { onSuccess: () => go('home') })}
          >
            {confirm.isPending && <Spinner size={15} color={C.surface} />}{t.confirm_correct}
          </button>
        )}
      </div>

      {confirm.isError && (
        <div
          role="alert"
          style={{
            marginTop: 10, padding: '12px 14px', borderRadius: 10,
            border: `1px solid ${C.clay}`, background: '#FDF3F0',
            fontSize: 13, lineHeight: 1.5, color: C.clayInk,
          }}
        >
          {confirm.error instanceof Error ? confirm.error.message : t.benes_refused}
        </div>
      )}

      {adding && (
        <div
          style={{
            marginTop: 12, padding: 17, borderRadius: 12, background: C.white,
            border: `1px solid ${C.line}`,
          }}
        >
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
              <Kicker size={9.5}>{t.phone_label}</Kicker>
              <input
                type="tel"
                value={person.msisdn}
                onChange={(e) => setPerson({ ...person, msisdn: e.target.value })}
                placeholder="0803 000 0000"
                style={FIELD}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <Kicker size={9.5}>{t.benes_share_label}</Kicker>
              <input
                type="text"
                inputMode="numeric"
                value={person.sharePct}
                onChange={(e) => setPerson({ ...person, sharePct: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                placeholder="25"
                style={FIELD}
              />
            </label>
          </div>

          <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.faint, marginTop: 10 }}>
            {t.benes_add_hint}
          </div>

          <button
            type="button"
            className="btn btn-sm btn-primary"
            style={{ marginTop: 12 }}
            disabled={!canAdd}
            onClick={addPerson}
          >
            {t.benes_add_now}
          </button>
        </div>
      )}

      <div className="cards" style={{ marginTop: 16 }}>
        <Panel pad={16} style={{ borderRadius: 11 }}>
          <Kicker size={9.5}>{t.mw_validation}</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 9 }}>
            {BENE_RULES.map((r) => (
              <div key={r.textKey} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <Icon
                  name={r.ok ? 'ph-fill ph-check-circle' : 'ph ph-info'}
                  size={15}
                  color={r.ok ? C.g : C.faint}
                  style={{ marginTop: 2 }}
                />
                <span style={{ fontSize: 13, lineHeight: 1.45, color: C.mut }}>{t[r.textKey]}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel pad={16} style={{ borderRadius: 11 }}>
          <Kicker size={9.5}>{t.mw_last_confirmed}</Kicker>
          <div style={{ fontSize: 15, fontWeight: 600, marginTop: 7 }}>{nominated.lastConfirmedAt ? dayFirst(nominated.lastConfirmedAt) : t.mw_not_confirmed}</div>
          <div style={{ fontSize: 13, lineHeight: 1.5, color: C.mut, marginTop: 5 }}>
            {t.ask_again} {t.mw_audit_log_sentence}
          </div>
        </Panel>
      </div>
    </div>
  )
}
