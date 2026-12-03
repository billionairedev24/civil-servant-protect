# Civil Servant Protect

A government-backed staff welfare and family benefit scheme for
Nigerian civil servants. **Not insurance.**

Members contribute a small fixed amount each month, deducted from
pay. If a member dies, a defined benefit is paid to their nominated
next of kin from the pooled Benefit Fund, under the scheme's rules.

The product is **administration you can audit**: a CSP-ID, a
contribution ledger nobody can quietly edit, and a benefit trail that
is time-stamped and append-only.

There is no premium, no policy, no underwriter, no sum assured, and
no claim. There is a contribution, a defined benefit, a member, and a
benefit request. That is a deliberate structuring choice: the scheme
is government-backed and administered within government, so it is
designed to sit outside insurance regulation. Whether any regulator
treats it as insurance turns on how it actually works, not on what it
is called — the boundary decisions and open legal questions in the
design document must be confirmed by counsel before launch.

## Who it is for

Federal civil servants first. State and local government are later
phases. No private coverage.

It does not replace the statutory group life the employer already
pays for (3× annual emolument). It is a visible, voluntary top-up:
proof of benefit, beneficiary nomination, and a benefit status the
member can actually see.

## How it works

1. **Invite.** An MDA roster becomes invitations, tracked as
   invited / enrolled / declined / exited. Officers are never
   measured on enrolment numbers.
2. **Join — five steps, no accounts.** A member never creates an
   account, username, or password. They enter their NIN or service
   number, the scheme resolves them from the source record, a
   one-time code goes to the phone on record, and they confirm and
   consent on one screen — what was loaded, from where, for what
   purpose, the contribution, the benefit, and the deduction
   mandate. A CSP-ID is then issued, the tier is set, beneficiaries
   are nominated, and the mandate joins the next payroll batch.
   A worker who declines is recorded as "declined", is not chased,
   and may join at a later enrolment window.
3. **Choose a tier.** Each tier is one monthly contribution and one
   family benefit, shown in plain naira with the take-home impact
   for the worker's own grade and pay. The scheme recommends one
   tier from the worker's grade; the worker confirms it or picks
   another. Tier figures are illustrative until the fund sets them.
   A deduction can never take home pay below the net-pay floor.
4. **Monthly payroll batch.** Contributions are deducted at source
   on the monthly IPPIS payroll run and remitted in bulk per MDA.
   No per-person debits. The cycle is: mandate register → batch
   build → authorise (maker–checker) → submit → bulk settlement
   with remittance file → ledger posting from the remittance file
   → reconciliation and reversals. Control totals on every file;
   reprocessing the same file changes nothing.
5. **Benefit request.** A beneficiary or HR officer reports a
   death; documents and the nominated beneficiary are verified; the
   scheme confirms membership and the benefit amount; the benefit
   is paid to the nominated beneficiary's bank account; the full
   trail is kept on the member's record.

## Identity and auth — two populations, two models

- **Members (workers) never have accounts.** They verify by phone
  one-time code into a short-lived session bound to that one
  member's record, which then expires. No password, no refresh
  token, no persistent sign-in. The verification method used is
  written to the audit trail.
- **Administrators have accounts.** HR officers and scheme admins
  sign in to the consoles through the **embedded Spring
  Authorization Server** (OAuth 2.1 / OpenID Connect, authorization
  code with PKCE). Roles: HR officer (own MDA only), scheme admin
  (all MDAs, tiers and rules), auditor (read-only). Batch maker and
  batch checker are two distinct admin identities — the person who
  builds a batch can never authorise it. Every admin action is
  recorded with the identity from the token. The authorization
  server does not store member identities, hold NINs, or verify
  members.

## Money and records

- **Append-only contribution ledger.** Corrections are new entries,
  never edits. A month shows as received only when the remittance
  file says so.
- **Hash-chained audit log.** Every identity lookup, consent,
  mandate change, batch action, and benefit decision is recorded in
  an append-only trail.
- **Consent is the artefact.** No mandate exists without a consent
  record (scope, method, timestamp). Withdrawing ends future
  processing and stops deductions from the next batch.
- **NINs are tokenised.** No raw 11-digit NIN is stored anywhere.
  The scheme keeps the verification receipt, not the number.

## Demo mode

The demo runs in **mock integrations mode by default**: mock IPPIS
adapter reading a roster CSV, mock NIN verifier, mock SMS outbox,
mock payout file. No real IPPIS, NIMC, bank, or money. Demo
fixtures (50-member roster, batch, remittance, and payout CSVs)
live in `demo/fixtures/`. Every external source sits behind one
typed interface, so swapping demo for real is an adapter change,
not a change to the screens or the batch engine — see §11 of the
design document.

**Showing this to someone?** [DEMO.md](./DEMO.md) is the 15-minute
script: invite → join → tier choice → decline path → batch →
benefit case → review queue.

## Running it

[SETUP.md](./SETUP.md) covers the stack (Java 25 / Maven API,
Postgres via Docker Compose, embedded Spring Authorization Server —
Keycloak is removed), the demo modes, and the env-configured console
accounts. There are no hard-coded demo accounts and no fixed
one-time code anywhere in the setup.

## Tests

See [SETUP.md](./SETUP.md) — API tests with Maven, frontend tests
with npm. The tests cover identity (match, mismatch, no phone on
record), the batch lifecycle (control totals, partial and rejected
lines, idempotency, reversals), the append-only ledger, and
consent-before-mandate.

## Language

Member-facing copy exists in five locales — English, Hausa, Yorùbá,
Igbo, and Nigerian Pidgin — with a completeness rule: a missing
string fails the build rather than falling back silently. The
non-English strings are machine-drafted and have not had a
native-speaker pass.

## Design document

The design that governs this repo is *Civil Servant Protect —
Final Design v1.0* (2 December 2026). Where this README and the
design differ, the design wins. Open questions the design leaves
for decision — tier figures, exit rules, the net-pay floor,
tier-change windows, the IPPIS route, the NIN verification
provider, pilot size, benefit service standards — are in §13 of
that document.

## What this is not

- Not insurance, and not a replacement for the statutory group
  life duty.
- Not a live integration: nothing here talks to IPPIS, NIMC, or a
  bank until a real adapter is built and the OAGF/OHCSF agreement
  is in place.
- Not a pilot: the 50-member demo set is for showing, not for
  piloting.
