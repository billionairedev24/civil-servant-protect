-- V26: align the benefit schedule with the proposal (§7–§10).
--
-- Sam approved the alignment on Dec 4, 2026 ("Align it to the proposal").
-- The proposal is the spec for the demo; its §39 says the figures are
-- conceptual until validated by an actuary, which is a commercial caveat,
-- not a reason to keep the build on different numbers.
--
-- What changes:
--
-- 1. Corrected amounts. Life/disability per tier ₦3m/₦5m/₦10m/₦15m (was
--    ₦2m/₦5m/₦10m/₦20m); accident medical per tier
--    ₦150k/₦250k/₦500k/₦1m (was ₦250k/₦500k/₦750k/₦1m). The UPDATEs only
--    touch rows still holding the old draft defaults, so an amount the
--    scheme admin has deliberately changed is preserved, not clobbered.
--    Sickness amounts are unchanged.
--
-- 2. Three new kinds: accidental_death (per tier, ₦3m/₦5m/₦10m/₦15m),
--    education_support (flat ₦250,000) and temporary_disability (weekly
--    ₦50,000, max 12 weeks). The temporary-disability pair lives on one
--    flat row: the weekly rate in amount_minor, the week cap in meta.
--
-- 3. The funeral advance stops being deducted. Proposal §9.6: it is a
--    fixed rapid-assistance payment while the main death claim is
--    assessed, ADDITIONAL to the life benefit, never deducted from it.
--    benefit_cases.funeral_advance_minor stays — it records what was
--    already paid, for the assessor to see — but no decision path
--    subtracts it any more. The seeded pair (BEN-…-0090 paid ₦250,000
--    advance, BEN-…-0091 death case) now pays ₦5,000,000 in full.
--
-- 4. Case inputs for the new rules: disability_subtype (the §9.3 scale),
--    medical_bills_minor (accident reimbursement is min(bills, tier
--    limit), §9.5) and weeks (temporary disability, 1–12).
--
-- Waiting periods are NOT built (proposal §11): the decision path still
-- checks membership active + contributions current only.

SET LOCAL csp.unscoped = 'on';

-- ── New kinds ──────────────────────────────────────────────────────────────

ALTER TABLE benefit_cases
  DROP CONSTRAINT benefit_cases_kind_check;
ALTER TABLE benefit_cases
  ADD CONSTRAINT benefit_cases_kind_check
  CHECK (kind IN ('death', 'accidental_death', 'accident', 'sickness',
                  'disability', 'temporary_disability', 'funeral_advance',
                  'education_support'));

ALTER TABLE benefit_amounts
  DROP CONSTRAINT benefit_amounts_kind_check;
ALTER TABLE benefit_amounts
  ADD CONSTRAINT benefit_amounts_kind_check
  CHECK (kind IN ('death', 'accidental_death', 'accident', 'sickness',
                  'disability', 'temporary_disability', 'funeral_advance',
                  'education_support'));

ALTER TABLE benefit_amount_history
  DROP CONSTRAINT benefit_amount_history_kind_check;
ALTER TABLE benefit_amount_history
  ADD CONSTRAINT benefit_amount_history_kind_check
  CHECK (kind IN ('death', 'accidental_death', 'accident', 'sickness',
                  'disability', 'temporary_disability', 'funeral_advance',
                  'education_support'));

-- A flat amount is one figure, not one per tier. Funeral advance and
-- education support are flat figures; temporary disability is a flat
-- structured entry (weekly rate + week cap) on the contribution-0 row.
ALTER TABLE benefit_amounts
  DROP CONSTRAINT flat_amount_is_funeral_advance;
ALTER TABLE benefit_amounts
  ADD CONSTRAINT flat_amount_is_flat_kind
  CHECK ((contribution_naira = 0)
         = (kind IN ('funeral_advance', 'education_support', 'temporary_disability')));

-- Structured config on a flat row: the temporary-disability week cap.
ALTER TABLE benefit_amounts ADD COLUMN meta jsonb;

COMMENT ON COLUMN benefit_cases.funeral_advance_minor IS
  'Funeral advance already paid to this member''s family. Recorded for the assessor to see; '
  'additional to the family benefit, never deducted from it (proposal §9.6).';

-- ── Case inputs for the new rules ──────────────────────────────────────────

ALTER TABLE benefit_cases
  ADD COLUMN disability_subtype text
    CHECK (disability_subtype IN ('permanent_total', 'two_limbs', 'one_limb',
                                  'sight_both_eyes', 'sight_one_eye', 'other'));

ALTER TABLE benefit_cases
  ADD COLUMN medical_bills_minor bigint CHECK (medical_bills_minor >= 0);

ALTER TABLE benefit_cases
  ADD COLUMN weeks int CHECK (weeks BETWEEN 1 AND 12);

-- ── Corrected amounts (only rows still on the old draft defaults) ──────────

UPDATE benefit_amounts SET amount_minor = 300000000
 WHERE kind = 'death' AND contribution_naira = 1500 AND amount_minor = 200000000;
UPDATE benefit_amounts SET amount_minor = 1500000000
 WHERE kind = 'death' AND contribution_naira = 6000 AND amount_minor = 2000000000;
UPDATE benefit_amounts SET amount_minor = 300000000
 WHERE kind = 'disability' AND contribution_naira = 1500 AND amount_minor = 200000000;
UPDATE benefit_amounts SET amount_minor = 1500000000
 WHERE kind = 'disability' AND contribution_naira = 6000 AND amount_minor = 2000000000;
UPDATE benefit_amounts SET amount_minor = 15000000
 WHERE kind = 'accident' AND contribution_naira = 1500 AND amount_minor = 25000000;
UPDATE benefit_amounts SET amount_minor = 25000000
 WHERE kind = 'accident' AND contribution_naira = 2500 AND amount_minor = 50000000;
UPDATE benefit_amounts SET amount_minor = 50000000
 WHERE kind = 'accident' AND contribution_naira = 4000 AND amount_minor = 75000000;

-- ── New kinds, seeded ──────────────────────────────────────────────────────

INSERT INTO benefit_amounts (kind, contribution_naira, amount_minor) VALUES
  ('accidental_death', 1500, 300000000),
  ('accidental_death', 2500, 500000000),
  ('accidental_death', 4000, 1000000000),
  ('accidental_death', 6000, 1500000000),
  ('education_support', 0, 25000000)
ON CONFLICT (kind, contribution_naira) DO NOTHING;

INSERT INTO benefit_amounts (kind, contribution_naira, amount_minor, meta) VALUES
  ('temporary_disability', 0, 5000000, '{"max_weeks": 12}'::jsonb)
ON CONFLICT (kind, contribution_naira) DO NOTHING;
