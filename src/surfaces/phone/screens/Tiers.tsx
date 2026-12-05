import { useSchedule } from '../../../api/queries'
import { LoadingLine } from '../../../components/Spinner'
import { BENEFIT_LABEL_INDEX, naira, useLive } from '../../../api/live'
import { C } from '../../../theme/tokens'
import { useT } from '../../../i18n'

/**
 * The four plans, priced by the server.
 *
 * It used to sit beside the enrolment screens, which are gone: enrolment is a
 * back-office task and a member's app has no business creating a member.
 * Changing the cover you already have is a different thing and a real one, so
 * this moved here rather than going with them.
 */
export function TierList({ selected, onSelect }: { selected: number; onSelect: (i: number) => void }) {
  const t = useT()
  const { data: schedule } = useLive(useSchedule())
  if (!schedule) return <div style={{ fontSize: 13, color: C.mut }}><LoadingLine /></div>

  /*
   * The line under each plan: the headline benefit, from that plan's own
   * figures.
   *
   * It used to be a translated sentence per tier — "₦3m life · ₦3m accident ·
   * ₦150k medical" — which went on saying ₦3m after the schedule said ₦2m, two
   * inches under a table that said ₦2m. Those strings are gone; a summary of
   * figures has to be made of the figures.
   *
   * One benefit. The family benefit, from that plan's own figures — and the
   * label is a sentence, written to stand on its own line in five languages
   * rather than to be strung together with a dot between them.
   */
  const headline = (code: string) => {
    const plan = schedule.tiers.find((p) => p.code === code)
    const benefit = plan?.benefits.find((b) => b.key === 'family_benefit')
    if (!benefit?.valueMinor) return ''
    return `${naira(benefit.valueMinor)} · ${t.sched[BENEFIT_LABEL_INDEX.family_benefit]}`
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      {schedule.tiers.map((plan, i) => {
        const on = selected === i
        return (
          <button
            key={plan.code}
            type="button"
            className="pick"
            onClick={() => onSelect(i)}
            style={{
              display: 'block', padding: 16,
              border: `1.5px solid ${on ? C.g : C.line}`,
              background: on ? C.gTint : C.white,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <span style={{ fontSize: 17, fontWeight: 700 }}>{plan.name}</span>
              <span style={{ fontSize: 17, fontWeight: 700, color: on ? C.gd : C.ink }}>
                {naira(plan.contributionMinor)}
              </span>
            </div>
            <div style={{ fontSize: 13, lineHeight: 1.45, color: C.mut, marginTop: 5 }}>
              {headline(plan.code)}
            </div>
          </button>
        )
      })}
    </div>
  )
}
