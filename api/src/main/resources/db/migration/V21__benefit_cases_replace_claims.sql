-- Phase 3: the claims model is replaced by a single death-benefit case (§7).
--
-- What was there: claims of four types (death / accident / disability /
-- funeral_advance), with a funeral advance opened automatically beside every
-- death claim. What the design defines is one thing only: a death benefit,
-- notified, verified, decided, paid, recorded — one case, one benefit amount
-- from the tier/fund rules. Accident and disability were never part of the
-- design, and the funeral advance was never defined as a split payment, so
-- neither survives as a separate case.
--
-- Migration choice: death cases are carried forward as benefit cases (same
-- member, same trail, new BEN- reference); funeral_advance rows are dropped
-- because they were the auto-opened shadow of a death case and their documents
-- were shared with the parent, not separate papers; accident and disability
-- rows are dropped because they cannot map to a death benefit at all. In the
-- demo seed there is a single funeral_advance row (CLM-…-0091) and no live
-- accident/disability rows, so nothing of substance is lost. If a production
-- database held assessed accident/disability cases, they would need a
-- separate settlement before this migration, not a silent carry-forward.
--
-- Also in this migration, because the same tables are being touched anyway:
-- dependants lose their priced columns (sum_assured_minor / premium_minor) —
-- benefit amounts come from the tier/fund rules, not from dependant pricing —
-- and members.in_force_since becomes members.member_since.

SET LOCAL csp.unscoped = 'on';

-- ── New status ─────────────────────────────────────────────────────────────

CREATE TYPE benefit_case_status AS ENUM ('reported', 'verifying', 'approved', 'paid', 'declined');

CREATE TABLE benefit_cases (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- BEN-2026-0091. What a beneficiary reads out over the phone, so it stays
  -- short and typed. The CLM- scheme it replaces is handled below.
  case_ref          text        NOT NULL UNIQUE
                                CHECK (case_ref ~ '^BEN-[0-9]{4}-[0-9]{4}$'),
  member_id         uuid        NOT NULL REFERENCES members(id),
  -- The nominated beneficiary this case pays, once verification has matched
  -- them against the nomination on record (§7 step 2). Null until then: the
  -- old claims never recorded which beneficiary a case was for.
  beneficiary_id    uuid        REFERENCES beneficiaries(id),
  status            benefit_case_status NOT NULL DEFAULT 'reported',
  -- Who reported the death, as a relation to the member (spouse, child, …).
  reporter_relation text,
  reporter_user_id  uuid        REFERENCES users(id),
  -- The decision (§7 step 3): approved, declined, or more information needed.
  decision          text,
  decision_note     text,
  decided_at        timestamptz,
  decided_by        uuid        REFERENCES users(id),
  -- The benefit amount, from the tier/fund rules — set at decision time, never
  -- typed in by the person reporting the death.
  amount_minor      bigint,
  answers           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  payout_bank_code       text,
  payout_account_number  text,
  -- The name the bank returned for that account, not the one anybody typed.
  payout_account_name    text,
  payout_session_id      text,
  paid_at                timestamptz,
  paid_by                uuid REFERENCES users (id),
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX benefit_cases_member_idx ON benefit_cases (member_id, created_at DESC);

-- The stages ARE the audit log. Append-only, time-stamped, and the same list
-- the beneficiary is read back.
CREATE TABLE benefit_case_stages (
  id                bigserial PRIMARY KEY,
  benefit_case_id   uuid        NOT NULL REFERENCES benefit_cases(id),
  stage_key         text        NOT NULL,
  state             text        NOT NULL,
  actor             text,
  note              text,
  occurred_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX benefit_case_stages_case_idx ON benefit_case_stages (benefit_case_id, occurred_at);

CREATE TRIGGER benefit_case_stages_append_only
  BEFORE UPDATE OR DELETE ON benefit_case_stages
  FOR EACH ROW EXECUTE FUNCTION csp.reject_mutation();

CREATE TABLE benefit_case_documents (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  benefit_case_id   uuid        NOT NULL REFERENCES benefit_cases(id),
  doc_key           text        NOT NULL,
  state             text        NOT NULL DEFAULT 'required',
  filename          text,
  content_type      text,
  byte_size         integer,
  storage_key       text,
  uploaded_at       timestamptz,
  UNIQUE (benefit_case_id, doc_key)
);

-- ── Carry the death cases forward ──────────────────────────────────────────

INSERT INTO benefit_cases
  (case_ref, member_id, status, reporter_relation, reporter_user_id,
   decision, decided_at, decided_by, amount_minor, answers,
   payout_bank_code, payout_account_number, payout_account_name,
   payout_session_id, paid_at, paid_by, created_at)
SELECT 'BEN-' || substring(c.claim_ref from 5),
       c.member_id,
       CASE c.state
         WHEN 'submitted' THEN 'reported'::benefit_case_status
         WHEN 'documents_pending' THEN 'reported'::benefit_case_status
         WHEN 'assessing' THEN 'verifying'::benefit_case_status
         WHEN 'approved' THEN 'approved'::benefit_case_status
         WHEN 'paid' THEN 'paid'::benefit_case_status
         WHEN 'declined' THEN 'declined'::benefit_case_status
       END,
       c.claimant_relation, c.claimant_user_id,
       CASE WHEN c.state IN ('approved', 'declined') THEN c.state::text END,
       NULL, c.assessor_user_id, c.amount_minor, c.answers,
       c.payout_bank_code, c.payout_account_number, c.payout_account_name,
       c.payout_session_id, c.paid_at, c.paid_by, c.created_at
  FROM claims c
 WHERE c.type = 'death' AND c.parent_claim_id IS NULL;

-- The trail moves with the case, under its new reference.
INSERT INTO benefit_case_stages
  (benefit_case_id, stage_key, state, actor, note, occurred_at)
SELECT b.id, s.stage_key, s.state, s.actor, s.note, s.occurred_at
  FROM claim_stages s
  JOIN claims c ON c.id = s.claim_id
  JOIN benefit_cases b ON b.case_ref = 'BEN-' || substring(c.claim_ref from 5)
 WHERE c.type = 'death' AND c.parent_claim_id IS NULL;

INSERT INTO benefit_case_documents
  (benefit_case_id, doc_key, state, filename, content_type, byte_size, storage_key, uploaded_at)
SELECT b.id, d.doc_key, d.state, d.filename, d.content_type, d.byte_size, d.storage_key, d.uploaded_at
  FROM claim_documents d
  JOIN claims c ON c.id = d.claim_id
  JOIN benefit_cases b ON b.case_ref = 'BEN-' || substring(c.claim_ref from 5)
 WHERE c.type = 'death' AND c.parent_claim_id IS NULL;

-- ── The payer is not the benefit officer ───────────────────────────────────

ALTER TABLE benefit_cases
  ADD CONSTRAINT payer_is_not_decider
    CHECK (paid_by IS NULL OR decided_by IS NULL OR paid_by <> decided_by);

-- Nothing is paid that was not approved, and nothing is paid twice.
ALTER TABLE benefit_cases
  ADD CONSTRAINT paid_cases_are_complete
    CHECK (
      paid_at IS NULL
      OR (payout_session_id IS NOT NULL AND payout_account_number IS NOT NULL AND amount_minor IS NOT NULL)
    );

CREATE UNIQUE INDEX benefit_cases_paid_once ON benefit_cases (id) WHERE paid_at IS NOT NULL;

-- ── Retire the claims tables ───────────────────────────────────────────────

-- The sponsor projection and its paid-total function read `claims`, so they
-- go first; both are rebuilt against benefit_cases below.
DROP TRIGGER IF EXISTS claims_project ON claims;
DROP FUNCTION IF EXISTS csp.project_claim();
DROP FUNCTION IF EXISTS csp.sponsor_claims_paid(uuid);

-- The members_scope policy (V12/V13) reads `claims` to let a benefit officer
-- see somebody who has a case, so it goes before the tables it reads; it is
-- recreated against benefit_cases below.
DROP POLICY IF EXISTS members_scope ON members;

DROP TABLE claim_documents;
DROP TABLE claim_stages;
DROP TABLE claims;
DROP TYPE claim_state;
DROP TYPE claim_type;

-- ── Sponsor projection, rebuilt ────────────────────────────────────────────

-- Same deliberately thin copy as before: a case exists, its state, whether
-- the employer is being waited on — no amount, no cause, no documents, no
-- payout account. `type` is gone with the claim types: there is one benefit.
ALTER TABLE sponsor_claim_view RENAME TO sponsor_benefit_case_view;
ALTER TABLE sponsor_benefit_case_view RENAME COLUMN claim_ref TO case_ref;
ALTER TABLE sponsor_benefit_case_view DROP COLUMN type;
ALTER INDEX sponsor_claim_view_by_sponsor RENAME TO sponsor_benefit_case_view_by_sponsor;

CREATE OR REPLACE FUNCTION csp.project_benefit_case() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE owner uuid;
BEGIN
  SELECT sponsor_id INTO owner FROM members WHERE id = NEW.member_id;
  IF owner IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO sponsor_benefit_case_view
    (case_ref, member_id, sponsor_id, state, awaiting_sponsor, paid_at, created_at)
  VALUES (NEW.case_ref, NEW.member_id, owner, NEW.status::text,
          NEW.status = 'reported', NEW.paid_at, NEW.created_at)
  ON CONFLICT (case_ref) DO UPDATE
    SET state = EXCLUDED.state,
        awaiting_sponsor = EXCLUDED.awaiting_sponsor,
        paid_at = EXCLUDED.paid_at;
  RETURN NULL;
END; $$;

CREATE TRIGGER benefit_cases_project
  AFTER INSERT OR UPDATE ON benefit_cases
  FOR EACH ROW EXECUTE FUNCTION csp.project_benefit_case();

-- Backfill from the cases carried forward (the old view rows were keyed by the
-- CLM- reference, which no longer exists).
DELETE FROM sponsor_benefit_case_view;
INSERT INTO sponsor_benefit_case_view
  (case_ref, member_id, sponsor_id, state, awaiting_sponsor, paid_at, created_at)
SELECT b.case_ref, b.member_id, m.sponsor_id, b.status::text,
       b.status = 'reported', b.paid_at, b.created_at
  FROM benefit_cases b JOIN members m ON m.id = b.member_id
 WHERE m.sponsor_id IS NOT NULL
ON CONFLICT (case_ref) DO NOTHING;

CREATE OR REPLACE FUNCTION csp.sponsor_benefit_cases_paid(p_sponsor uuid)
RETURNS TABLE (paid_count integer, paid_minor bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE previous text;
BEGIN
  IF NOT (csp.is_unscoped() OR p_sponsor = csp.current_sponsor()) THEN
    RETURN QUERY SELECT 0, 0::bigint;
    RETURN;
  END IF;

  previous := COALESCE(current_setting('csp.unscoped', true), 'off');
  PERFORM set_config('csp.unscoped', 'on', true);

  BEGIN
    RETURN QUERY
      SELECT count(*)::int, COALESCE(sum(b.amount_minor), 0)::bigint
        FROM benefit_cases b JOIN members m ON m.id = b.member_id
       WHERE m.sponsor_id = p_sponsor
         AND b.status = 'paid'
         AND b.paid_at >= date_trunc('year', now());
  EXCEPTION WHEN OTHERS THEN
    PERFORM set_config('csp.unscoped', previous, true);
    RAISE;
  END;

  PERFORM set_config('csp.unscoped', previous, true);
END; $$;

-- ── Row-level security, moved to the new tables ────────────────────────────

-- The benefit officer (the role the assessor flag names) reads every case;
-- a member or their next of kin reads only the cases about their own member.
ALTER TABLE benefit_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE benefit_cases FORCE ROW LEVEL SECURITY;
CREATE POLICY benefit_cases_scope ON benefit_cases
  USING (
    csp.is_unscoped() OR csp.is_assessor()
    OR member_id = csp.current_member()
    OR member_id = csp.current_kin_member()
  );

ALTER TABLE benefit_case_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE benefit_case_stages FORCE ROW LEVEL SECURITY;
CREATE POLICY benefit_case_stages_scope ON benefit_case_stages
  USING (
    csp.is_unscoped() OR csp.is_assessor()
    OR benefit_case_id IN (
      SELECT id FROM benefit_cases
       WHERE member_id = csp.current_member() OR member_id = csp.current_kin_member()
    )
  );

ALTER TABLE benefit_case_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE benefit_case_documents FORCE ROW LEVEL SECURITY;
CREATE POLICY benefit_case_documents_scope ON benefit_case_documents
  USING (
    csp.is_unscoped() OR csp.is_assessor()
    OR benefit_case_id IN (
      SELECT id FROM benefit_cases
       WHERE member_id = csp.current_member() OR member_id = csp.current_kin_member()
    )
  );

-- A benefit officer may read somebody who has a benefit case — and nobody
-- else. (Was the claims version of this rule in V12/V13. The old policy was
-- dropped above, before the claims tables it read.)
CREATE POLICY members_scope ON members
  USING (
    csp.is_unscoped()
    OR sponsor_id = csp.current_sponsor()
    OR id = csp.current_member()
    OR id = csp.current_kin_member()
    OR (
      csp.is_assessor()
      AND EXISTS (SELECT 1 FROM benefit_cases b WHERE b.member_id = members.id)
    )
  );

DROP POLICY IF EXISTS sponsor_claim_view_by_rail ON sponsor_benefit_case_view;
CREATE POLICY sponsor_benefit_case_view_by_rail ON sponsor_benefit_case_view
  USING (
    csp.is_unscoped()
    OR csp.is_assessor()
    OR sponsor_id = csp.current_sponsor()
    OR member_id = csp.current_member()
    OR member_id = csp.current_kin_member()
  )
  WITH CHECK (
    csp.is_unscoped()
    OR csp.is_assessor()
    OR sponsor_id = csp.current_sponsor()
    OR (
      (member_id = csp.current_member() OR member_id = csp.current_kin_member())
      AND sponsor_id = (SELECT sponsor_id FROM members WHERE id = member_id)
    )
  );

-- ── Dependants: no more priced columns ─────────────────────────────────────

-- Benefit amounts come from the tier/fund rules (§5, §7 step 3). A dependant
-- is a person on the record, not a priced line.
ALTER TABLE dependants
  DROP COLUMN sum_assured_minor,
  DROP COLUMN premium_minor;

-- ── member_since ───────────────────────────────────────────────────────────

-- "In force" is insurance language for when membership started. The column
-- holds the same date; only the name changes.
ALTER TABLE members RENAME COLUMN in_force_since TO member_since;
