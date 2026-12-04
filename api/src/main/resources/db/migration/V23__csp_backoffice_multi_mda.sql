-- Allow CSP back-office staff (sponsor_preparer, sponsor_approver, sponsor_viewer, sponsor_admin)
-- to hold sponsor_id IS NULL on users so they operate across participating MDAs,
-- while MDA-scoped liaison officers can still be pinned to a single sponsor_id
-- and scheme-wide roles (csp_admin, benefit_assessor) must always keep sponsor_id IS NULL.

ALTER TABLE users DROP CONSTRAINT IF EXISTS user_scope_matches_role;

ALTER TABLE users
  ADD CONSTRAINT user_scope_matches_role CHECK (
    (role::text LIKE 'sponsor\_%') OR (sponsor_id IS NULL)
  );
