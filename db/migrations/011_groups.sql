BEGIN;
DROP POLICY parishioner_read ON announcements;
DROP TABLE group_memberships;
DROP POLICY staff_read ON child_profiles;
DROP TABLE affiliations;
DROP TABLE child_profiles;
DROP FUNCTION IF EXISTS check_group_type();

CREATE TABLE group_memberships (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL,
  person_id bigint NOT NULL,
  unit_id   bigint NOT NULL,
  role      text NOT NULL DEFAULT 'member'
    CHECK (role IN ('member','chairperson','secretary','treasurer','moderator')),
  joined_on date NOT NULL DEFAULT current_date,
  left_on   date,
  FOREIGN KEY (person_id, parish_id) REFERENCES people (id, parish_id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id, parish_id) REFERENCES parish_units (id, parish_id)
);
CREATE UNIQUE INDEX one_active_group ON group_memberships (person_id, unit_id) WHERE left_on IS NULL;

CREATE FUNCTION check_group() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kind text;
BEGIN
  SELECT type INTO kind FROM parish_units WHERE id = NEW.unit_id;
  IF kind = 'outstation' THEN
    RAISE EXCEPTION 'an outstation is not a group' USING ERRCODE = 'check_violation';
  END IF;
  IF kind = 'jumuiya' AND NEW.left_on IS NULL AND EXISTS (
    SELECT 1 FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
    WHERE g.person_id = NEW.person_id AND g.left_on IS NULL AND u.type = 'jumuiya'
      AND g.id IS DISTINCT FROM NEW.id) THEN
    RAISE EXCEPTION 'already in a jumuiya' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER group_rules BEFORE INSERT OR UPDATE ON group_memberships
  FOR EACH ROW EXECUTE FUNCTION check_group();

ALTER TABLE group_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON group_memberships USING (parish_id = scope());
CREATE POLICY own_read ON group_memberships FOR SELECT
  USING (person_id IN (SELECT id FROM people WHERE user_id = me()));
GRANT SELECT, INSERT, UPDATE, DELETE ON group_memberships TO app_user;

CREATE POLICY parishioner_read ON announcements FOR SELECT
  USING (status = 'published' AND publish_at <= now() AND EXISTS (
    SELECT 1 FROM people p
    WHERE p.parish_id = announcements.institution_id AND p.user_id = me() AND p.status = 'active'
      AND (announcements.audience IN ('parishioners','members') OR EXISTS (
        SELECT 1 FROM group_memberships g
        WHERE g.person_id = p.id AND g.left_on IS NULL AND g.unit_id = announcements.unit_id))));
COMMIT;