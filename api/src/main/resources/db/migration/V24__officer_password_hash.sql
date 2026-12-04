-- Officer passwords, changed through the console, override the configured one.
--
-- Console accounts are configured by the operator (AuthServerProperties) and
-- their passwords live only in memory — which is also why one cannot be
-- changed at runtime. A password set through "forgot password", "change
-- password" or an admin reset is stored here, hashed with the same delegating
-- encoder the authorization server already uses
-- (AuthServerConfig.authServerPasswordEncoder), and the authorization server
-- prefers it over the configured password while it is set. NULL means "no
-- override": the configured password still works, so an officer who never
-- changes theirs is unaffected, and clearing the column restores the
-- configured password.
--
-- Only the hash is stored, never the password and never a reset code: a code
-- lives in the OTP-style challenge store (PasswordResetStore) for five
-- minutes and is gone once used. Members have no passwords and no row here
-- is ever a member password — member rows carry no oidc_subject, and the
-- reset service refuses them.

ALTER TABLE users ADD COLUMN password_hash text;
ALTER TABLE users ADD COLUMN password_changed_at timestamptz;
