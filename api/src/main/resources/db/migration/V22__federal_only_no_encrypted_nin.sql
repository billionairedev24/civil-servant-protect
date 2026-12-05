-- Phase 4: federal only; the encrypted NIN goes away (V22).
--
-- What this migration does, in order:
--
--   1. Drops `nin_ciphertext` from members and beneficiaries. NIN matching
--      stays HMAC-based (`nin_hmac`). There is no documented re-transmission
--      path that requires the value back: the design (§9, Appendix A) keeps
--      verification receipts, not the number, and no code path ever reads the
--      ciphertext back — `Nin.decrypt` has no caller. The encrypt/decrypt
--      methods and the `NIN_ENCRYPTION` key purpose go away with the columns.
--
--   2. Removes every non-federal sponsor and everything scoped to one.
--      Existing databases carry state, employer and self-pay sponsors from the
--      old four-rail seed, with members, cycles, batches, ledger rows and
--      console users hanging off them, so this is a delete in foreign-key
--      order, not a single statement. The append-only triggers on the ledger,
--      consent records, benefit-case stages, beneficiary events and audit log
--      would reject those deletes, so they are disabled for the cleanup and
--      re-enabled immediately after: the append-only promise binds the
--      application, and this migration is its one sanctioned exception. A
--      fresh database (V1–V22 from scratch) has no non-federal rows, so every
--      delete below is a no-op there.
--
--   3. Enforces federal-only and payroll-only with CHECK constraints.
--      `ALTER TYPE ... DROP VALUE` cannot run inside a transaction, which is
--      how Flyway runs a migration, so the dormant enum values stay in the
--      types — the same treatment V20 gave `contribution_source`, whose
--      payroll/reversal rule is also a CHECK. Nothing may insert a
--      non-federal sponsor or a non-payroll method after this migration.
--      State and local return later as adapters, not as live rails (§1).

SET LOCAL csp.unscoped = 'on';

-- ── 1. The encrypted NIN ───────────────────────────────────────────────────

ALTER TABLE members DROP COLUMN IF EXISTS nin_ciphertext;
ALTER TABLE beneficiaries DROP COLUMN IF EXISTS nin_ciphertext;

-- ── 2. Non-federal sponsors and everything scoped to them ─────────────────

-- The append-only guards, off for the cleanup only.
ALTER TABLE contributions DISABLE TRIGGER contributions_append_only;
ALTER TABLE consent_records DISABLE TRIGGER consent_records_append_only;
ALTER TABLE benefit_case_stages DISABLE TRIGGER benefit_case_stages_append_only;
ALTER TABLE beneficiary_events DISABLE TRIGGER beneficiary_events_append_only;
ALTER TABLE audit_log DISABLE TRIGGER audit_log_append_only;

-- Benefit cases first: their documents and stages hang off them.
DELETE FROM benefit_case_documents
 WHERE benefit_case_id IN (
   SELECT bc.id FROM benefit_cases bc
   JOIN members m ON m.id = bc.member_id
   JOIN sponsors s ON s.id = m.sponsor_id
   WHERE s.type <> 'federal');
DELETE FROM benefit_case_stages
 WHERE benefit_case_id IN (
   SELECT bc.id FROM benefit_cases bc
   JOIN members m ON m.id = bc.member_id
   JOIN sponsors s ON s.id = m.sponsor_id
   WHERE s.type <> 'federal');
DELETE FROM benefit_cases bc USING members m, sponsors s
 WHERE bc.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';

-- The projection table the AFTER INSERT OR UPDATE trigger maintains is not
-- touched by a delete, so its rows for those sponsors are removed directly.
DELETE FROM sponsor_benefit_case_view
 WHERE sponsor_id IN (SELECT id FROM sponsors WHERE type <> 'federal');

-- Payroll batches hang off the cycles; their lines hang off batches and members.
DELETE FROM payroll_batch_lines
 WHERE batch_id IN (
   SELECT pb.id FROM payroll_batches pb
   JOIN collection_cycles cc ON cc.id = pb.cycle_id
   JOIN sponsors s ON s.id = cc.sponsor_id
   WHERE s.type <> 'federal')
    OR member_id IN (
   SELECT m.id FROM members m
   JOIN sponsors s ON s.id = m.sponsor_id
   WHERE s.type <> 'federal');
DELETE FROM payroll_batches pb USING collection_cycles cc, sponsors s
 WHERE pb.cycle_id = cc.id AND cc.sponsor_id = s.id AND s.type <> 'federal';

-- Schedule batches and exceptions hang off the cycles.
DELETE FROM schedule_batches sb USING collection_cycles cc, sponsors s
 WHERE sb.cycle_id = cc.id AND cc.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM reconciliation_exceptions re USING collection_cycles cc, sponsors s
 WHERE re.cycle_id = cc.id AND cc.sponsor_id = s.id AND s.type <> 'federal';

-- Everything hung off a member.
DELETE FROM beneficiary_events be USING members m, sponsors s
 WHERE be.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM beneficiaries b USING members m, sponsors s
 WHERE b.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM dependants d USING members m, sponsors s
 WHERE d.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM consent_records cr USING members m, sponsors s
 WHERE cr.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM mandates md USING members m, sponsors s
 WHERE md.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM source_profiles sp USING members m, sponsors s
 WHERE sp.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM contributions c USING members m, sponsors s
 WHERE c.member_id = m.id AND m.sponsor_id = s.id AND s.type <> 'federal';

-- Cycles, then the audit rows that name the sponsor or its officers.
DELETE FROM collection_cycles cc USING sponsors s
 WHERE cc.sponsor_id = s.id AND s.type <> 'federal';
DELETE FROM audit_log a
 WHERE a.sponsor_id IN (SELECT id FROM sponsors WHERE type <> 'federal')
    OR a.actor_user_id IN (
   SELECT u.id FROM users u
   JOIN sponsors s ON s.id = u.sponsor_id
   WHERE s.type <> 'federal');

-- Console users of those sponsors. (V18 dropped users.member_id along with the
-- member account system, so there are no member-linked users left to clean up;
-- the sponsor clause is the whole cleanup.)
DELETE FROM users u
 WHERE u.sponsor_id IN (SELECT id FROM sponsors WHERE type <> 'federal');
DELETE FROM members m USING sponsors s
 WHERE m.sponsor_id = s.id AND s.type <> 'federal';

-- `sponsor_projections` cascades off sponsors; nothing else references them.
DELETE FROM sponsors WHERE type <> 'federal';

-- The append-only guards, back on before anything else runs.
ALTER TABLE contributions ENABLE TRIGGER contributions_append_only;
ALTER TABLE consent_records ENABLE TRIGGER consent_records_append_only;
ALTER TABLE benefit_case_stages ENABLE TRIGGER benefit_case_stages_append_only;
ALTER TABLE beneficiary_events ENABLE TRIGGER beneficiary_events_append_only;
ALTER TABLE audit_log ENABLE TRIGGER audit_log_append_only;

-- ── 3. Federal-only, payroll-only ──────────────────────────────────────────

ALTER TABLE sponsors
  ADD CONSTRAINT sponsor_type_federal_only CHECK (type::text = 'federal');
ALTER TABLE sponsors
  ADD CONSTRAINT sponsor_method_payroll_only CHECK (method::text = 'payroll');
