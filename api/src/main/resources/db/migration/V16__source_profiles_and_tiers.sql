-- Source profiles and tiers (final design §10).
--
-- A SourceProfile is a read-only snapshot exactly as a source returned it:
-- the fields the source gave us (name, grade, MDA, gross pay, phone on
-- record), when it was retrieved, and which member it resolved to — null
-- during a pre-enrolment lookup, set once the member is identified. The
-- snapshot fields are never edited in the product. The `review_*` columns are
-- not source data: they are the product's own state about the lookup, for the
-- manual-review queue (§4.3). A lookup that does not resolve cleanly — no
-- match, a name that only fuzzily matches, a date of birth that disagrees —
-- waits here for an HR officer instead of hard-failing the worker.
--
-- Tiers are the scheme's own definitions (§5): one monthly contribution and
-- one family benefit, side by side, in naira. The figures seeded here are the
-- illustrative ones from the old schedule, labelled as such until the fund
-- sets them (§13 Q2). A tier is never overwritten: it is retired and a new row
-- takes its place.

CREATE TABLE source_profiles (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source            text        NOT NULL CHECK (source IN ('IPPIS', 'NIN', 'roster')),
  -- Null during a pre-enrolment lookup; set once the member is identified.
  member_id         uuid        REFERENCES members(id),
  retrieved_at      timestamptz NOT NULL DEFAULT now(),
  -- The fields the source returned. Never edited in the product.
  full_name         text,
  date_of_birth     date,
  grade             text,
  mda               text,
  gross_pay_monthly_minor bigint,
  phone             text,
  -- The tokenised NIN reference, never the number itself (§4.1).
  nin_ref           text,
  -- The manual-review queue (§4.3). 'none' is a clean resolve; 'pending_review'
  -- waits for an HR officer; 'resolved' was cleared by one; 'rejected' was
  -- turned away with a reason in review_note.
  review_status     text        NOT NULL DEFAULT 'none'
                                CHECK (review_status IN ('none', 'pending_review', 'resolved', 'rejected')),
  review_note       text,
  reviewed_by       uuid        REFERENCES users(id),
  reviewed_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX source_profiles_member_idx ON source_profiles (member_id, retrieved_at DESC);
CREATE INDEX source_profiles_review_idx ON source_profiles (review_status, retrieved_at)
  WHERE review_status = 'pending_review';

ALTER TABLE source_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_profiles FORCE ROW LEVEL SECURITY;
-- A profile belongs to its member's MDA; a pre-enrolment lookup belongs to the
-- MDA named on it. Either way an officer sees only their own MDA's queue.
CREATE POLICY source_profiles_by_rail ON source_profiles
  USING (
    csp.is_unscoped()
    OR member_id IN (SELECT id FROM members WHERE sponsor_id = csp.current_sponsor())
    OR mda = (SELECT name FROM sponsors WHERE id = csp.current_sponsor())
  );

CREATE TABLE tiers (
  tier_id           text PRIMARY KEY,
  name              text        NOT NULL,
  monthly_contribution_minor bigint NOT NULL CHECK (monthly_contribution_minor > 0),
  benefit_amount_minor bigint NOT NULL CHECK (benefit_amount_minor > 0),
  status            text        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at        timestamptz NOT NULL DEFAULT now()
);

-- Illustrative figures from the old schedule, until the fund sets them
-- (§13 Q2). Minor units (kobo): ₦1,500 is 150000.
INSERT INTO tiers (tier_id, name, monthly_contribution_minor, benefit_amount_minor)
VALUES
  ('basic',     'Basic',     150000, 200000000),
  ('standard',  'Standard',  250000, 500000000),
  ('enhanced',  'Enhanced',  400000, 1000000000),
  ('executive', 'Executive', 600000, 2000000000)
ON CONFLICT (tier_id) DO NOTHING;

-- The foreign key V15 deferred until this table existed.
ALTER TABLE mandates
  ADD CONSTRAINT mandates_tier_fk FOREIGN KEY (tier_id) REFERENCES tiers(tier_id);
