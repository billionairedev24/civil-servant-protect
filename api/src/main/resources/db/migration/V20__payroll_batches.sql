-- Payroll batches, the mandate register's monthly output (final design §6, §8.6, §10).
--
-- The existing schedule_batches/schedule_rows pair cannot carry this design,
-- so a parallel model is used deliberately rather than by accident:
--
-- * schedule_batches is a file-transfer record (one uploaded file, outbound or
--   return) tied to a collection cycle, with a load-job state machine
--   (staged/complete/failed). A §10 Batch is one deduction batch per MDA per
--   payroll month, built from the mandate register, with control totals and a
--   maker-checker lifecycle (draft/authorised/submitted/remitted/reconciled).
-- * schedule_rows are staging rows for a bulk load (staged/matched/loaded/
--   rejected), with no mandate behind them, no expected-vs-actual amount, and
--   no per-line reconciliation outcome. A §10 BatchLine is a mandate's line in
--   a batch: expected amount, amount actually received, matched/partial/
--   rejected.
--
-- Forcing the batch onto those tables would conflate two lifecycles and two
-- grains in one row. The new tables reuse what already fits: the mandate
-- register (V15), the tiers (V16), the collection cycle, the contributions
-- ledger (V2), the reconciliation exceptions (V4), and the audit log.
--
-- Money is in minor units (kobo) as bigint, like everywhere else.
-- Language: contribution, family benefit, Benefit Fund. No insurance words.

-- The mandate's contribution, frozen at enrolment (§10 Mandate). The tier
-- gives the figure, but tiers are versioned — retired, never overwritten —
-- so a batch built next month must not re-price a mandate because the tier
-- row changed. Backfilled from the tier each mandate holds today.
ALTER TABLE mandates
  ADD COLUMN monthly_contribution_minor bigint;

UPDATE mandates m
   SET monthly_contribution_minor = t.monthly_contribution_minor
  FROM tiers t
 WHERE m.tier_id = t.tier_id;

ALTER TABLE mandates
  ALTER COLUMN monthly_contribution_minor SET NOT NULL,
  ADD CONSTRAINT mandate_contribution_positive
    CHECK (monthly_contribution_minor > 0);

-- A monthly deduction batch for one MDA (§10 Batch), plus reversal batches.
CREATE TABLE payroll_batches (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The collection cycle this batch belongs to: one sponsor, one month. The
  -- cycle is the ledger's view of the month; the batch is the file's view.
  cycle_id          uuid        NOT NULL REFERENCES collection_cycles(id),
  -- 'deduction' is the monthly batch of §6.1; 'reversal' is the correction
  -- batch of §6.2, which is itself a batch with its own control totals.
  batch_type        text        NOT NULL DEFAULT 'deduction'
                                CHECK (batch_type IN ('deduction', 'reversal')),
  -- Only a reversal names the batch it reverses.
  reversal_of       uuid        REFERENCES payroll_batches(id),
  -- First day of the payroll month being collected for.
  payroll_month     date        NOT NULL,
  mda               text        NOT NULL,
  -- Control totals (§6.2). Stored on the batch at build time and recomputed
  -- from the lines before submission; a file whose totals do not match is
  -- rejected whole, not partially applied.
  line_count        integer     NOT NULL CHECK (line_count >= 0),
  total_amount_minor bigint     NOT NULL CHECK (total_amount_minor >= 0),
  -- SHA-256 hex of the sorted service numbers, joined with '|'. A file that
  -- gained or lost a member has a different hash even when the money agrees.
  hash_total        text        NOT NULL,
  status            text        NOT NULL DEFAULT 'draft'
                                CHECK (status IN
                                  ('draft', 'authorised', 'submitted', 'remitted', 'reconciled')),
  -- Maker-checker (§6.1 step 2, §8.6): the person who built the batch can
  -- never be the one who authorises it. Enforced in the service and by the
  -- CHECK below; the authorisation itself is an audit event.
  created_by        uuid        REFERENCES users(id),
  authorised_by     uuid        REFERENCES users(id),
  submitted_at      timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payroll_month_is_first_of_month
    CHECK (date_trunc('month', payroll_month) = payroll_month),
  CONSTRAINT reversal_names_original
    CHECK ((batch_type = 'reversal') = (reversal_of IS NOT NULL)),
  CONSTRAINT checker_is_not_maker
    CHECK (authorised_by IS NULL OR created_by IS NULL OR authorised_by <> created_by),
  CONSTRAINT authorised_has_authoriser
    CHECK ((status = 'draft') = (authorised_by IS NULL))
);

-- One deduction batch per MDA per month. A rebuild is refused, not silently
-- doubled: the register is the same either way, so a second batch would
-- deduct the same members twice. Reversal batches are exempt — a month can
-- need more than one correction.
CREATE UNIQUE INDEX payroll_batches_one_deduction_per_mda_month
  ON payroll_batches (payroll_month, mda) WHERE batch_type = 'deduction';

CREATE INDEX payroll_batches_cycle_idx ON payroll_batches (cycle_id, payroll_month DESC);

-- One line of a batch (§10 BatchLine): a mandate's contribution for a month.
CREATE TABLE payroll_batch_lines (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id              uuid        NOT NULL REFERENCES payroll_batches(id) ON DELETE CASCADE,
  -- The mandate this line was built from. A line without a mandate cannot
  -- exist, and a mandate without a consent record cannot exist (V15) — that
  -- is the consent-before-mandate rule, carried into the batch.
  mandate_id            uuid        NOT NULL REFERENCES mandates(mandate_id),
  member_id             uuid        NOT NULL REFERENCES members(id),
  service_no            text        NOT NULL,
  csp_id                text,
  expected_amount_minor bigint      NOT NULL CHECK (expected_amount_minor > 0),
  -- What the remittance actually said was deducted. Null until the
  -- remittance arrives; a partial line carries the shortfall in the gap
  -- between this and the expected amount.
  actual_amount_minor   bigint      CHECK (actual_amount_minor IS NULL OR actual_amount_minor >= 0),
  -- 'pending' until the remittance is ingested; then matched, partial, or
  -- rejected (§6.1 step 6). A rejected line posts nothing and carries the
  -- reason — it is never silently dropped.
  status                text        NOT NULL DEFAULT 'pending'
                                    CHECK (status IN ('pending', 'matched', 'partial', 'rejected')),
  reason                text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT line_amounts_agree
    CHECK ((status = 'matched') = (actual_amount_minor = expected_amount_minor)
           OR status IN ('pending', 'partial', 'rejected')),
  CONSTRAINT partial_is_short
    CHECK (status <> 'partial' OR actual_amount_minor < expected_amount_minor),
  CONSTRAINT rejected_has_reason
    CHECK (status <> 'rejected' OR reason IS NOT NULL)
);

CREATE UNIQUE INDEX payroll_batch_lines_one_per_member
  ON payroll_batch_lines (batch_id, member_id);
CREATE INDEX payroll_batch_lines_batch_idx ON payroll_batch_lines (batch_id, service_no);

-- The ledger's link back to the batch (§10 Contribution: batchId). This is
-- what makes re-posting a remittance a no-op instead of a double deduction.
ALTER TABLE contributions
  ADD COLUMN batch_id uuid REFERENCES payroll_batches(id);

-- Idempotency (§6.2): one contribution per member per batch per month. A
-- re-sent remittance inserts nothing — ON CONFLICT DO NOTHING in the
-- service, backed by this index. Includes the partition key, as a unique
-- index on a partitioned table must.
CREATE UNIQUE INDEX contributions_batch_member_uidx
  ON contributions (batch_id, member_id, period) WHERE batch_id IS NOT NULL;

-- Contributions come from the payroll run, or from a reversal batch.
-- Nothing else: no per-person debit, no card, no transfer (§6, §1 — no
-- self-pay rail). The enum type keeps its dormant values — dropping an enum
-- value cannot run inside a transaction, which is how Flyway runs a
-- migration — so the rule is a CHECK constraint, and no code path writes
-- the other values any more.
ALTER TABLE contributions
  ADD CONSTRAINT contribution_source_payroll_only
    CHECK (source::text IN ('payroll', 'reversal'));

-- Exceptions a payroll file can produce. The bank-refusal kinds (no_funds,
-- mandate_revoked, card_expired) belong to a rail that no longer exists;
-- same treatment as the source above: dormant in the enum, refused here.
ALTER TABLE reconciliation_exceptions
  ADD CONSTRAINT exception_kind_payroll_only
    CHECK (kind::text IN ('unmatched', 'no_deduction', 'wrong_amount', 'left_service'));

-- The self-pay rail is gone with the sources above: a sponsor of type 'self'
-- can no longer be tied to direct debit by this constraint. The sponsor_type
-- enum itself still carries 'self' — narrowing it is a later migration,
-- with the seed data that still references it.
ALTER TABLE sponsors DROP CONSTRAINT sponsor_self_is_direct_debit;
