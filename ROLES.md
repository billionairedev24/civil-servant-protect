# Console roles × capabilities

Source of truth: the backend. Permissions live in
`api/src/main/java/ng/csp/api/auth/Permission.java`, roles in
`api/src/main/java/ng/csp/api/auth/Role.java`. The frontend's `can()` reads the
same permission strings from the session
(`src/api/auth.tsx:276`, `src/api/types.ts:25-35`), so a button and an
`@PreAuthorize` rule name the same capability — but only the backend enforces
anything. A `can()` gate is a courtesy; a missing one is a confusing screen,
never a hole.

Demo officers (seeded in `api/src/main/java/ng/csp/api/config/DemoSeed.java:218-241`,
usernames in `render.yaml:45-60`):

| Officer | Username | Role | Scope |
|---|---|---|---|
| Amina Bello | `amina` | `sponsor_preparer` | One sponsor (CSP-114, Federal Ministry of Works) |
| Musa Danjuma | `musa` | `sponsor_approver` | One sponsor (CSP-114) |
| Ngozi Eze | `ngozi` | `sponsor_viewer` | One sponsor (CSP-114) |
| Ibrahim Sule | `ibrahim` | `sponsor_admin` | One sponsor (CSP-114) |
| A. Bello | `assessor` | `assessor` | Unscoped — the whole scheme's benefit cases |
| CSP Operations | `ops` | `csp_admin` | Unscoped — the whole scheme |

## Permission sets

| Role | Permissions |
|---|---|
| Amina — preparer | `SPONSOR_READ`, `SCHEDULE_UPLOAD`, `BATCH_BUILD`, `EXCEPTION_PROPOSE` |
| Musa — approver | `SPONSOR_READ`, `SCHEDULE_UPLOAD`, `BATCH_BUILD`, `BATCH_AUTHORISE`, `EXCEPTION_PROPOSE`, `EXCEPTION_RESOLVE`, `CYCLE_CLOSE` |
| Ngozi — viewer | `SPONSOR_READ` |
| Ibrahim — admin | `SPONSOR_READ`, `SCHEDULE_UPLOAD`, `EXCEPTION_PROPOSE`, `MEMBERS_MANAGE`, `ROLES_MANAGE` |
| Assessor | `BENEFIT_CASE_READ_ANY`, `BENEFIT_CASE_DECIDE` |
| Ops — csp_admin | `SPONSOR_READ`, `BENEFIT_CASE_READ_ANY`, `BENEFIT_CASE_PAY`, `MEMBERS_MANAGE`, `ROLES_MANAGE` |

## Matrix

✓ allowed · ✗ denied · ✓† allowed with a second-person condition (see notes).
"Enforced" names the layer that actually refuses: **annotation** (`@PreAuthorize`
on the controller), **aspect** (`@MakerChecker` on the service method),
**service** (a check inside the service method), **DB** (a CHECK constraint),
**frontend** (`can()` disabling a button — cosmetic only), **scope**
(`SessionUser.assertSponsorScope` / `requireSponsorId`).

| Capability | Amina (preparer) | Musa (approver) | Ngozi (viewer) | Ibrahim (admin) | Assessor | Ops (csp_admin) | Enforced by |
|---|---|---|---|---|---|---|---|
| Sponsor dashboard (own MDA) | ✓ | ✓ | ✓ | ✓ | ✗ | ✗¹ | Annotation `SPONSOR_READ` + scope (`SponsorController.java:45`, `SessionUser.java:24`) |
| Schedule upload | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | Annotation `SCHEDULE_UPLOAD` (`SponsorController.java:78`); frontend `can('SCHEDULE_UPLOAD')` (`Schedule.tsx:80,216`) |
| Batch build | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD` (`PayrollBatchController.java:53`); frontend `can('BATCH_BUILD')` (`Schedule.tsx:340,499`) |
| Batch authorise | ✗ | ✓† | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_AUTHORISE` (`PayrollBatchController.java:112`) + aspect `BATCH_AUTHORISE` + service maker≠checker (`PayrollBatchService.java:321,328`) + DB CHECK `authorised_by <> created_by` (`V20__payroll_batches.sql:80`); frontend `can('BATCH_AUTHORISE')` + `builtByMe` (`Schedule.tsx:341,347,600`) |
| Batch submit | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD` (`PayrollBatchController.java:121`); frontend `can('BATCH_BUILD')` (`Schedule.tsx:371`) |
| Remittance ingest | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD`, JSON and CSV (`PayrollBatchController.java:138,161`); frontend `can('BATCH_BUILD')` (`Schedule.tsx:690`) |
| Reconcile (incl. reversal batches) | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD` (`PayrollBatchController.java:173,187,205`); frontend `can('BATCH_BUILD')` (`Schedule.tsx:379`) |
| Exception propose | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | Annotation `EXCEPTION_PROPOSE` (`SponsorController.java:133`); frontend `can('EXCEPTION_PROPOSE')` (`Recon.tsx:440,487,667`) |
| Exception resolve | ✗ | ✓† | ✗ | ✗ | ✗ | ✗ | **No controller annotation** — aspect `@MakerChecker(EXCEPTION_RESOLVE)` (`SponsorService.java:419`) + DB CHECK `resolved_by <> proposed_by` (`V4__reconciliation.sql:83`); frontend `can('EXCEPTION_RESOLVE')` (`Recon.tsx:439,487,667`) |
| Cycle close | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | **No controller annotation** — aspect `@MakerChecker(CYCLE_CLOSE, requiresProposal=false)` (`SponsorService.java:514`); refused while exceptions are open; frontend `can('CYCLE_CLOSE')` (`Recon.tsx:203,377`) |
| Members manage (assisted enrol, NIN verify, review queue, leaver) | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ | Annotation `MEMBERS_MANAGE` (`EnrolmentController.java:65,94,106,124`; `LeaverController.java:50`); frontend `can('MEMBERS_MANAGE')` (`People.tsx:471,613,696`) |
| Roles manage (read console-user list) | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ | Annotation `ROLES_MANAGE` (`SponsorController.java:253`); frontend: none — `ConsoleSettings` calls it unconditionally (`Admin.tsx:34`) and shows NotLive on refusal |
| Benefit-case read | ✓² | ✓² | ✓² | ✓² | ✓³ | ✓³ | ² Sponsor-scoped, limited projection, no amount/cause/documents — annotation `SPONSOR_READ` (`SponsorController.java:215-216`, `GET /sponsors/{id}/benefit-cases`); ³ scheme-wide queue — annotation `BENEFIT_CASE_READ_ANY` (`BenefitCaseController.java:137`) |
| Benefit-case decide | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | Annotation `BENEFIT_CASE_DECIDE` (`BenefitCaseController.java:172`); frontend `can('BENEFIT_CASE_DECIDE')` (`Assessing.tsx:63,207,302`) |
| Benefit-case pay | ✗ | ✗ | ✗ | ✗ | ✗ | ✓† | Annotation `BENEFIT_CASE_PAY` (`BenefitCaseController.java:154`) + service payer≠decider (`BenefitCaseService.java:697`) + DB `payer_is_not_decider` (`V21__benefit_cases_replace_claims.sql:144`); frontend `can('BENEFIT_CASE_PAY')` (`Assessing.tsx:64,380`) |
| Reports / charts read | ✓ | ✓ | ✓ | ✓ | ✗ | ✓¹ | Annotation `SPONSOR_READ` (`SponsorController.java:234-235`, CSV export — a viewer may take one, by design); frontend: none — `ConsoleReports` calls it unconditionally (`Admin.tsx:224`). No charts exist yet; the Reports screen is period chips + CSV downloads only. |
| Scheme-wide read (any sponsor's data) | ✗ | ✗ | ✗ | ✗ | partial⁴ | ✓ | Scope: `SessionUser.assertSponsorScope` (`SessionUser.java:36`) forbids cross-sponsor access, with a `CSP_ADMIN` bypass. ⁴ Assessor reads benefit cases across MDAs only — no sponsor reads at all. |

¹ **Ops holds `SPONSOR_READ` but cannot open the dashboard.** Every console
screen starts from `GET /v1/sponsors/me/dashboard` (`src/api/client.ts:513`),
and that handler calls `session.requireSponsorId()`
(`SessionUser.java:24`), which throws for an unscoped session. So Ops 403s on
the dashboard, and on every screen built on it (dashboard, schedule, recon,
reports, settings) — even though Ops is allowed to read any sponsor's data
through the `/{sponsorId}` endpoints, because `assertSponsorScope` explicitly
bypasses `CSP_ADMIN`. The permission is real; the entry point is sponsor-only.
This is the blocker-9 trigger: signed in as Ops, the console is a wall of
"not live" panels.

² Sponsor benefit cases carry no amount, cause or document
(`BenefitCaseService.SponsorCase`); the full case is the assessor/Ops queue.

## Two-person rules (already in code — do not weaken)

**Batch maker ≠ checker.** Amina builds a batch; Musa authorises it — but Musa
may not authorise a batch Musa built. Enforced three times, deliberately:
`@PreAuthorize(BATCH_AUTHORISE)` on the controller, the `@MakerChecker`
aspect checking the committing permission, the service refusing
`maker_is_checker` (`PayrollBatchService.java:328`), and the database CHECK
`authorised_by <> created_by`. The frontend mirrors it with `builtByMe`
(`Schedule.tsx:347,600`) — a disabled button, not the control.

**Exception maker ≠ checker.** A preparer proposes (`EXCEPTION_PROPOSE`); an
approver resolves (`EXCEPTION_RESOLVE`) — and only if a proposal exists, and
only if the approver is not the proposer. The aspect enforces all three
(`MakerCheckerAspect.java:28-66`); the DB CHECK `resolved_by <> proposed_by`
is the guarantee underneath. Note the controller method has **no**
`@PreAuthorize` (`SponsorController.java:146`): the aspect is the enforcement
layer for resolve and for cycle close. If the aspect were ever disabled, both
endpoints would be open to any authenticated session.

**Cycle close is checker-only, not maker–checker.** There is no separate
proposal to commit — the month's work is the proposal — so `requiresProposal`
is false, and close is refused while any exception is undecided
(`SponsorService.java:514`).

**Decide ≠ pay.** `BENEFIT_CASE_DECIDE` (assessor) and `BENEFIT_CASE_PAY`
(Ops) are separate permissions held by separate roles on purpose: the benefit
officer decides a case is good; operations sends the money. One account
holding both could approve a payout and then make it. Enforced by the
permission split, by the service refusing `decider_is_payer`
(`BenefitCaseService.java:697`), and by the DB constraint
`payer_is_not_decider`. Paying also requires the case to be `approved` with an
amount, and the case reference is the idempotency key — a second payment for
the same case is refused.

**Admin is deliberately not a superset.** Ibrahim (sponsor_admin) runs the
roster and the roles but cannot authorise a batch, resolve an exception, or
close a cycle. Giving the person who grants permissions the power to also
approve money is how one account quietly becomes both halves of a two-person
rule (`Role.java`, `SPONSOR_ADMIN`).

## Sponsor-scoped vs unscoped

- **Sponsor-scoped** (Amina, Musa, Ngozi, Ibrahim): one sponsor, enforced by
  `assertSponsorScope` on every `/{sponsorId}` endpoint and by
  `requireSponsorId()` on `/sponsors/me/dashboard`. A sponsor officer cannot
  read another MDA by editing the path. `Role.isSponsorSide()` is exactly the
  `SPONSOR_*` roles.
- **Unscoped** (assessor, Ops): `sponsorId` is null in the session. The
  assessor sees benefit cases across every MDA and nothing sponsor-side. Ops
  sees benefit cases across every MDA and may read/write any sponsor's data
  through the `/{sponsorId}` endpoints (the `CSP_ADMIN` bypass in
  `assertSponsorScope`) — but **not** through `/sponsors/me/dashboard`, which
  demands a sponsor (see ¹ above).
- **No role is scheme-wide by default.** Scheme-wide read is not a permission;
  it is the absence of a sponsor scope plus the permissions that admit it
  (`BENEFIT_CASE_READ_ANY`, and for Ops, `SPONSOR_READ` + the bypass).

## Frontend / backend mismatches (reported, not fixed here)

These are inconsistencies between what the UI offers and what the API allows.
The backend is the enforcement layer in every case, so none of these is a
hole — they are dead ends, or screens that show too much, or too little.

- **M1 — Sponsor console nav shows every screen to every role.**
  `src/surfaces/console/nav.ts:26-36`: no `CONSOLE_NAV` item has a `needs`
  permission, so the filter at `SponsorConsoleApp.tsx:172` hides nothing.
  Ngozi (viewer) sees "Add / remove" and "Monthly schedule"; the screens
  render and only the action buttons are disabled. The comment at
  `SponsorConsoleApp.tsx:122-124` ("an item the session may not use is not
  shown at all") is not true for this console. Backend still refuses every
  write; the mismatch is cosmetic.
- **M2 — `/admin` nav offers sponsor screens to the assessor, who holds no
  `SPONSOR_READ`.** `src/surfaces/admin/nav.ts:27-42`: only `assessing` has a
  `needs` (`BENEFIT_CASE_READ_ANY`). Dashboard, Schedule oversight,
  Reconciliation oversight, Remittances, Reports and Settings are all shown to
  the assessor, and every one of them starts from `useSponsorDashboard()`,
  which 403s for the assessor — so they render as "Loading…" / NotLive dead
  ends. Only `assessing` works for the assessor.
- **M3 — Ops is offered sponsor screens the dashboard endpoint refuses.**
  Same nav as M2, plus the sponsor console: Ops holds `SPONSOR_READ` and the
  `CSP_ADMIN` scope bypass, so the `/{sponsorId}` reads are allowed — but the
  UI only ever calls `/sponsors/me/dashboard`, which 403s for an unscoped
  session (`SessionUser.java:24`). The frontend hides (by breaking) what the
  backend allows. This is the reported blocker-9 symptom.
- **M4 — `/admin` "Tiers, rules and roles" (settings) has no `needs`.**
  `src/surfaces/admin/nav.ts:38`: the assessor sees it; `ConsoleSettings`
  (`src/surfaces/console/screens/Admin.tsx:32-46`) calls `useConsoleUsers`
  (`ROLES_MANAGE`) and `useAuditTrail` (`SPONSOR_READ`), both forbidden for
  the assessor, so the screen is a NotLive dead end. Ops sees it and it works.
- **M5 — No route-level permission guard in either console.**
  `SponsorConsoleApp.tsx:60` and `SchemeAdminApp.tsx:62` check only
  `signedIn`. Any signed-in console user can open any `/console/*` or
  `/admin/*` URL; the screen renders and its API calls fail (NotLive) rather
  than the route refusing. Consequence: a sponsor officer can open `/admin`
  and see sponsor-scoped screens (allowed by the backend — same endpoints),
  and an assessor or Ops can open `/console` and see sponsor screens that 403.
- **M6 — `GET /v1/operations/integration-calls/stuck` is gated by
  `ROLES_MANAGE`, not by an operations permission.**
  `api/src/main/java/ng/csp/api/integration/IntegrationController.java:37`.
  The endpoint's own doc says "Operations only" and "the subject column
  carries CSP-IDs from every rail, which is exactly what a sponsor must not
  see" — but Ibrahim (sponsor_admin) holds `ROLES_MANAGE`, so a sponsor-scoped
  admin passes the gate. No frontend surface calls this endpoint (nothing in
  `src/` references it), so the exposure is API-only, and the row-level policy
  underneath may still refuse rows — but the permission gate does not match
  the documented intent.
- **M7 — `ROLES_MANAGE` is read-only in the demo.** The only endpoint it
  gates is `GET /sponsors/{id}/users` (list) plus the stuck-calls read above.
  There is no endpoint to grant, change or revoke a role, so "roles manage"
  currently means "see who can do what", not "change who can do what". The
  Settings screen lists users and their permissions and offers no controls.

## What the frontend gets right

- Every write button is gated by the same permission string the backend
  checks (`Schedule.tsx`, `Recon.tsx`, `People.tsx`, `Assessing.tsx` — see the
  matrix). No button is offered that the API would refuse, except through the
  nav/dead-end cases above.
- The authorise button additionally disables when the signed-in officer built
  the batch (`builtByMe`, `Schedule.tsx:347,600`), matching the backend's
  maker≠checker rule.
- The exception form routes to propose or resolve based on the session's
  permissions (`Recon.tsx:487-488`): a preparer gets "Send for approval", an
  approver gets "Resolve and go to next", and the button is disabled when the
  session holds neither.
- The Assessing screen separates decide and pay into different sections gated
  by different permissions, and tells a reader without `BENEFIT_CASE_PAY`
  that "Operations sends it — and never the person who approved it"
  (`Assessing.tsx:380-384`).
