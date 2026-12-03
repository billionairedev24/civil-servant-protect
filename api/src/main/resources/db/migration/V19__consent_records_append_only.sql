-- Consent records are append-only (final design §2, §8.4).
--
-- Consent is the artefact. A consent record is a fact about a moment — what
-- this member agreed to, by which method, and when — and a fact like that is
-- never edited. Withdrawing consent is a new event (the member's status
-- changes, the mandate ends), not a rewrite of the record. The trigger is the
-- same guard the ledger and the audit log already use.
CREATE TRIGGER consent_records_append_only
  BEFORE UPDATE OR DELETE ON consent_records
  FOR EACH ROW EXECUTE FUNCTION csp.reject_mutation();
