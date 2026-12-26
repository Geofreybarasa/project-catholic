BEGIN;

CREATE TABLE households (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id        bigint NOT NULL REFERENCES institutions,
  name             text NOT NULL,
  type             text NOT NULL DEFAULT 'standard_family'
    CHECK (type IN ('standard_family','single_adult','religious_community','institution')),
  zaka_card_number text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, parish_id)
);

CREATE TABLE people (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id        bigint NOT NULL REFERENCES institutions,
  household_id     bigint,
  household_role   text
    CHECK (household_role IN ('head','spouse','child','dependent_ward','relative','staff_other')),
  user_id          bigint UNIQUE REFERENCES users,   -- empty until they create an account
  outstation_id    bigint,
  full_name        text NOT NULL,
  gender           text CHECK (gender IN ('male','female')),
  date_of_birth    date,
  phone            text,
  email            text,
  religious_status text NOT NULL DEFAULT 'baptized_catholic'
    CHECK (religious_status IN ('baptized_catholic','catechumen','non_catholic_family','other')),
  status           text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','inactive','transferred','deceased')),
  zaka_card_number text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, parish_id),
  CHECK (household_role IS NULL OR household_id IS NOT NULL),
  FOREIGN KEY (household_id, parish_id) REFERENCES households (id, parish_id),
  FOREIGN KEY (outstation_id, parish_id) REFERENCES parish_units (id, parish_id)
);

CREATE TRIGGER person_outstation BEFORE INSERT OR UPDATE ON people
  FOR EACH ROW EXECUTE FUNCTION check_outstation();

CREATE INDEX people_parish_name ON people (parish_id, lower(full_name));
CREATE INDEX people_phone ON people (phone);
CREATE UNIQUE INDEX people_zaka_card ON people (parish_id, zaka_card_number);
CREATE UNIQUE INDEX households_zaka_card ON households (parish_id, zaka_card_number);

-- A parish sees only its own records; a member sees their own
ALTER TABLE households ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON households USING (parish_id = scope());
ALTER TABLE people ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON people USING (parish_id = scope());
CREATE POLICY own_read ON people FOR SELECT USING (user_id = me());

GRANT SELECT, INSERT, UPDATE, DELETE ON households, people TO app_user;

COMMIT;