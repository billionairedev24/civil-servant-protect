-- Consent and mandates (final design §8.4, §10).
--
-- Consent is the artefact. "No account" must not mean "no consent": the opt-in
-- — verified identity plus explicit agreement to the contribution and the
-- deduction mandate — is the consent record under the Nigeria Data Protection
-- Act 2023. A mandate is created at enrolment, changed at tier windows, and
-- stopped on exit — and no mandate exists without a consent record. That last
-- part is enforced here as well as in the service: `authorisation_ref` is
-- NOT NULL and unique, so a mandate always names the consent that authorised
-- it and one consent authorises exactly one mandate.
--
-- Language: contribution, family benefit, Benefit Fund. No insurance words.

CREATE TYPE consent_method AS ENUM ('nin_auth', 'one_time_code', 'assisted');

CREATE TABLE consent_records (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id         uuid        NOT NULL REFERENCES members(id),
  -- The three scopes of §10, as an array: identity verification, payroll
  -- deduction mandate, benefit administration. A record that authorises a
  -- mandate must carry the payroll deduction scope — the service checks it,
  -- and the constraint below keeps the stored value honest.
  scope             text[]      NOT NULL,
  method            consent_method NOT NULL,
  given_at          timestamptz NOT NULL DEFAULT now(),
  -- The verification receipt: the NIMC reference, the one-time-code challenge
  -- id, or the HR officer's assisted-joining reference. Never a NIN.
  artefact_ref      text,
  -- Who recorded it, when a person did. Null on the self-service path: the
  -- member consented themselves and there is no admin identity to name.
  given_by          uuid        REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consent_scope_known CHECK (
    scope <> '{}'::text[]
    AND scope <@ ARRAY['identity_verification', 'payroll_deduction', 'benefit_administration']
  )
);

CREATE INDEX consent_records_member_idx ON consent_records (member_id, given_at DESC);

ALTER TABLE consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_records FORCE ROW LEVEL SECURITY;
CREATE POLICY consent_records_by_rail ON consent_records
  USING (
    csp.is_unscoped()
    OR member_id IN (SELECT id FROM members WHERE sponsor_id = csp.current_sponsor())
  );

CREATE TYPE mandate_status AS ENUM ('active', 'suspended', 'ended');

CREATE TABLE mandates (
  mandate_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id         uuid        NOT NULL REFERENCES members(id),
  -- The tier code. The foreign key to tiers lands in V16, which creates that
  -- table; until then this is plain text, kept non-empty by the check.
  tier_id           text        NOT NULL CHECK (tier_id <> ''),
  mda               text        NOT NULL,
  effective_from    date        NOT NULL,
  effective_to      date,
  status            mandate_status NOT NULL DEFAULT 'active',
  authorised_at     timestamptz NOT NULL DEFAULT now(),
  -- The consent record that authorised this mandate. Unique: one consent
  -- authorises one mandate, so a mandate can never be re-pointed at a consent
  -- given for something else.
  authorisation_ref uuid        NOT NULL UNIQUE REFERENCES consent_records(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mandate_dates_ordered CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX mandates_member_idx ON mandates (member_id, effective_from DESC);
-- One tier at a time (§5): a member holds at most one active mandate, so the
-- monthly batch is built from a register that cannot double-deduct them.
CREATE UNIQUE INDEX mandates_one_active_per_member ON mandates (member_id)
  WHERE status = 'active';

ALTER TABLE mandates ENABLE ROW LEVEL SECURITY;
ALTER TABLE mandates FORCE ROW LEVEL SECURITY;
CREATE POLICY mandates_by_rail ON mandates
  USING (
    csp.is_unscoped()
    OR member_id IN (SELECT id FROM members WHERE sponsor_id = csp.current_sponsor())
  );
