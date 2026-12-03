/**
 * Static copy the member web application shows.
 *
 * Nothing here is a figure: the benefit rules and the web-only/phone-only
 * capability lists are wording, not data. Identity, family, beneficiaries,
 * ledger rows and benefit cases all come from the API.
 */

export const BENE_RULES = [
  { ok: true, text: 'Shares must total exactly 100%. The form cannot be saved at 99% or 101%.' },
  { ok: true, text: 'At least two named people, so one unreachable name never stalls a claim.' },
  { ok: true, text: 'A minor needs a birth certificate and a named adult trustee.' },
  { ok: false, text: 'NIN is optional but moves a claim from weeks to days at payout.' },
] as const

export const WEB_ONLY_COVER = [
  { icon: 'ph ph-table', title: 'Full benefit schedule', body: 'All four tiers in one table, with the actuarial notes the phone truncates.' },
  { icon: 'ph ph-calculator', title: 'Compare take-home effect', body: 'What each tier does to your net pay at your grade level.' },
] as const

export const WEB_ONLY = [
  { icon: 'ph ph-printer', title: 'Print and PDF', body: 'Protection card at A4, contribution statements, claim summaries.' },
  { icon: 'ph ph-upload-simple', title: 'Scanned uploads to 10 MB', body: 'Real documents from a scanner, not only camera photos.' },
  { icon: 'ph ph-table', title: 'Full tables', body: 'Whole ledger and benefit schedule in one view, sortable.' },
] as const

export const PHONE_ONLY = [
  { icon: 'ph ph-fingerprint', title: 'Fingerprint sign-in', body: 'Device-bound, never on a shared machine.' },
  { icon: 'ph ph-wifi-slash', title: 'Offline protection card', body: 'Cached on the phone and valid with no network.' },
  { icon: 'ph ph-camera', title: 'Photograph papers at the scene', body: 'Accident reports queue and send themselves when signal returns.' },
  { icon: 'ph ph-phone', title: 'USSD and WhatsApp fallback', body: '*347*55# works with no data at all.' },
] as const


