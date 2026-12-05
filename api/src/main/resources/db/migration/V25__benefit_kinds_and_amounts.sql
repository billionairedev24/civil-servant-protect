-- V25: benefit kinds and admin-configurable benefit amounts.
--
-- The design doc (§7) defines only the death benefit. Sam approved five
-- cover types on Dec 4, 2026 — death, accident, sickness, disability,
-- funeral advance — with the amounts and papers in the build brief as the
-- spec for the other four, and then required the amounts to be
-- admin-configurable rather than hardcoded.
--
-- Two things land here:
--
-- 1. `benefit_cases.kind` — which of the five kinds a case is. Death stays
--    the default, so every case the seed and the old flows wrote keeps its
--    meaning. `funeral_advance_minor` records, on a death case, how much
--    funeral advance was already paid to that member's family and deducted
--    from the family benefit when the death benefit was decided.
--
-- 2. `benefit_amounts` — the served configuration. One row per kind per
--    monthly contribution (in naira: 1500 / 2500 / 4000 / 6000); the funeral
--    advance is a flat amount, stored with contribution 0 because it is not
--    tiered. The API serves these rows — never a constant in code — so an
--    admin editing an amount changes what members and officers see on next
--    load, with no redeploy. `benefit_amount_history` is the change history
--    (§8.8: scheme-rule configuration with change history): one row per
--    changed value, append-only, with who changed it and when.
--
-- Amounts are stored in minor (kobo), as everywhere else in this schema;
-- the API converts to whole naira on the wire. The seeded values are the
-- approved draft defaults: family benefit ₦2m/₦5m/₦10m/₦20m for death and
-- disability, hospital-treatment/serious-illness lump sums
-- ₦250k/₦500k/₦750k/₦1m for accident and sickness, funeral advance flat
-- ₦250,000.

SET LOCAL csp.unscoped = 'on';

-- ── The kind, on the case ──────────────────────────────────────────────────

ALTER TABLE benefit_cases
  ADD COLUMN kind text NOT NULL DEFAULT 'death'
    CHECK (kind IN ('death', 'accident', 'sickness', 'disability', 'funeral_advance'));

ALTER TABLE benefit_cases
  ADD COLUMN funeral_advance_minor bigint NOT NULL DEFAULT 0
    CHECK (funeral_advance_minor >= 0);

-- ── The served configuration ───────────────────────────────────────────────

CREATE TABLE benefit_amounts (
  kind               text NOT NULL
                     CHECK (kind IN ('death', 'accident', 'sickness', 'disability', 'funeral_advance')),
  -- The monthly contribution in naira this row prices (1500 / 2500 / 4000 /
  -- 6000). 0 means flat: the funeral advance is one amount, not one per tier.
  contribution_naira int NOT NULL,
  amount_minor       bigint NOT NULL CHECK (amount_minor > 0),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, contribution_naira),
  CONSTRAINT flat_amount_is_funeral_advance
    CHECK ((kind = 'funeral_advance') = (contribution_naira = 0))
);

-- The approved draft defaults, in minor (₦1 = 100 minor).
INSERT INTO benefit_amounts (kind, contribution_naira, amount_minor) VALUES
  ('death',         1500, 200000000),
  ('death',         2500, 500000000),
  ('death',         4000, 1000000000),
  ('death',         6000, 2000000000),
  ('disability',    1500, 200000000),
  ('disability',    2500, 500000000),
  ('disability',    4000, 1000000000),
  ('disability',    6000, 2000000000),
  ('accident',      1500, 25000000),
  ('accident',      2500, 50000000),
  ('accident',      4000, 75000000),
  ('accident',      6000, 100000000),
  ('sickness',      1500, 25000000),
  ('sickness',      2500, 50000000),
  ('sickness',      4000, 75000000),
  ('sickness',      6000, 100000000),
  ('funeral_advance', 0, 25000000)
ON CONFLICT (kind, contribution_naira) DO NOTHING;

-- ── Change history (§8.8) ──────────────────────────────────────────────────

CREATE TABLE benefit_amount_history (
  id                   bigserial PRIMARY KEY,
  kind                 text NOT NULL
                       CHECK (kind IN ('death', 'accident', 'sickness', 'disability', 'funeral_advance')),
  contribution_naira   int NOT NULL,
  previous_amount_minor bigint,
  new_amount_minor     bigint NOT NULL CHECK (new_amount_minor > 0),
  changed_by           uuid REFERENCES users(id),
  changed_at           timestamptz NOT NULL DEFAULT now(),
  note                 text
);

CREATE INDEX benefit_amount_history_kind_idx
  ON benefit_amount_history (kind, contribution_naira, changed_at DESC);

-- History is written, never edited: a changed amount with a rewritten past
-- is the audit trail lying, and the whole point of keeping one is that it
-- does not lie.
CREATE TRIGGER benefit_amount_history_append_only
  BEFORE UPDATE OR DELETE ON benefit_amount_history
  FOR EACH ROW EXECUTE FUNCTION csp.reject_mutation();
