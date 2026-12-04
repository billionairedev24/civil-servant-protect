# Console roles × capabilities

Source of truth: the backend. Permissions live in
`api/src/main/java/ng/csp/api/identity/Permission.java`, roles in
`api/src/main/java/ng/csp/api/identity/Role.java`. The frontend's `can()` reads the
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
| Ibrahim — admin | `SPONSOR_READ`, `SCHEDULE_UPLOAD`, `EXCEPTION_PROPOSE`, `MEMBERS_MANAGE`, `ROLES_MANAGE`, `BENEFIT_AMOUNTS_MANAGE` |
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
| Sponsor dashboard (own MDA) | ✓ | ✓ | ✓ | ✓ | ✗ | ✗¹ | Annotation `SPONSOR_READ` + scope (`SponsorController.java:49`, `identity/SessionUser.java:24`) |
| Schedule upload | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | Annotation `SCHEDULE_UPLOAD` (`SponsorController.java:102`); frontend: the upload flow is rendered only when `can('SCHEDULE_UPLOAD')` (`Schedule.tsx:169`) — hidden for roles without it, not disabled |
| Schedule history (uploaded schedules list) | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ | Annotation `SPONSOR_READ` (`SponsorController.java:135`, `GET /v1/sponsors/{sponsorId}/schedules`); frontend `useScheduleLoads` (`queries.ts:749`), `ScheduleHistory` (`Schedule.tsx:426`) — each row opens the load state and the signed roll file, so an uploaded schedule is visible to every role that may read it, in any session |
| Batch build | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD` (`PayrollBatchController.java:53`); frontend: the batch panel is rendered only when `can('BATCH_BUILD')` (`Schedule.tsx:896`) — hidden for roles without it |
| Batch authorise | ✗ | ✓† | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_AUTHORISE` (`PayrollBatchController.java:112`) + aspect `BATCH_AUTHORISE` + service maker≠checker (`PayrollBatchService.java:321,328`) + DB CHECK `authorised_by <> created_by` (`V20__payroll_batches.sql:80`); frontend `can('BATCH_AUTHORISE')` (`Schedule.tsx:897`) + `builtByMe` (`Schedule.tsx:903,1177`) — a disabled button with its reason when the signed-in officer built the batch, which is the intended maker≠checker control, not a dead end |
| Batch submit | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD` (`PayrollBatchController.java:121`); frontend: inside the batch panel, rendered only when `can('BATCH_BUILD')` |
| Remittance ingest | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD`, JSON and CSV (`PayrollBatchController.java:138,161`); frontend: inside the batch panel, rendered only when `can('BATCH_BUILD')` |
| Reconcile (incl. reversal batches) | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | Annotation `BATCH_BUILD` (`PayrollBatchController.java:173,187,205`); frontend: inside the batch panel, rendered only when `can('BATCH_BUILD')` |
| Exception propose | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | Annotation `EXCEPTION_PROPOSE` (`SponsorController.java:173`); frontend `can('EXCEPTION_PROPOSE')` (`Recon.tsx:440,487,667`) |
| Exception resolve | ✗ | ✓† | ✗ | ✗ | ✗ | ✗ | **No controller annotation** — aspect `@MakerChecker(EXCEPTION_RESOLVE)` (`sponsor/impl/SponsorServiceImpl.java`) + DB CHECK `resolved_by <> proposed_by` (`V4__reconciliation.sql:83`); frontend: the decision controls are rendered only when the session may propose or resolve (`Recon.tsx:461,632,701`) — a role with neither sees a read-only panel instead (`Recon.tsx:670`); Resolve is disabled with its reason when the resolver proposed the exception, matched exactly on `proposed_by` from the exception wire type (`Recon.tsx:507`) |
| Cycle close | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | **No controller annotation** — aspect `@MakerChecker(CYCLE_CLOSE, requiresProposal=false)` (`sponsor/impl/SponsorServiceImpl.java`); refused while exceptions are open; frontend: the button is rendered only when `can('CYCLE_CLOSE')` (`Recon.tsx:205,387`) — hidden for other roles, not disabled |
| Members manage (assisted enrol, NIN verify, review queue, leaver) | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ | Annotation `MEMBERS_MANAGE` (`EnrolmentController.java:65,94,106,124`; `LeaverController.java:50`); frontend `can('MEMBERS_MANAGE')` (`People.tsx:471,613,696`) |
| Roles manage (read console-user list) | ✗ | ✗ | ✗ | ✓ | ✗ | ✓ | Annotation `ROLES_MANAGE` (`SponsorController.java:293`); frontend: none — `ConsoleSettings` calls it unconditionally (`Admin.tsx:34`) and shows NotLive on refusal |
| Benefit-case read | ✓² | ✓² | ✓² | ✓² | ✓³ | ✓³ | ² Sponsor-scoped, limited projection, no amount/cause/documents — annotation `SPONSOR_READ` (`SponsorController.java:256`, `GET /sponsors/{id}/benefit-cases`); ³ scheme-wide queue — annotation `BENEFIT_CASE_READ_ANY` (`BenefitCaseController.java:137`) |
| Benefit-case decide | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | Annotation `BENEFIT_CASE_DECIDE` (`BenefitCaseController.java:172`); frontend `can('BENEFIT_CASE_DECIDE')` (`Assessing.tsx:63,207,302`) |
| Benefit-case pay | ✗ | ✗ | ✗ | ✗ | ✗ | ✓† | Annotation `BENEFIT_CASE_PAY` (`BenefitCaseController.java:154`) + service payer≠decider (`BenefitCaseService.java:697`) + DB `payer_is_not_decider` (`V21__benefit_cases_replace_claims.sql:144`); frontend `can('BENEFIT_CASE_PAY')` (`Assessing.tsx:64,380`) |
| Benefit amounts (edit the per-kind, per-tier amounts; served to members and officers on next load) | ✗ | ✗ | ✗ | ✓ | ✗ | ✗ | Annotation `BENEFIT_AMOUNTS_MANAGE` (`BenefitAmountsController.java`) + history table `benefit_amount_history` + audit-log row (`V25__benefit_kinds_and_amounts.sql`); frontend: the editor renders only when `can('BENEFIT_AMOUNTS_MANAGE')` (`Admin.tsx`), read-only otherwise |
| Reports / charts read | ✓ | ✓ | ✓ | ✓ | ✗ | ✓¹ | Annotation `SPONSOR_READ` (`SponsorController.java:275`, CSV export — a viewer may take one, by design); frontend `ConsoleReports` (`Admin.tsx`) — period chips, CSV downloads, and four charts (MonthlyContributions, BatchStatus, ExceptionsByKind, BenefitCasesByStatus), each gated in its hook on the scope it reads |
| Scheme-wide read (any sponsor's data) | ✗ | ✗ | ✗ | ✗ | partial⁴ | ✓ | Scope: `SessionUser.assertSponsorScope` (`identity/SessionUser.java:36`) forbids cross-sponsor access, with a `CSP_ADMIN` bypass. ⁴ Assessor reads benefit cases across MDAs only — no sponsor reads at all. |

¹ **Ops holds `SPONSOR_READ` and opens the dashboard.** `useSponsorDashboard()` routes an unscoped `csp_admin` session to `GET /v1/operations/dashboard` (`SponsorController.java:66`, Ops-only) and returns the scheme's first sponsor as the dashboard's sponsor, so every console screen built on it loads. The `/sponsors/me/dashboard` endpoint itself still 403s for an unscoped session (`identity/SessionUser.java:24`) — no console screen calls it for Ops. This was the blocker-9 trigger (Ops 403ing on the dashboard); fixed in blocker 9.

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
endpoints would be open to any authenticated session. The frontend mirrors it
with the exact proposer check: the exception wire type carries `proposed_by`
(`SponsorService.java`, `SponsorServiceImpl.java`), and Resolve is disabled
with its reason when it matches the session user (`Recon.tsx:507`).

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
  opens the scheme dashboard (`GET /v1/operations/dashboard`) and may
  read/write any sponsor's data through the `/{sponsorId}` endpoints (the
  `CSP_ADMIN` bypass in `assertSponsorScope`). Ops's Schedule screen is
  read-only oversight (blocker 10): scheme totals, per-sponsor cycle state,
  the MDA dropdown, batch detail and history, the schedule-history list, and
  Instruction CSV — no action buttons at all.
- **No role is scheme-wide by default.** Scheme-wide read is not a permission;
  it is the absence of a sponsor scope plus the permissions that admit it
  (`BENEFIT_CASE_READ_ANY`, and for Ops, `SPONSOR_READ` + the bypass).

## Frontend / backend mismatches (reported, not fixed here)

These are inconsistencies between what the UI offers and what the API allows.
The backend is the enforcement layer in every case, so none of these is a
hole — they are dead ends, or screens that show too much, or too little.

### Fixed in blocker 9 (kept for the record — do not re-report as open)

- **M1 — Sponsor console nav shows every screen to every role.** Fixed:
  `CONSOLE_NAV` items now carry a `needs` permission and the console filters
  on it, so a role is not offered a screen it may not use.
- **M2 — `/admin` nav offers sponsor screens to the assessor.** Fixed:
  `admin/nav.ts` gates every item on its permission; the assessor sees only
  `assessing`.
- **M3 — Ops is offered sponsor screens the dashboard endpoint refuses.**
  Fixed: `useSponsorDashboard()` routes Ops to `GET /v1/operations/dashboard`
  (see ¹ above); the screens load scheme-wide data.
- **M4 — `/admin` "Tiers, rules and roles" (settings) has no `needs`.**
  Fixed: settings is gated on `ROLES_MANAGE`; the assessor no longer sees it.
- **M5 — No route-level permission guard in either console.** Fixed: both
  consoles refuse at the route (a `RoleNotAvailable` screen) instead of
  rendering a NotLive dead end.
- **M6 — `GET /v1/operations/integration-calls/stuck` is gated by
  `ROLES_MANAGE`, not by an operations permission.** Fixed: the method now
  refuses anyone but `csp_admin` in its body.

### Still open

- **M7 — `ROLES_MANAGE` is read-only in the demo.** The only endpoint it
  gates is `GET /sponsors/{id}/users` (list) plus the stuck-calls read above.
  There is no endpoint to grant, change or revoke a role, so "roles manage"
  currently means "see who can do what", not "change who can do what". The
  Settings screen lists users and their permissions and offers no controls.
- **M8 — Oversight follows the working MDA, not silently `sponsors[0]`.**
  Sam's multi-MDA push (8d3047e) added a working-MDA picker in the shell;
  oversight screens read the picked MDA (defaulting to the first sponsor).
  Schedule and Reports have their own MDA dropdowns as well. Screens that
  read the active sponsor should name the MDA they are showing; where one
  does not, that is a display gap, not a silent wrong-MDA read.
- **M9 — Fixed (blocker 10 part 3).** The joining-review queue now has a
  screen: **Review queue** under People in the console (`/console/reviews`,
  also `/admin/reviews`), gated on `MEMBERS_MANAGE` (Ibrahim and Ops),
  wired to `GET`/`POST …/joining/reviews`; per-MDA via the shell's
  working-MDA picker, each row naming its MDA, decisions (`cleared` /
  `rejected`) requiring a reason recorded on the audit trail.
- **M10 — Fixed (blocker 10 part 3).** The benefit-requests screen no
  longer promises an MDA confirmation. The design (§7) has no such step —
  the Benefit Fund verifies the case from its own records — so the screen
  now says nothing is asked of the sponsor; "Awaiting you" is now
  "Reported" and the Reports CSV column is `newly_reported`. No endpoint
  was added and no permission changed. Note: the `awaiting_sponsor` column
  / `awaitingSponsor` wire field name survives as the "newly reported"
  flag; rename in a later cleanup if desired. If Sam later decides the
  flow genuinely needs the step, what's missing is a `BENEFIT_CASE_CONFIRM`
  -style permission, a `POST /v1/benefit-cases/{ref}/confirm-in-service`
  endpoint recording the confirmation as an audit stage, and a decision on
  whether `decide()` must wait for it.

## What the frontend gets right

- Every write button is gated by the same permission string the backend
  checks (`Schedule.tsx`, `Recon.tsx`, `People.tsx`, `Assessing.tsx` — see
  the matrix). On the Schedule screen (blocker 10) the gating is by
  **hiding**: a role that may not perform an action is not shown the action
  at all — the upload flow, the batch panel, and the authorise button are
  rendered only when the session holds the permission. A visible-but-disabled
  wall of buttons is not acceptable. The one deliberate exception is the
  maker≠checker rule: Authorise is shown to Musa and disabled with its
  reason when the batch is not a draft, or when Musa built it — that disable
  is the control, not a dead end.
- The MDA field on the Schedule screen is a dropdown fed by the API, never a
  typed name (blocker 10): a sponsor role sees its own MDA; Ops sees every
  sponsor under oversight. The value is the exact MDA name string the
  mandate register and batch build expect.
- An uploaded schedule is visible to every role that may read it, in any
  session: the schedule-history list (`GET /v1/sponsors/{sponsorId}/schedules`)
  shows every upload with its load state and signed roll file; nothing about
  an upload lives only in the uploader's browser session.
- On Recon (blocker 10 part 2) the gating is by **hiding**, as on Schedule:
  "Close the cycle" is rendered only for a role holding `CYCLE_CLOSE`
  (`Recon.tsx:205,387`); the exception decision controls (action cards, note,
  submit) are rendered only for a role that may propose or resolve — a reader
  sees the proposed resolution and who can act instead (`Recon.tsx:461,632,670,701`).
  The one deliberate exception is the maker≠checker rule: Resolve is shown to
  the resolver and disabled with its reason when the resolver proposed the
  exception, matched exactly on `proposed_by` from the exception wire type
  (`Recon.tsx:507,736`).
- The exception form routes to propose or resolve based on the session's
  permissions (`Recon.tsx:518-521`): a preparer gets "Send for approval", an
  approver gets "Resolve and go to next".
- Assessing "Read it" opens a real document (blocker 10 part 2): the seeded
  demo documents carry real files in the evidence store
  (`DemoSeed.java`), a document with no stored file answers 404 instead of
  500 (`BenefitCaseServiceImpl.java`), and a failed read shows an on-screen
  error instead of failing silently (`Assessing.tsx:235,315`).
- The Assessing screen separates decide and pay into different sections gated
  by different permissions, and tells a reader without `BENEFIT_CASE_PAY`
  that "Operations sends it — and never the person who approved it"
  (`Assessing.tsx:380-384`).
