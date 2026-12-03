/**
 * Phase 4 assertions (Appendix A.4) — the rail deletion, the console split,
 * and the NIN-ciphertext removal, checked without a browser or a database.
 *
 *   npm run test:phase4
 *
 * The browser suites (smoke, rails' successor) prove the screens render; this
 * proves the shape underneath them — one federal sponsor, payroll only, no
 * rail switcher, two consoles, NINs matched by HMAC and never stored
 * encrypted or in the clear — by reading the source and fixtures the screens
 * and the migrations are built from. A test that imports the modules would
 * need the DOM and Postgres; a test that reads the text they are built from
 * runs anywhere, which is the point: this is the check that can run in the
 * sandbox where the JVM cannot reach a database.
 *
 * The DB-backed halves of Appendix A.4 live in the backend tests and are
 * asserted here by name, so a rename that orphans them fails loudly:
 * PayrollBatchTest (control totals, partial/rejected lines, idempotency,
 * reversals), EnrolmentTest (consent-before-mandate, NIN never stored).
 */
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

let passed = 0
const failures = []

function check(name, fn) {
  try {
    fn()
    passed++
  } catch (e) {
    failures.push(`${name} — ${e.message}`)
  }
}

function has(haystack, needle, what) {
  if (!haystack.includes(needle)) throw new Error(`expected to find ${what ?? JSON.stringify(needle)}`)
}

function lacks(haystack, needle, what) {
  if (haystack.includes(needle)) throw new Error(`expected NOT to find ${what ?? JSON.stringify(needle)}`)
}

function hasTest(file, name) {
  has(read(file), name, `${name} in ${file}`)
}

// ── 1. One federal sponsor, payroll only ────────────────────────────────────
check('one federal sponsor in the frontend model', () => {
  // The sponsor is fixed in App.tsx and derived from the API in
  // src/api/sponsor.ts — there is no hard-coded sponsor model any more.
  const app = read('src/App.tsx')
  has(app, "const SPONSOR_ID: SponsorId = 'federal'", 'fixed federal sponsor')
  const sponsor = read('src/api/sponsor.ts')
  has(sponsor, "export type SponsorId = 'federal'", 'SponsorId federal-only')
  has(sponsor, 'sponsorFromDashboard', 'dashboard-derived sponsor')
  has(sponsor, 'sponsorFromSummary', 'summary-derived sponsor')
  for (const id of ["'state'", "'employer'", "'self'"]) lacks(sponsor, `id: ${id}`, `sponsor ${id}`)
  lacks(sponsor, 'Fed. Min. of Education', 'no hard-coded MDA name — the name comes from the API')
})

check('one federal sponsor in the API types', () => {
  const types = read('src/api/types.ts')
  has(types, "export type Rail = 'federal'", 'Rail federal-only')
  has(types, "export type Method = 'payroll'", 'Method payroll-only')
  lacks(types, 'cardFallbackAt', 'card fallback on the member summary')
})

check('one federal sponsor in the domain', () => {
  const rails = read('api/src/main/java/ng/csp/api/domain/Rails.java')
  has(rails, 'FEDERAL;', 'FEDERAL enum value')
  for (const v of ['STATE', 'EMPLOYER', 'SELF']) lacks(rails, v, `SponsorType.${v}`)
})

check('V22 narrows sponsor type and collection method with CHECKs', () => {
  const v22 = read('api/src/main/resources/db/migration/V22__federal_only_no_encrypted_nin.sql')
  has(v22, "ADD CONSTRAINT sponsor_type_federal_only CHECK (type::text = 'federal')", 'federal-only CHECK')
  has(v22, "ADD CONSTRAINT sponsor_method_payroll_only CHECK (method::text = 'payroll')", 'payroll-only CHECK')
  has(v22, 'DELETE FROM sponsors', 'non-federal sponsor cleanup')
})

check('the batch engine and benefit cases migrations exist', () => {
  for (const v of ['V20__payroll_batches.sql', 'V21__benefit_cases_replace_claims.sql']) {
    has(readdirSync(join(ROOT, 'api/src/main/resources/db/migration')).join('\n'), v, v)
  }
})

// ── 2. No rail switcher, no self-pay anywhere ───────────────────────────────
check('no ?rail=, no setSponsor, no debit run in the frontend', () => {
  const all = [
    ...readdirSync(join(ROOT, 'src'), { recursive: true })
      .filter((f) => typeof f === 'string' && (f.endsWith('.ts') || f.endsWith('.tsx')))
      .map((f) => read(join('src', f))),
    read('mobile/src/screens/Contributions.tsx'),
  ].join('\n')
  for (const needle of [
    '?rail=', "params.get('rail')", 'setSponsor', 'CYCLE_SELF', 'RECON_SELF',
    'ConsoleDebit', 'debitRun', 'useDebitRun', '/console/direct-debit',
    'direct_debit', 'Direct-debit run', 'Card fallback',
  ]) lacks(all, needle, needle)
})

check('App.tsx fixes the sponsor and keeps only lang/demo flags', () => {
  const app = read('src/App.tsx')
  has(app, "const SPONSOR_ID: SponsorId = 'federal'", 'fixed federal sponsor')
  lacks(app, "'rail'", 'rail query parameter in App.tsx')
  has(app, "path=\"/admin/*\"", 'admin route')
  has(app, "path=\"/console/*\"", 'console route')
  has(app, "params.get('demo')", 'demo scenario flags kept')
})

// ── 3. The console split (§8.7 HR, §8.8 scheme admin) ──────────────────────
check('HR console nav is one MDA only', () => {
  const nav = read('src/surfaces/console/nav.ts')
  for (const id of ["'debit'", "'assessing'", "'settings'"]) {
    // Assessing and settings live under /admin; they must not be HR nav items.
    const items = nav.slice(nav.indexOf('CONSOLE_NAV'))
    lacks(items.slice(0, items.indexOf(']')), id, `HR nav item ${id}`)
  }
  has(nav, "'reports'", 'reports stay in the HR console')
  lacks(nav, '/console/direct-debit', 'direct-debit URL')
  lacks(nav, '/console/assessing', 'assessing URL under /console')
  lacks(nav, '/console/settings', 'settings URL under /console')
})

check('scheme admin console exists with its own nav and URLs', () => {
  const nav = read('src/surfaces/admin/nav.ts')
  has(nav, "id: 'assessing'", 'assessing in the admin nav')
  has(nav, "id: 'settings'", 'settings in the admin nav')
  has(nav, "dash: '/admin'", 'admin dashboard URL')
  has(nav, "assessing: '/admin/assessing'", 'admin assessing URL')
  has(nav, "settings: '/admin/settings'", 'admin settings URL')
  has(read('src/surfaces/admin/SchemeAdminApp.tsx'), 'SchemeAdminApp', 'admin app')
  const app = read('src/App.tsx')
  has(app, 'SchemeAdminApp', 'admin app wired in App.tsx')
})

// ── 4. Identity (A.4): match, mismatch, no phone ───────────────────────────
check('the roster plants the three identity cases', () => {
  const rows = read('demo/fixtures/roster.csv').trim().split('\n')
  // Header + 50 members.
  if (rows.length !== 51) throw new Error(`expected 51 lines, got ${rows.length}`)
  const byService = Object.fromEntries(rows.slice(1).map((r) => [r.split(',')[0], r.split(',')]))
  has(byService['5512007'][1], 'Mohammed', 'mismatch member spelled Mohammed')
  if (byService['5512031'][6] !== '') throw new Error('5512031 should have no phone')
  has(byService['5512019'][1], 'Chiamaka Ngozi Eze', 'declined member present')
  has(read('demo/fixtures/README.md'), 'scores that 72', 'mismatch goes to review at score 72')
})

check('the seed holds the planted cases in their states', () => {
  const seed = read('api/src/main/java/ng/csp/api/config/DemoSeed.java')
  has(seed, 'MISMATCH_SERVICE_NO = "5512007"', 'mismatch service number')
  has(seed, 'DECLINED_SERVICE_NO = "5512019"', 'declined service number')
  has(seed, 'JOIN_DEMO_SERVICE_NO = "5512002"', 'joining-demo service number')
  has(seed, 'enrolled = !declined && !mismatch && !joinDemo && row.phone() != null', 'enrolled only with phone, no mismatch, and not the joining-demo member')
  has(seed, 'status = declined ? "declined" : enrolled ? "enrolled" : "invited"', 'declined recorded, not chased')
})

check('NIN matching is HMAC-only; no encrypted NIN anywhere in Java', () => {
  const nin = read('api/src/main/java/ng/csp/api/domain/Nin.java')
  has(nin, 'public byte[] hmac(String nin)', 'HMAC matching')
  // The doc comment records that encryption used to exist and is gone; the
  // methods themselves must not.
  lacks(nin, 'encrypt(', 'encrypt method in Nin.java')
  lacks(nin, 'decrypt(', 'decrypt method in Nin.java')
  lacks(nin, 'NIN_ENCRYPTION', 'NIN encryption purpose in Nin.java')
  const java = [
    ...readdirSync(join(ROOT, 'api/src/main/java'), { recursive: true })
      .filter((f) => typeof f === 'string' && f.endsWith('.java'))
      .map((f) => read(join('api/src/main/java', f))),
    ...readdirSync(join(ROOT, 'api/src/test/java'), { recursive: true })
      .filter((f) => typeof f === 'string' && f.endsWith('.java'))
      .map((f) => read(join('api/src/test/java', f))),
  ].join('\n')
  lacks(java, 'nin_ciphertext', 'nin_ciphertext in Java')
  lacks(java, 'ninCipher', 'ninCipher in Java')
  const v22 = read('api/src/main/resources/db/migration/V22__federal_only_no_encrypted_nin.sql')
  has(v22, 'ALTER TABLE members DROP COLUMN IF EXISTS nin_ciphertext;', 'members ciphertext dropped')
  has(v22, 'ALTER TABLE beneficiaries DROP COLUMN IF EXISTS nin_ciphertext;', 'beneficiaries ciphertext dropped')
})

// ── 5. Batch lifecycle (A.4), covered by PayrollBatchTest ───────────────────
check('batch lifecycle tests exist: control totals, partial/rejected, idempotency, reversals', () => {
  const file = 'api/src/test/java/ng/csp/api/PayrollBatchTest.java'
  hasTest(file, 'buildComputesControlTotals')
  hasTest(file, 'buildRefusesMandateWithoutConsent')
  hasTest(file, 'missingLineIsRejectedAtReconciliation')
  hasTest(file, 'repostingIsIdempotent')
  hasTest(file, 'reversalBatchReversesPostedContribution')
  has(read(file), 'PARTIAL', 'partial lines')
})

// ── 6. Ledger append-only (A.4) ─────────────────────────────────────────────
check('the ledger is append-only and V22 leaves it that way', () => {
  const v2 = readdirSync(join(ROOT, 'api/src/main/resources/db/migration'))
    .filter((f) => f.startsWith('V2__'))
    .map((f) => read(join('api/src/main/resources/db/migration', f)))
    .join('\n')
  has(v2, 'contributions_append_only', 'append-only trigger')
  has(v2, 'append-only', 'append-only guard')
  const v22 = read('api/src/main/resources/db/migration/V22__federal_only_no_encrypted_nin.sql')
  for (const table of ['contributions', 'consent_records', 'benefit_case_stages', 'beneficiary_events', 'audit_log']) {
    has(v22, `ALTER TABLE ${table} DISABLE TRIGGER ${table}_append_only;`, `disable ${table}`)
    has(v22, `ALTER TABLE ${table} ENABLE TRIGGER ${table}_append_only;`, `re-enable ${table}`)
  }
})

// ── 7. Consent-before-mandate (A.4) ─────────────────────────────────────────
check('consent-before-mandate tests exist', () => {
  const file = 'api/src/test/java/ng/csp/api/EnrolmentTest.java'
  hasTest(file, 'enrolmentNeedsConsent')
  hasTest(file, 'consentMustNameThisMember')
  hasTest(file, 'consentAuthorisesOneMandate')
  hasTest(file, 'ninIsNeverStoredInTheClear')
  hasTest(file, 'aDeclinedMemberCanRejoin')
  hasTest(file, 'oneServiceNumberIsOnePerson')
})

console.log()
if (failures.length > 0) {
  console.log(`✗ ${failures.length} of ${passed + failures.length} phase-4 assertions failed:`)
  for (const f of failures) console.log(`  ${f}`)
  process.exit(1)
}
console.log(`✓ ${passed} phase-4 assertions passed — one federal sponsor, payroll only, two consoles, HMAC-only NIN`)
