import { Icon } from '../../../components/Icon'
import { Kicker } from '../../../components/primitives'
import { LANGS, type Lang } from '../../../i18n'
import { C } from '../../../theme/tokens'
import { PHONE_ONLY, WEB_ONLY } from '../data'
import { FeatureRow, PageSub, PageTitle, Panel } from '../../../components/surface'
import { useWeb } from '../state'
import { useAuth } from '../../../api/auth'
import { useMyConsent, useMyMandate, useSummary } from '../../../api/queries'
import { ApiError } from '../../../api/client'
import { loadStoredJoining } from '../../../api/joiningStore'
import type { ConsentReadBack } from '../../../api/types'
import { NotLive, dayFirst, naira, titleCase, useLive } from '../../../api/live'

/**
 * Profile and settings. The honest bit here is the payroll record: on payroll
 * the member cannot edit their own name, grade or gross pay — those are
 * read from the monthly file, and only HR can change them. Saying so prevents a
 * support queue full of "why can't I fix my own name".
 */
export function WebProfile() {
  const { t, lang, setLang, sponsor, go } = useWeb()
  const { signOut } = useAuth()
  const { data: summary, failed } = useLive(useSummary())
  /* The member's own mandate, for the payroll-record rows it covers — plan,
     monthly deduction, from when. A 404 means no mandate yet, and no rows are
     added. What the mandate does not cover — date of birth, gross pay, bank
     details, phone — stays off the record: no member endpoint exposes them.
     The officer-only member-detail read cannot be called for oneself. */
  const mandateQuery = useMyMandate()
  const mandate = mandateQuery.data
  /* The consent record, read back by the joining that made it. The joining id
     is the one held from the enrolment flow on this device — a fresh sign-in
     opens a new joining and reads back nothing, which the panel says plainly. */
  const storedJoining = loadStoredJoining()
  const consentQuery = useMyConsent(storedJoining?.joiningId ?? null)
  if (!summary) {
    return (
      <div className="rise page">
        <PageTitle>Profile and settings</PageTitle>
        {failed ? <NotLive what="Your record" /> : <PageSub>Loading…</PageSub>}
      </div>
    )
  }

  // Identity from the member summary and the session, never a fixture: the
  // payroll record holds name, CSP-ID and grade. Date of birth and gross pay
  // are not in the summary, so they are not shown. The mandate adds the plan,
  // the monthly deduction and the date deductions start from.
  const record: [string, string][] = [
    [t.rec_k[0], summary.member.fullName],
    [t.csp_id, summary.member.cspId],
    [t.rec_k[1], summary.member.grade ?? '—'],
    [t.rec_k[2], sponsor?.org ?? ''],
    ...(mandate
      ? [
          ['Plan', titleCase(mandate.tierId)],
          ['Monthly deduction', naira(mandate.contributionMinor)],
          ['Deduction from', dayFirst(mandate.effectiveFrom)],
        ] as [string, string][]
      : []),
  ]

  return (
    <div className="rise page">
      <PageTitle>Profile and settings</PageTitle>
      <PageSub>
        Your record comes from {`${sponsor?.org ?? 'your sponsor'}'s payroll file`}. Some
        fields only they can change.
      </PageSub>

      <div className="cards" style={{ marginTop: 18 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Panel>
            <Kicker size={9.5}>PAYROLL RECORD</Kicker>
            <div style={{ marginTop: 9 }}>
              {record.map(([k, v]) => (
                <div
                  key={k}
                  style={{ display: 'flex', justifyContent: 'space-between', gap: 14, padding: '10px 0', borderTop: '1px solid #EFEEE8' }}
                >
                  <span style={{ fontSize: 13.5, color: C.mut }}>{k}</span>
                  <span style={{ fontSize: 14, fontWeight: 600, textAlign: 'right' }}>{v}</span>
                </div>
              ))}
            </div>
            <div style={{ marginTop: 11, fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
              {'Name, grade and gross pay are read from the payroll file each month. To change them, your HR officer edits the record — we cannot.'}
            </div>
          </Panel>

          <MyConsentPanel
            joiningId={storedJoining?.joiningId ?? null}
            consent={consentQuery.data ?? null}
            loading={consentQuery.isPending}
            notFound={
              consentQuery.error instanceof ApiError && consentQuery.error.status === 404
            }
            failed={consentQuery.isError && !(consentQuery.error instanceof ApiError && consentQuery.error.status === 404)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Panel>
            <Kicker size={9.5}>{t.language}</Kicker>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              {LANGS.map(([code, name]) => {
                const on = lang === code
                return (
                  <button
                    key={code}
                    type="button"
                    className="chip"
                    onClick={() => setLang(code as Lang)}
                    style={{
                      padding: '7px 13px',
                      border: `1.5px solid ${on ? C.g : C.line2}`,
                      background: on ? C.gTint : 'transparent',
                      color: on ? C.gd : C.mut,
                      fontSize: 13, fontWeight: on ? 600 : 500,
                    }}
                  >
                    {name}
                  </button>
                )
              })}
            </div>
            <div style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
              Set per account, not per device — the phone app follows this choice at next sign-in. Machine-drafted
              translations still need a native-speaker pass.
            </div>
          </Panel>
        </div>
      </div>

      {/* Neither surface replaces the other, and both say so in place. */}
      <div className="cards" style={{ marginTop: 14 }}>
        <Panel>
          <Kicker size={9.5} color={C.g}>ONLY ON WEB</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 10 }}>
            {WEB_ONLY.map((w) => (
              <FeatureRow key={w.title} icon={w.icon} title={w.title} body={w.body} />
            ))}
          </div>
        </Panel>

        <Panel dashed>
          <Kicker size={9.5}>ONLY ON THE PHONE</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 10 }}>
            {PHONE_ONLY.map((p) => (
              <FeatureRow key={p.title} icon={p.icon} title={p.title} body={p.body} muted />
            ))}
          </div>
        </Panel>
      </div>

      <button
        type="button"
        className="btn"
        style={{
          marginTop: 16, height: 44, padding: '0 20px', gap: 8,
          border: '1.5px solid #E3C7BC', background: C.white, color: C.clay, fontSize: 15,
        }}
        onClick={() => {
          // Navigating alone does not sign out: the token lives in
          // sessionStorage and the auth gate would restore the session on the
          // next load. Drop the tokens first, then go to sign-in — the same
          // signOut() the header menu calls.
          signOut()
          go('signin')
        }}
      >
        <Icon name="ph ph-sign-out" size={17} />
        Sign out of this browser
      </button>
    </div>
  )
}

/**
 * The member's own consent record, read back.
 *
 * The record is looked up by the joining that made it, so it is only here
 * when the joining from the enrolment flow is still held on this device — a
 * fresh sign-in opens a new joining and reads back nothing, which is said
 * plainly rather than shown as an empty record. Tier and figures are null
 * before enrolment: the tier comes from the mandate created at enrolment, so
 * before then the panel shows the date and the method and no figures.
 */
function MyConsentPanel({
  joiningId,
  consent,
  loading,
  notFound,
  failed,
}: {
  joiningId: string | null
  consent: ConsentReadBack | null
  loading: boolean
  notFound: boolean
  failed: boolean
}) {
  return (
    <Panel>
      <Kicker size={9.5}>MY CONSENT</Kicker>
      {joiningId === null ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>
          No joining is held on this browser, so there is no consent record to read back. Your
          consent was recorded when you joined.
        </div>
      ) : loading ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>Loading…</div>
      ) : consent ? (
        <div style={{ marginTop: 9 }}>
          {[
            ['Agreed', dayFirst(consent.consentedAt)],
            ['Method', consent.method],
            ...(consent.tierId
              ? [
                  ['Plan', titleCase(consent.tierId)],
                  ['Monthly contribution', consent.contributionMinor != null ? naira(consent.contributionMinor) : '—'],
                  ['Family benefit', consent.benefitMinor != null ? naira(consent.benefitMinor) : '—'],
                ] as [string, string][]
              : []),
          ].map(([k, v]) => (
            <div
              key={k}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 14, padding: '10px 0', borderTop: '1px solid #EFEEE8' }}
            >
              <span style={{ fontSize: 13.5, color: C.mut }}>{k}</span>
              <span style={{ fontSize: 14, fontWeight: 600, textAlign: 'right' }}>{v}</span>
            </div>
          ))}
          {!consent.tierId && (
            <div style={{ marginTop: 11, fontSize: 12.5, lineHeight: 1.5, color: C.faint }}>
              Plan and figures are set when you enrol — this consent was given before then.
            </div>
          )}
        </div>
      ) : notFound ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>
          No consent record was made in this joining — for example, you signed in again to open
          your record, which starts a new joining.
        </div>
      ) : failed ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>
          Your consent record could not be loaded. Check your connection and try again.
        </div>
      ) : null}
    </Panel>
  )
}
