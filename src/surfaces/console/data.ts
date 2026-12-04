/**
 * Sponsor-console static config.
 *
 * The console's whole job is reconciling a batch nobody controls, so most of
 * this is shaped by one fact: with payroll collection the return file — not the bank
 * credit — is the only thing that says who is actually covered.
 *
 * What stays here is scheme config that does not come from the API: where the
 * schedule goes, the deduction code, the file formats. Every figure — members,
 * amounts, exceptions, rosters, leavers, benefit cases, exports — comes from
 * the dashboard and the console reads.
 */
import { C } from '../../theme/tokens'
import type { SponsorId } from '../../api/sponsor'
import type { Strings } from '../../i18n/strings'

/** Console-only sponsor detail: where the schedule goes and what it must quote. */
export interface ConsoleProfile {
  /** Where the schedule is sent, in full. */
  dest: string
  /** The same, as it reads mid-sentence. */
  destShort: string
  /** Deduction code or mandate reference every row must carry. */
  code: string
  codeNote: string
  /** Accepted file formats, most-correct first. */
  formats: readonly string[]
  /** Right-rail note about how this rail behaves. */
  note: string
  /** Who to chase when the file is late. */
  chase: string
}

export const CONSOLE_PROFILE: Record<SponsorId, ConsoleProfile> = {
  federal: {
    dest: 'IPPIS deduction unit, OAGF',
    destShort: 'the IPPIS unit',
    code: 'CSP-114',
    codeNote:
      'Issued by the Office of the Accountant-General. Every row on the file must quote it or the deduction is rejected.',
    formats: ['IPPIS fixed-width', 'CSV', 'XLSX'],
    note: 'A federal MDA cannot be invoiced. The schedule goes to the IPPIS deduction unit, the deduction is applied at source, and one consolidated credit follows weeks later.',
    chase: 'When the return file is late, it is almost never the bank — it is a desk in the payroll unit. Keep a named person, not a generic email.',
  },
}

/** File-format notes, in the active locale — one per format in CONSOLE_PROFILE.formats order. */
export function formatNotes(t: Strings): readonly string[] {
  return [t.con_data_fmt_fixed, t.con_data_fmt_csv, t.con_data_fmt_xlsx]
}








/** `kind` is the API's own name for the export, so the card and the endpoint cannot drift. */
export function reports(t: Strings) {
  return [
    { kind: 'schedule', title: t.con_data_rep_schedule, sub: t.con_data_rep_schedule_sub, icon: 'ph ph-list-numbers', tone: 'neutral' },
    { kind: 'remittances', title: t.con_data_rep_remit, sub: t.con_data_rep_remit_sub, icon: 'ph ph-git-diff', tone: 'green' },
    { kind: 'movement', title: t.con_data_rep_movement, sub: t.con_data_rep_movement_sub, icon: 'ph ph-users-three', tone: 'neutral' },
    { kind: 'benefit-cases', title: t.con_data_rep_benefit, sub: t.con_data_rep_benefit_sub, icon: 'ph ph-first-aid-kit', tone: 'neutral' },
    { kind: 'lapse-risk', title: t.con_data_rep_grace, sub: t.con_data_rep_grace_sub, icon: 'ph ph-warning-diamond', tone: 'clay' },
  ] as const
}


/** Shared tone → colour mapping, so a row's semantic is set once. */
export function tone(t: 'green' | 'ochre' | 'clay' | 'neutral') {
  return {
    green: { ic: C.g, fg: C.gd, bc: C.gBorder, bg: C.gTint },
    ochre: { ic: C.ochre, fg: C.ochreInk, bc: C.ochreBorder, bg: C.ochreBg },
    clay: { ic: C.clay, fg: C.clay, bc: C.clayBorder, bg: C.clayBg },
    neutral: { ic: C.mut, fg: C.ink, bc: C.line, bg: C.white },
  }[t]
}
