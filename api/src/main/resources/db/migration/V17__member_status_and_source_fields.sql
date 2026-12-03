-- Member status and the source fields (final design §8.2, §10).
--
-- Invitation, not enrolment: the invitation service tracks invited /
-- enrolled / declined / exited, and a worker who declines is recorded as
-- "declined" — not chased, free to join at a later window. The CSP-ID is
-- issued at enrolment (§8.4), so it is nullable until then; likewise the
-- tier (chosen at enrolment, §5) and the in-force date. A member with no
-- phone on record is a real case (§4.3: HR-assisted joining in person), so
-- the phone is nullable too.
--
-- `mda` is the MDA name as the source record gives it; `bank_account_ref` is
-- the reference for the account a benefit would be paid to, not the number
-- itself.

CREATE TYPE member_status AS ENUM ('invited', 'enrolled', 'declined', 'exited');

ALTER TABLE members
  ADD COLUMN status member_status NOT NULL DEFAULT 'enrolled',
  ADD COLUMN enrolled_at timestamptz,
  ADD COLUMN exited_at timestamptz,
  ADD COLUMN mda text,
  ADD COLUMN bank_account_ref text,
  ALTER COLUMN csp_id DROP NOT NULL,
  ALTER COLUMN msisdn DROP NOT NULL,
  ALTER COLUMN in_force_since DROP NOT NULL,
  ALTER COLUMN tier DROP NOT NULL;

-- Every row that exists today is an enrolled member: the date they came into
-- force is the date they enrolled, and their MDA is their sponsor's name.
UPDATE members m
   SET enrolled_at = m.in_force_since::timestamptz,
       mda = s.name
  FROM sponsors s
 WHERE m.sponsor_id = s.id;

-- The tier a member holds is one of the scheme's tiers (V16).
ALTER TABLE members
  ADD CONSTRAINT members_tier_fk FOREIGN KEY (tier) REFERENCES tiers(tier_id);

-- Enrolled means an enrolment date exists; exited means an exit date exists.
-- Both are set in the same statement as the status change, so the constraint
-- never sees a half-moved row.
ALTER TABLE members
  ADD CONSTRAINT member_enrolled_has_date CHECK ((status = 'enrolled') = (enrolled_at IS NOT NULL)),
  ADD CONSTRAINT member_exited_has_date CHECK ((status = 'exited') = (exited_at IS NOT NULL));
