/**
 * Static copy the member web application shows.
 *
 * Nothing here is a figure: the benefit rules and the web-only/phone-only
 * capability lists are wording, not data. Identity, family, beneficiaries,
 * ledger rows and benefit cases all come from the API.
 *
 * The copy itself lives in strings.ts under `mw_` keys — this file only holds
 * the shape (icon, which key) so the rendering component resolves each line
 * through useT(). A raw English string here would never be translated.
 */

import type { StrKey } from '../../i18n/strings'

export const BENE_RULES: readonly { ok: boolean; textKey: StrKey }[] = [
  { ok: true, textKey: 'mw_rule_shares' },
  { ok: true, textKey: 'mw_rule_two_people' },
  { ok: true, textKey: 'mw_rule_minor' },
  { ok: false, textKey: 'mw_rule_nin' },
]

export const WEB_ONLY_COVER: readonly {
  icon: string
  titleKey: StrKey
  bodyKey: StrKey
}[] = [
  { icon: 'ph ph-table', titleKey: 'mw_cover_schedule_title', bodyKey: 'mw_cover_schedule_body' },
  { icon: 'ph ph-calculator', titleKey: 'mw_cover_compare_title', bodyKey: 'mw_cover_compare_body' },
]

export const WEB_ONLY: readonly {
  icon: string
  titleKey: StrKey
  bodyKey: StrKey
}[] = [
  { icon: 'ph ph-printer', titleKey: 'mw_web_print_title', bodyKey: 'mw_web_print_body' },
  { icon: 'ph ph-upload-simple', titleKey: 'mw_web_upload_title', bodyKey: 'mw_web_upload_body' },
  { icon: 'ph ph-table', titleKey: 'mw_web_tables_title', bodyKey: 'mw_web_tables_body' },
]

export const PHONE_ONLY: readonly {
  icon: string
  titleKey: StrKey
  bodyKey: StrKey
}[] = [
  { icon: 'ph ph-fingerprint', titleKey: 'mw_phone_fingerprint_title', bodyKey: 'mw_phone_fingerprint_body' },
  { icon: 'ph ph-wifi-slash', titleKey: 'mw_phone_offline_title', bodyKey: 'mw_phone_offline_body' },
  { icon: 'ph ph-camera', titleKey: 'mw_phone_photo_title', bodyKey: 'mw_phone_photo_body' },
  { icon: 'ph ph-phone', titleKey: 'mw_phone_ussd_title', bodyKey: 'mw_phone_ussd_body' },
]
