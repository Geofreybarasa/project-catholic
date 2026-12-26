BEGIN;
CREATE TABLE sacrament_records (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id       bigint NOT NULL REFERENCES people ON DELETE CASCADE,
  type            text NOT NULL CHECK (type IN
    ('baptism','first_communion','confirmation','matrimony','holy_orders','anointing')),
  parish_name     text NOT NULL,
  administered_on date,
  minister_name   text,
  register_number text,
  sponsors        text,
  recorded_by     bigint NOT NULL REFERENCES users,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sacrament_person ON sacrament_records (person_id);
-- These are received only once
CREATE UNIQUE INDEX sacrament_once ON sacrament_records (person_id, type)
  WHERE type IN ('baptism','first_communion','confirmation');

-- Follows the person to whichever parish holds them now
ALTER TABLE sacrament_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON sacrament_records
  USING (EXISTS (SELECT 1 FROM people p WHERE p.id = person_id AND p.parish_id = scope()));
CREATE POLICY own_read ON sacrament_records FOR SELECT
  USING (EXISTS (SELECT 1 FROM people p WHERE p.id = person_id AND p.user_id = me()));

-- Corrections are allowed, deleting is not
GRANT SELECT, INSERT, UPDATE ON sacrament_records TO app_user;
COMMIT;