-- Drop the member account system (final design Appendix A.2, A.6).
--
-- Members never have accounts. The `users` table keeps only administrator
-- identities — the console accounts the authorization server holds (SAS holds
-- admin identities only; Wave A made console accounts env-configured). Member
-- and next-of-kin rows go entirely, along with the columns that only served
-- them: a member's phone number was their credential, and `member_id` was the
-- join between an account and a member record.
--
-- The `devices` table goes with them: device attestation was the member
-- phone's trusted-device mechanism, and there is no member sign-in left to
-- bind a device to. Member verification is a short-lived session (Appendix
-- B.1): lookup plus a one-time code, bound to one member, expiring in
-- minutes, with no refresh token.
--
-- References to a member user from the audit trail and the claim file are
-- nulled rather than deleted: the trail keeps the event, the actor just has
-- no account row any more. (The `member` / `next_of_kin` values stay in the
-- `user_role` enum: Postgres cannot drop an enum value inside a transaction,
-- and old audit rows may still name them. Nothing inserts them any more.)

UPDATE beneficiary_events
   SET actor_user_id = NULL
 WHERE actor_user_id IN (SELECT id FROM users WHERE role IN ('member', 'next_of_kin'));

UPDATE claims
   SET claimant_user_id = NULL
 WHERE claimant_user_id IN (SELECT id FROM users WHERE role IN ('member', 'next_of_kin'));

UPDATE audit_log
   SET actor_user_id = NULL
 WHERE actor_user_id IN (SELECT id FROM users WHERE role IN ('member', 'next_of_kin'));

DELETE FROM users WHERE role IN ('member', 'next_of_kin');

DROP TABLE devices;

-- V5's users_scope policy reads users.member_id, so it has to go before the
-- column does — Postgres refuses to drop a column a policy depends on.
-- The replacement drops the member clause with the column: members hold no
-- accounts any more, so no member session ever needs a users row, and an
-- administrator sees their sponsor's staff.
DROP POLICY IF EXISTS users_scope ON users;
CREATE POLICY users_scope ON users
  USING (
    csp.is_unscoped()
    OR sponsor_id = csp.current_sponsor()
  );

ALTER TABLE users
  DROP CONSTRAINT user_scope_matches_role,
  DROP CONSTRAINT user_has_a_way_in,
  DROP COLUMN member_id,
  DROP COLUMN msisdn;

-- Console accounts only now: a sponsor-side role is scoped to exactly one
-- sponsor, and every row has an authorization-server subject to join on.
ALTER TABLE users
  ADD CONSTRAINT user_scope_matches_role CHECK (
    (role::text LIKE 'sponsor\_%') = (sponsor_id IS NOT NULL)
  ),
  ADD CONSTRAINT user_has_a_way_in CHECK (oidc_subject IS NOT NULL);
