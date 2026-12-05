# Demo fixtures

**All demo data.** Every name, NIN reference, service number, phone number,
bank account and amount in these files is invented, for showing the product
with. Nothing here is a real person, a real payroll record, or real money.
The demo says so on its opening screen and on any screen showing mock data
(design document §12.4).

## Files

| File | Schema (§12.3) | Used by |
|---|---|---|
| `roster.csv` | `service_no, full_name, dob, grade, mda, gross_pay_monthly, phone, nin_ref` | Mock IPPIS payroll record; mock NIN verification table |
| `deduction_instruction.csv` | `batch_id, payroll_month, mda, service_no, csp_id, amount, line_hash` | Mock IPPIS deduction (the instruction the batch engine submits) |
| `remittance.csv` | `batch_id, service_no, deducted_amount, status, reason` | Mock IPPIS deduction (what IPPIS says was deducted) |
| `payout.csv` | `case_id, beneficiary_name, bank, account_ref, amount, status` | Mock payout (benefit payment outcomes) |

Amounts are **naira** in the files; the mock adapters convert to kobo on the
way in. Gross pay is CONPSS-based and illustrative. One fictional MDA:
Federal Ministry of Works. One payroll month: `2026-12`, batch
`BATCH-2026-12-WKS-001`.

The `nin_ref` column holds the demo's test NIN references. The mock NIN
verifier matches a vNIN token against them; a real NINAuth adapter would
exchange the token with NIMC instead. No raw NIN is stored anywhere.

## Tiers (illustrative, until the fund sets them)

| Grade | Monthly contribution |
|---|---|
| GL01–GL06 | ₦1,000 |
| GL07–GL12 | ₦2,500 |
| GL13–GL17 | ₦5,000 |

The family benefit in `payout.csv` is ₦2,000,000 — illustrative, the same
figure the API's benefit schedule quotes.

## Planted cases (§12.1)

| Case | Where | What happens in the demo |
|---|---|---|
| Name mismatch | `roster.csv` — Mohammed Abdullahi Bello, service `5512007` | The roster spells it "Mohammed"; the worker's NIN spells it "Muhammad". The mock verifier scores that 72 — same person, most likely, but not certain — so the case goes to the HR review queue instead of passing or hard-failing. |
| No phone on record | `roster.csv` — Hauwa Abdullahi Musa, service `5512031` (empty `phone`) | The mock SMS adapter refuses with `NO_PHONE`. She joins with HR assistance, in person at the MDA. |
| Declined invitation | `roster.csv` — Chiamaka Ngozi Eze, service `5512019` | She declines at the consent screen. The record shows "declined", she is not chased, and she appears on **no** deduction instruction — nothing is deducted. |
| Joining demo | `roster.csv` — Chinedu Emeka Obi, service `5512002` | He stays invited, with no mandate and no deduction, so the five-step Join flow (DEMO.md step 2) has a plain happy path. Do not use Adaeze Okafor (`5512001`) for joining: she is already enrolled. |
| Partial deduction | `remittance.csv` — Halima Sani Ahmed, service `5512015` | Instructed ₦2,500, deducted ₦1,500 (`partial`, "net-pay floor applied"). Posts the amount actually received and flags the shortfall. |
| Rejected line | `remittance.csv` — Mariam Suleiman Bello, service `5512033` | Instructed ₦2,500, deducted ₦0 (`rejected`, "service number not on December payroll"). Posts nothing and creates an exception. |
| Benefit case | `payout.csv` — `CASE-2026-0001`, beneficiary Hafsat Sani Garba, for member Sani Ibrahim Garba (`5512012`) | The benefit is paid: `status` is `paid`. `CASE-2026-0002` is still `pending`. |

46 of the 50 members hold a mandate for December 2026 and appear on the
deduction instruction. The four who do not — the declined member, the
member with no phone, the name-mismatch member in the review queue, and
the joining-demo member, who holds no mandate yet — hold no mandate yet.
The instruction total is ₦128,500; the remittance
totals ₦125,000 received (₦1,000 short on the partial line, ₦2,500 missing
on the rejected line).

## Editing

Keep the schemas exactly as above — the loader validates the header of
every file at startup and refuses to start on a mismatch. Keep
`line_hash` as the first 12 hex characters of
`SHA-256(batch_id + "|" + service_no + "|" + amount)`. Keep every
`nin_ref` 11 digits and not ending in 0, and keep phone numbers in the
`+2348031000xxx` range so demo data never collides with a real number.
