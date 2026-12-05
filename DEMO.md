# Demo script — Civil Servant Protect (about 15 minutes)

This is the demo script from §12.2 of the final design document
(*Civil Servant Protect — Final Design v1.0, 2 December 2026*).
It runs the real flows — join, tier choice, monthly batch, benefit
request — against mock adapters and mock batch files.

**What is real here, and what is not:** the demo runs in **mock
integrations mode** (the default). There is no IPPIS connection, no NIMC
verification, no real money, no real SMS, and no real deductions. Every
member is fictional and every value on screen comes from a mock file or
the seeded demo data. The demo says so on its opening screen and on any
screen showing mock data. See [§12.4 of the design](#what-is-not-real)
and "What is NOT real" below.

**Before you start:** get the demo running with [SETUP.md](./SETUP.md)
— mock mode is the default, so no real service needs to be up. Open
the demo's opening screen first: it states what is not real before
anything else is shown.

**Demo data** (design §12.1): one fictional MDA, "Federal Ministry of
Works — demo", with 50 fictional members across grades GL01–GL17 and
CONPSS-based pay. All names, NIN references, service numbers and phone
numbers are invented and marked as demo data. Three grade-banded tiers
with illustrative figures, labelled illustrative until the fund sets
them: GL01–GL06 ₦1,000/month, GL07–GL12 ₦2,500/month, GL13–GL17
₦5,000/month. The family benefit in the demo is ₦2,000,000.

Planted cases to use in the script (from `demo/fixtures/README.md`):

- Name mismatch — Mohammed Abdullahi Bello, service `5512007`. The
  roster spells it "Mohammed"; the worker's NIN spells it "Muhammad".
  The mock verifier scores that 72 — same person, most likely, but not
  certain — so the case goes to the HR review queue (step 7).
- Member with no phone on record — Hauwa Abdullahi Musa, service
  `5512031` (empty `phone`). She joins with HR assistance.
- Declined invitation — Chiamaka Ngozi Eze, service `5512019`. She
  declines at the consent screen; she appears on no deduction
  instruction and nothing is deducted (step 4).
- Partial deduction — Halima Sani Ahmed, service `5512015`. Instructed
  ₦2,500, deducted ₦1,500 (`partial`, "net-pay floor applied"). Posts
  the amount actually received and flags the shortfall (step 5).
- Rejected line — Mariam Suleiman Bello, service `5512033`. Instructed
  ₦2,500, deducted ₦0 (`rejected`, "service number not on December
  payroll"). Posts nothing and creates an exception (step 5).
- Benefit case — `CASE-2026-0001`, beneficiary Hafsat Sani Garba, for
  member Sani Ibrahim Garba (`5512012`). The benefit is paid
  (`status: paid`); `CASE-2026-0002` is still `pending` (step 6).

45 of the 50 members hold a mandate for December 2026 and appear on
the deduction instruction. The five who do not — the declined member,
the member with no phone, the name-mismatch member in the review
queue, the joining-demo member, who holds no mandate yet, and the
member who left payroll in November, whose mandate has ended — hold no
mandate yet. The instruction total is ₦147,000; the
remittance totals ₦143,500 received (₦1,000 short on the partial line,
₦2,500 missing on the rejected line).

Demo fixtures live in `demo/fixtures/` (see "Demo files" below).

---

## 1. Invite (2 min)

The HR console shows the roster for the demo MDA. Send the
invitations; they go out through the mock outbox, so show the outbox
and read one invitation aloud.

**Say:** invitations go to the roster the MDA supplied. An invitation
is not enrolment — the worker chooses whether to join, and officers
are never measured on enrolment numbers.

## 2. Join (3 min)

A worker opens the invite and joins. The five-step joining flow
(design §4.2):

1. **Identify.** The worker enters their NIN or service number. No
   password, no account creation.
2. **Resolve.** The scheme looks them up in the mock IPPIS roster and
   shows the matched record — name, MDA, grade — for confirmation.
3. **Verify.** A one-time code goes to the phone on record. In the
   demo the code appears in the mock outbox — open it and read the
   code from there. (There is no fixed demo code.)
4. **Confirm and consent.** One screen shows what was loaded, from
   where, what it will be used for, the contribution, the family
   benefit, and the deduction mandate. The worker explicitly agrees.
   This screen is the consent record.
5. **Enrol.** A CSP-ID is issued, the tier is set, beneficiaries are
   nominated, and the mandate joins the next payroll batch.

Use a test member from the roster: Chinedu Emeka Obi, service
`5512002`, NIN reference `55510020085` (GL10, Federal Ministry of
Works). The mock NIN verifier matches a vNIN token against the
roster's `nin_ref` values — those are the test references, and no raw
NIN is stored anywhere.

Do not use Adaeze Nkiru Okafor (`5512001`) for this step: she is
seeded as already enrolled (CSP-114-88214), so the flow stops at
consent with "You are already a member." She is the demo member for
signing in to the member app, not for joining.

**Say:** identity comes from the source record, not from anything
the worker types about themselves, and the consent screen is the
record of what they agreed to.

## 3. Choose a tier (2 min)

The tier picker shows, for the worker's own grade and pay: the monthly
contribution, the family benefit, and the take-home impact — in naira,
side by side. The recommended tier (from the worker's grade) is
highlighted; the worker confirms it or picks another.

**Say:** the figures are illustrative until the fund sets them. The
choice is extra family benefit on top of the statutory group life
their employer already pays for (3× annual emolument) — not a
replacement for it. A deduction can never take home pay below the
net-pay floor, however high a tier the worker picks.

## 4. Decline path (1 min)

Chiamaka Ngozi Eze (`5512019`) declines the invitation. Show the
record: it reads "declined".

**Say:** declining changes nothing — no deduction, no effect on pay,
employment, or statutory group life. They are not chased, and they
can join at the next enrolment window.

## 5. Monthly batch (3 min)

> **Implemented on demo/final-design, not yet verified end-to-end
> (CI has not run green).** This step is written as specified in
> design §12.2 / §6. Do not present it as working until it has been
> verified end-to-end. Run it only against the mock files below.

Build the batch from the mandate register, then work the six steps
of the monthly batch cycle (design §6.1) in the console's Schedule
screen, in the **Monthly payroll batch** panel under the schedule file:

1. **Mandate register.** The panel's register lists the members with
   an active deduction mandate — member, tier, monthly contribution —
   with the count and the month's total. Only members who opted in
   appear. A member who declined, or whose consent does not cover the
   payroll deduction, is not on the list and is never deducted.
2. **Batch build.** Sign in as Amina (sponsor_preparer). Set the
   payroll month to December 2026 and the MDA to Federal Ministry of
   Works, and press **Build batch**. The batch appears with its control
   totals — line count, total instructed, hash total — and its lines.
   A second build for the same month and MDA is refused, so the same
   members are never deducted twice.
3. **Authorise.** Sign out and sign in as Musa (sponsor_approver).
   Open the batch from the history below the panel and press
   **Authorise**. The officer who built a batch can never authorise
   it — the button is greyed out for the maker, and the server refuses
   them too. (Musa also holds the build permission, so the rule is
   maker ≠ checker, not "Amina builds, Musa authorises".)
4. **Submit.** Back as Amina, press **Submit to IPPIS**. The
   instruction file goes out; **Instruction CSV** downloads what was
   sent, to show or file.
5. **Ledger posting.** Press **Upload remittance CSV** and upload
   `demo/fixtures/remittance.csv` — but first rewrite it: the file's
   `batch_id` column carries the placeholder `BATCH-2026-12-WKS-001`,
   and the server refuses any row whose batch id is not this batch's
   UUID. Replace that value on every row with the batch UUID shown in
   the panel (copy it from the panel, under the control totals). The
   panel reports what the remittance did — matched, partial, rejected,
   exceptions. Expect 43 matched, 1 partial, 1 rejected, and 2
   exceptions (44 contributions posted: the partial posts what arrived,
   the rejected posts nothing). Each member's contribution ledger is
   posted from the remittance file — never from the instruction file. A month shows as
   received only when the remittance says so. Re-uploading the same
   file changes nothing.
6. **Reconciliation.** Press **Reconcile**. Every line ends matched,
   partial, or rejected; a line the remittance never mentioned is
   rejected here, with an exception. Check the exceptions queue on the
   Recon screen: matched, partial (less than expected), and rejected
   (not deducted) lines. A partial deduction posts the amount actually
   received and flags the shortfall; a rejected line posts nothing and
   creates an exception with the reason.

Use the planted lines: Halima Sani Ahmed (`5512015`) — instructed
₦2,500, deducted ₦1,500, "net-pay floor applied"; Mariam Suleiman
Bello (`5512033`) — instructed ₦2,500, deducted ₦0, "service number
not on December payroll".

**Say:** money moves in batches, once a month, from the payroll run.
There is no per-person debit. The ledger is append-only — a
correction is a new entry, never an edit — and reprocessing the same
remittance file changes nothing.

## 6. Benefit case (2 min)

> **Implemented on demo/final-design, not yet verified end-to-end
> (CI has not run green).** This step is written as specified in
> design §12.2 / §7. Do not present it as working until it has been
> verified end-to-end.

File a benefit request for a fictional deceased member:

1. **Notification.** A beneficiary or HR officer reports the death,
   with the member's CSP-ID or service number.
2. **Verification.** The death certificate and the beneficiary's
   identity are verified, and the beneficiary is matched against
   the nomination on record, including the share where more than
   one beneficiary is named.
3. **Decision.** The scheme confirms membership was active,
   contributions were current per the ledger, and the benefit
   amount per the scheme rules.
4. **Payment.** The benefit is paid to the nominated beneficiary's
   bank account. In the demo this produces the mock payout file
   (`payout.csv`); no real money moves.
5. **Record.** The full trail — notification, documents, decision,
   payment — is stored against the member's record and visible to
   the beneficiary on request.

The planted case is `CASE-2026-0001`: beneficiary Hafsat Sani Garba,
for member Sani Ibrahim Garba (`5512012`) — paid, ₦2,000,000.
`CASE-2026-0002` is still pending.

**Say:** this is a benefit request, decided and paid from the pooled
Benefit Fund — not an insurance claim. The whole trail is kept, so
a family can see where their request stands.

## 7. Review queue (2 min)

Sign in as Ibrahim or Ops and open **Review queue** under People in the
console. The queue is the API endpoints (`GET
/sponsors/{sponsorId}/joining/reviews` and `POST
.../reviews/{profileId}/resolve` in `EnrolmentController`), surfaced by
that screen — one MDA at a time, picked in the shell's working-MDA picker
for back-office staff.

Resolve the planted name-mismatch member in the review queue:
Mohammed Abdullahi Bello (`5512007`) — roster says "Mohammed", NIN
says "Muhammad", verifier score 72. Show the mismatch, the
fuzzy/partial match and date-of-birth agreement used to weigh it, and
the decision with its reason, recorded in the audit trail.

**Say:** the scheme never hard-fails on a name alone. Names differ
across NIN, payroll, and bank records; a mismatch goes to a person,
not to a dead end. The member with no phone on record is the other
case for this queue — HR-assisted joining, in person at the MDA.

---

## Demo files

Files live in `demo/fixtures/` and are versioned with the demo
(design §12.3). The demo "processes payments monthly" by running
the batch engine for a chosen payroll month: it reads the mandate
register, writes `deduction_instruction.csv`, then the operator drops
in the matching `remittance.csv` (prepared in advance with the planted
exceptions) and the engine posts and reconciles. Before uploading the
fixture remittance, rewrite its `batch_id` column from the placeholder
`BATCH-2026-12-WKS-001` to the batch's UUID, shown in the batch panel
— the server refuses any row for another batch (see step 5 above).

| File | Contents |
|---|---|
| `roster.csv` | `service_no, full_name, dob, grade, mda, gross_pay_monthly, phone, nin_ref` |
| `deduction_instruction.csv` | `batch_id, payroll_month, mda, service_no, csp_id, amount, line_hash` |
| `remittance.csv` | `batch_id, service_no, deducted_amount, status, reason` |
| `payout.csv` | `case_id, beneficiary_name, bank, account_ref, amount, status` |

One payroll month in the fixtures: `2026-12`, batch
`BATCH-2026-12-WKS-001`. The loader validates the header of every
file at startup and refuses to start on a mismatch.

## What is NOT real

(design §12.4) No IPPIS connection, no NIMC verification, no real
money, no real SMS, no real deductions. Fictional members only. The
demo states this on its opening screen and on any screen showing mock
data. Tier figures are illustrative until the fund sets them. The
five locales (English, Hausa, Yorùbá, Igbo, Nigerian Pidgin) are
present so the layout can be shown in each; the non-English strings
have not had a native-speaker pass.

## If someone asks…

- **"Is this insurance?"** No. It is a government-backed staff
  welfare and family benefit scheme. There is no premium, no
  policy, no underwriter, and no claim — there is a contribution,
  a family benefit, and a benefit request.
- **"Where does the money come from?"** The monthly payroll batch.
  Contributions are deducted at source on the IPPIS payroll run
  and remitted in bulk per MDA. No per-person debits.
- **"What if the real systems were connected?"** Swapping demo for
  real is a change to the adapter, not to the screens or the batch
  engine — one typed interface per source (design §11).
- **"What is still being built?"** Steps 5 and 6 above are marked
  with what they need. Do not demo them as working until the batch
  engine and benefit case handling have landed.
