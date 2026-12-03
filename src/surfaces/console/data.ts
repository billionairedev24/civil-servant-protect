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

export const FORMAT_NOTES = [
  'Fixed-width is what the IPPIS unit will actually accept. The others are for your own records.',
  'CSV imports cleanly into the payroll unit; check the column order every January.',
  'XLSX is easier to read but easier to break. Send the machine format, keep the spreadsheet.',
] as const








/** `kind` is the API's own name for the export, so the card and the endpoint cannot drift. */
export const REPORTS = [
  { kind: 'schedule', title: 'Deduction schedule', sub: 'What you asked payroll to deduct, per member, for the period.', icon: 'ph ph-list-numbers', tone: 'neutral' },
  { kind: 'remittances', title: 'Remittance reconciliation', sub: 'Credits received against the file, with every variance and how it was resolved. This is the one auditors ask for.', icon: 'ph ph-git-diff', tone: 'green' },
  { kind: 'movement', title: 'Membership movement', sub: 'Starters and leavers in the period, with the dates that decide what is owed.', icon: 'ph ph-users-three', tone: 'neutral' },
  { kind: 'benefit-cases', title: 'Benefit requests summary', sub: 'Counts and outcomes. No amount, no cause of death, no medical detail.', icon: 'ph ph-first-aid-kit', tone: 'neutral' },
  { kind: 'lapse-risk', title: 'Grace ending', sub: 'Members inside the 60-day grace window, ordered by days remaining. Nobody asks for this until a family is refused.', icon: 'ph ph-warning-diamond', tone: 'clay' },
] as const


/** Shared tone → colour mapping, so a row's semantic is set once. */
export function tone(t: 'green' | 'ochre' | 'clay' | 'neutral') {
  return {
    green: { ic: C.g, fg: C.gd, bc: C.gBorder, bg: C.gTint },
    ochre: { ic: C.ochre, fg: C.ochreInk, bc: C.ochreBorder, bg: C.ochreBg },
    clay: { ic: C.clay, fg: C.clay, bc: C.clayBorder, bg: C.clayBg },
    neutral: { ic: C.mut, fg: C.ink, bc: C.line, bg: C.white },
  }[t]
}
