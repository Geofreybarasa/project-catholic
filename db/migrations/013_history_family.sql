BEGIN;
CREATE TABLE person_history (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id  bigint NOT NULL REFERENCES people ON DELETE CASCADE,
  parish_id  bigint NOT NULL REFERENCES institutions,
  what       text NOT NULL,
  old_value  text,
  new_value  text,
  changed_by bigint REFERENCES users,
  changed_on timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE person_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON person_history USING (parish_id = scope());
GRANT SELECT, INSERT ON person_history TO app_user;

CREATE FUNCTION keep_person_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO person_history (person_id, parish_id, what, old_value, new_value, changed_by)
  SELECT NEW.id, NEW.parish_id, v.what, v.old, v.new, me()
  FROM (VALUES
    ('name', OLD.full_name, NEW.full_name),
    ('membership status', OLD.status, NEW.status),
    ('standing', OLD.standing, NEW.standing),
    ('outstation',
      coalesce((SELECT name FROM parish_units WHERE id = OLD.outstation_id), 'Main church'),
      coalesce((SELECT name FROM parish_units WHERE id = NEW.outstation_id), 'Main church'))
  ) AS v(what, old, new)
  WHERE v.old IS DISTINCT FROM v.new;
  RETURN NEW;
END $$;
CREATE TRIGGER person_changed AFTER UPDATE ON people
  FOR EACH ROW EXECUTE FUNCTION keep_person_history();

-- A signed-in member sees relatives' names and relationship only, nothing else
CREATE FUNCTION my_family() RETURNS TABLE (full_name text, relation text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT full_name, relation FROM (
    SELECT p.full_name, CASE
      WHEN p.id = s.father_id THEN 'Father'
      WHEN p.id = s.mother_id THEN 'Mother'
      WHEN s.id IN (p.father_id, p.mother_id) THEN 'Child'
      WHEN p.father_id = s.father_id OR p.mother_id = s.mother_id THEN 'Brother or sister'
      WHEN p.household_id = s.household_id AND p.household_role IN ('head','spouse')
           AND s.household_role IN ('head','spouse') THEN 'Spouse'
      WHEN p.household_id = s.household_id THEN 'Household member'
    END AS relation
    FROM people s JOIN people p ON p.id <> s.id
    WHERE s.user_id = me()
  ) f WHERE relation IS NOT NULL ORDER BY relation, full_name
$$;
REVOKE ALL ON FUNCTION my_family() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_family() TO app_user;
COMMIT;
