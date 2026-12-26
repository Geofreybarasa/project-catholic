BEGIN;

-- Family links follow the person, even to a new household or parish
ALTER TABLE people
  ADD COLUMN father_id bigint REFERENCES people,
  ADD COLUMN mother_id bigint REFERENCES people,
  ADD COLUMN standing  text NOT NULL DEFAULT 'practising'
    CHECK (standing IN ('practising','not_practising','left_church')),
  ADD COLUMN standing_changed_on date,
  ADD CHECK (father_id <> id AND mother_id <> id);

CREATE INDEX people_father ON people (father_id);
CREATE INDEX people_mother ON people (mother_id);

-- Households a person has left
CREATE TABLE household_history (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id    bigint NOT NULL REFERENCES people ON DELETE CASCADE,
  household_id bigint NOT NULL REFERENCES households,
  parish_id    bigint NOT NULL REFERENCES institutions,
  left_on      date NOT NULL DEFAULT current_date
);

CREATE FUNCTION keep_household_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.household_id IS NOT NULL AND OLD.household_id IS DISTINCT FROM NEW.household_id THEN
    INSERT INTO household_history (person_id, household_id, parish_id)
    VALUES (OLD.id, OLD.household_id, OLD.parish_id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER person_moved AFTER UPDATE OF household_id ON people
  FOR EACH ROW EXECUTE FUNCTION keep_household_history();

ALTER TABLE household_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON household_history USING (parish_id = scope());
GRANT SELECT, INSERT ON household_history TO app_user;

COMMIT;