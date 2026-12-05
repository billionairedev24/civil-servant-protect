import { Icon } from '../../../components/Icon'
import { LoadingLine } from '../../../components/Spinner'
import { Kicker } from '../../../components/primitives'
import { LANGS, type Lang } from '../../../i18n'
import { C } from '../../../theme/tokens'
import { PHONE_ONLY, WEB_ONLY } from '../data'
import { FeatureRow, PageSub, PageTitle, Panel } from '../../../components/surface'
import { fill, type Strings } from '../../../i18n'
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
        <PageTitle>{t.mw_profile_title}</PageTitle>
        {failed ? <NotLive what={t.sh_notlive_what_record} /> : <PageSub><LoadingLine /></PageSub>}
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
          [t.mw_plan_row, titleCase(mandate.tierId)],
          [t.mw_monthly_deduction_row, naira(mandate.contributionMinor)],
          [t.mw_deduction_from_row, dayFirst(mandate.effectiveFrom)],
        ] as [string, string][]
      : []),
  ]

  return (
    <div className="rise page">
      <PageTitle>{t.mw_profile_title}</PageTitle>
      <PageSub>
        {fill(t.mw_profile_sub, { sponsor: sponsor?.org ?? t.mw_your_sponsor })}
      </PageSub>

      <div className="cards" style={{ marginTop: 18 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Panel pad={16}>
            <Kicker size={9.5}>{t.mw_payroll_record}</Kicker>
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
              {t.mw_payroll_note}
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
          <Panel pad={16}>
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
              {t.mw_language_note}
            </div>
          </Panel>
        </div>
      </div>

      {/* Neither surface replaces the other, and both say so in place. */}
      <div className="cards" style={{ marginTop: 14 }}>
        <Panel pad={16}>
          <Kicker size={9.5} color={C.g}>{t.mw_only_on_web}</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 10 }}>
            {WEB_ONLY.map((w) => (
              <FeatureRow key={w.titleKey} icon={w.icon} title={t[w.titleKey]} body={t[w.bodyKey]} />
            ))}
          </div>
        </Panel>

        <Panel pad={16} dashed>
          <Kicker size={9.5}>{t.mw_only_on_phone}</Kicker>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 10 }}>
            {PHONE_ONLY.map((p) => (
              <FeatureRow key={p.titleKey} icon={p.icon} title={t[p.titleKey]} body={t[p.bodyKey]} muted />
            ))}
          </div>
        </Panel>
      </div>

      <button
        type="button"
        className="btn btn-md"
        style={{
          marginTop: 16, gap: 8,
          border: '1.5px solid #E3C7BC', background: C.white, color: C.clay,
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
        {t.mw_sign_out_browser}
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
/**
 * The consent method the server records — `nin_auth`, `one_time_code` or
 * `assisted` — in words. An unknown value is shown as the server sent it
 * rather than hidden.
 */
function methodLabel(method: string, t: Strings): string {
  return method === 'nin_auth'
    ? t.mw_method_nin
    : method === 'one_time_code'
      ? t.mw_method_code
      : method === 'assisted'
        ? t.mw_method_assisted
        : method
}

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
  const { t } = useWeb()
  return (
    <Panel pad={16}>
      <Kicker size={9.5}>{t.mw_my_consent}</Kicker>
      {joiningId === null ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>
          {t.mw_consent_no_joining}
        </div>
      ) : loading ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}><LoadingLine /></div>
      ) : consent ? (
        <div style={{ marginTop: 9 }}>
          {[
            [t.mw_consent_agreed, dayFirst(consent.consentedAt)],
            [t.mw_consent_method, methodLabel(consent.method, t)],
            ...(consent.tierId
              ? [
                  [t.mw_plan_row, titleCase(consent.tierId)],
                  [t.mw_consent_monthly, consent.contributionMinor != null ? naira(consent.contributionMinor) : '—'],
                  [t.fam_title, consent.benefitMinor != null ? naira(consent.benefitMinor) : '—'],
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
              {t.mw_consent_no_figures}
            </div>
          )}
        </div>
      ) : notFound ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>
          {t.mw_consent_not_found}
        </div>
      ) : failed ? (
        <div style={{ fontSize: 13, lineHeight: 1.55, color: C.mut, marginTop: 9 }}>
          {t.mw_consent_failed}
        </div>
      ) : null}
    </Panel>
  )
}
