import { useState } from 'react'
import { friendly } from '../../../api/problems'
import { Icon } from '../../../components/Icon'
import { Spinner } from '../../../components/Spinner'
import { Kicker, Mono } from '../../../components/primitives'
import { PageSub, PageTitle, Panel } from '../../../components/surface'
import { C } from '../../../theme/tokens'
import { useConsole } from '../state'
import { useJoiningReviews, useResolveReview } from '../../../api/queries'
import { NotLive, dayFirst, titleCase, useLive } from '../../../api/live'
import { fill, useT, type Strings } from '../../../i18n'

/* The one input style (Admin.tsx `pwdInput`): the decision-reason box uses
   it. `fontFamily: inherit` is the one addition: a bare textarea does not
   inherit the page font. */
const inputStyle = {
  width: '100%', boxSizing: 'border-box', padding: '11px 12px',
  border: `1.5px solid ${C.line}`, borderRadius: 10, fontSize: 15, fontFamily: 'inherit',
} as const

/**
 * Why the case is waiting, in words an officer can act on.
 *
 * The queue stores a reason code — the check that sent the case here — and a
 * code on screen is a dead end: \"name_mismatch\" does not say what to check.
 * An unknown code is shown as words rather than hidden, so a new check the
 * screen has not learned yet still reads as something, not as a blank.
 */
function reasonOf(t: Strings, code: string | null): string {
  switch (code) {
    case 'name_mismatch':
      return t.con_rev_name_mismatch
    case 'dob_mismatch':
      return t.con_rev_dob
    case 'nin_not_found':
      return t.con_rev_nin
    case 'not_invited':
      return t.con_rev_not_invited
    case 'membership_ended':
      return t.con_rev_ended
    case 'no_phone_on_record':
      return t.con_rev_no_phone
    case null:
      return t.con_rev_default
    default:
      return titleCase(code.replace(/_/g, ' '))
  }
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

function Done({ message }: { message: string }) {
  return (
    <div
      role="status"
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 9, marginTop: 12, padding: '12px 13px',
        border: `1px solid ${C.gBorder}`, borderRadius: 10, background: C.gTint,
      }}
    >
      <Icon name="ph-fill ph-check-circle" size={16} color={C.g} />
      <span style={{ fontSize: 13, lineHeight: 1.5, color: C.gd }}>{message}</span>
    </div>
  )
}

/**
 * The manual-review queue (design §8.7, joining §4.3).
 *
 * A joining attempt the system could not resolve on its own — a name that
 * only fuzzily matches, a date of birth that disagrees, a NIN NIMC does not
 * know, a worker with no invitation — waits here for a person, not a dead
 * end. The officer verifies the worker with documents and decides: cleared,
 * and the worker can identify again and proceed; turned away, with the
 * reason. The decision and its reason go on the audit trail, and the case
 * leaves the queue either way.
 *
 * The queue is per MDA: a sponsor officer sees their own MDA, and
 * back-office staff pick the working MDA in the shell's picker, above the
 * nav. Each row names its own MDA too, from the API — the list is never
 * shown without saying which MDA it belongs to.
 *
 * Only a role holding MEMBERS_MANAGE opens this screen — the nav item and
 * the route guard both say so — so the two decision buttons are shown to
 * every role that can see them, and to nobody else.
 */
export function ConsoleReviewQueue() {
  const t = useT()
  const { activeSponsorId, sponsors, sponsor } = useConsole()
  const { data: reviews, failed } = useLive(useJoiningReviews(activeSponsorId))
  const resolve = useResolveReview(activeSponsorId)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const mdaName =
    sponsors.find((s) => s.id === activeSponsorId)?.name ?? sponsor?.org ?? ''
  const queue = reviews ?? []
  const selected = queue.find((r) => r.profileId === selectedId) ?? null

  /*
   * A decision without a reason is not a decision the audit trail can carry:
   * the design owns \"review decisions and their reasons\". The buttons stay
   * off until the reason is written, and say so next to them — the same
   * disabled-with-a-reason the batch authorise button uses, not a dead end.
   */
  const noteReady = note.trim() !== ''
  const busy = resolve.isPending

  const decide = (decision: 'cleared' | 'rejected') => {
    if (!selected || !noteReady || busy) return
    setProblem(null)
    setDone(null)
    resolve.mutate(
      { profileId: selected.profileId, decision, note: note.trim() },
      {
        onSuccess: () => {
          setDone(
            decision === 'cleared'
              ? fill(t.con_rev_cleared, { name: selected.fullName })
              : fill(t.con_rev_turned_away, { name: selected.fullName }),
          )
          setSelectedId(null)
          setNote('')
        },
        onError: (e) => setProblem(friendly(e, t.con_rev_decide_fail)),
      },
    )
  }

  return (
    <>
      <PageTitle>{t.con_nav_reviews}</PageTitle>
      <PageSub style={{ lineHeight: 1.55, maxWidth: 640 }}>
        {t.con_rev_sub}
      </PageSub>

      {failed && <NotLive what={t.sh_notlive_what_review_queue} />}

      {mdaName !== '' && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 12 }}>
          {(() => {
            const [before, after] = t.con_rev_showing.split('{mda}')
            return (
              <>
                {before}
                <strong style={{ color: C.ink }}>{mdaName}</strong>
                {after}
              </>
            )
          })()}
          {queue.length > 0 && (
            <>{fill(queue.length === 1 ? t.con_rev_waiting_one : t.con_rev_waiting_many, { n: String(queue.length) })}</>
          )}
        </div>
      )}

      {reviews === undefined && !failed && (
        <div style={{ fontSize: 13, color: C.mut, marginTop: 20 }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Spinner size={14} />{t.con_rev_loading}</span></div>
      )}

      {reviews !== undefined && queue.length === 0 && (
        <Panel pad={18} style={{ marginTop: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700 }}>
            {fill(t.con_rev_none, { at: mdaName !== '' ? fill(t.con_rev_none_at, { mda: mdaName }) : '' })}
          </div>
          <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7, maxWidth: 640 }}>
            {t.con_rev_none_body}
          </div>
        </Panel>
      )}

      {queue.length > 0 && (
        <div
          style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(292px,1fr))',
            gap: 14, marginTop: 20, alignItems: 'start',
          }}
        >
          <Panel pad={0}>
            <div style={{ padding: '14px 16px 10px', borderBottom: `1px solid ${C.line}` }}>
              <Kicker size={9.5}>{fill(t.con_rev_kicker, { n: String(queue.length) })}</Kicker>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {queue.map((item) => {
                const on = selected?.profileId === item.profileId
                return (
                  <button
                    key={item.profileId}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setSelectedId(item.profileId)
                      setProblem(null)
                      setDone(null)
                    }}
                    style={{
                      display: 'block', width: '100%', textAlign: 'left',
                      padding: '13px 16px', border: 0, borderBottom: `1px solid ${C.line}`,
                      background: on ? C.gTint : 'transparent', cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>{item.fullName}</div>
                    <div style={{ fontSize: 12.5, lineHeight: 1.5, color: C.mut, marginTop: 3 }}>
                      {reasonOf(t, item.reviewNote)}
                    </div>
                    <div style={{ fontSize: 12, color: C.faint, marginTop: 4 }}>
                      {item.mda}
                      {item.grade ? ` · ${fill(t.con_rev_grade, { grade: item.grade })}` : ''}
                      {item.retrievedAt ? ` · ${fill(t.con_rev_waiting_since, { date: dayFirst(item.retrievedAt) })}` : ''}
                    </div>
                  </button>
                )
              })}
            </div>
          </Panel>

          <Panel pad={18}>
            {selected === null ? (
              <>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{t.con_rev_decide}</div>
                <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 7 }}>
                  {t.con_rev_decide_body}
                </div>
                {done !== null && <Done message={done} />}
              </>
            ) : (
              <>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{selected.fullName}</div>
                <div style={{ fontSize: 12.5, lineHeight: 1.55, color: C.mut, marginTop: 5 }}>
                  {selected.mda}
                  {selected.grade ? ` · ${fill(t.con_rev_grade, { grade: selected.grade })}` : ''}
                  {selected.retrievedAt ? ` · ${fill(t.con_rev_waiting_since, { date: dayFirst(selected.retrievedAt) })}` : ''}
                </div>
                <div
                  style={{
                    fontSize: 13, lineHeight: 1.55, color: C.ink, marginTop: 12,
                    padding: '11px 12px', border: `1px solid ${C.line}`, borderRadius: 10,
                    background: '#FDFDFB',
                  }}
                >
                  {reasonOf(t, selected.reviewNote)}
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 16 }}>
                  <Mono size={10} color={C.faint} style={{ letterSpacing: '.1em' }}>
                    {t.con_rev_reason}
                  </Mono>
                  <textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t.con_rev_reason_ph}
                    rows={3}
                    style={{ ...inputStyle, color: C.ink, outline: 'none', resize: 'vertical' }}
                  />
                  <span style={{ fontSize: 11.5, lineHeight: 1.45, color: C.faint }}>
                    {t.con_rev_reason_note}
                  </span>
                </label>

                <div style={{ display: 'flex', gap: 9, marginTop: 16, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ height: 46, padding: '0 20px', fontSize: 14.5, gap: 7 }}
                    disabled={!noteReady || busy}
                    onClick={() => decide('cleared')}
                  >
                    <Icon name="ph ph-check-circle" size={16} />
                    {busy && <Spinner size={15} color={C.surface} />}{busy ? t.con_rev_recording : t.con_rev_clear}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ height: 46, padding: '0 20px', fontSize: 14.5, gap: 7 }}
                    disabled={!noteReady || busy}
                    onClick={() => decide('rejected')}
                  >
                    <Icon name="ph ph-x-circle" size={16} />
                    {busy && <Spinner size={15} />}{busy ? t.con_rev_recording : t.con_rev_turn_away}
                  </button>
                </div>
                {!noteReady && (
                  <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
                    {t.con_rev_write_reason}
                  </div>
                )}
                <div style={{ fontSize: 12, lineHeight: 1.5, color: C.faint, marginTop: 9 }}>
                  {t.con_rev_decide_note}
                </div>

                {problem !== null && <Problem message={problem} />}
                {done !== null && <Done message={done} />}
              </>
            )}
          </Panel>
        </div>
      )}

      {done !== null && queue.length === 0 && <Done message={done} />}
    </>
  )
}
