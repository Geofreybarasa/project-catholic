BEGIN;
INSERT INTO roles (name) VALUES ('jumuiya_chairperson'), ('jumuiya_secretary') ON CONFLICT DO NOTHING;

CREATE FUNCTION led_units() RETURNS SETOF bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.unit_id FROM role_assignments a JOIN roles r ON r.id = a.role_id
  WHERE a.user_id = me() AND r.name IN ('jumuiya_chairperson','jumuiya_secretary') AND (a.ends_at IS NULL OR a.ends_at > now())
$$;
-- A leader sees names and phones of their own Jumuiya, nothing else
CREATE FUNCTION unit_people(p_unit bigint) RETURNS TABLE (id bigint, full_name text, phone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.full_name, p.phone FROM group_memberships g JOIN people p ON p.id = g.person_id AND p.parish_id = g.parish_id
  WHERE g.unit_id = p_unit AND g.left_on IS NULL AND p.status <> 'deceased' AND p_unit IN (SELECT led_units())
  ORDER BY p.full_name
$$;
REVOKE ALL ON FUNCTION led_units(), unit_people(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION led_units(), unit_people(bigint) TO app_user;

CREATE TABLE unit_reports (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id  bigint NOT NULL REFERENCES institutions,
  unit_id    bigint NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('meeting','family','recommendation')),
  on_date    date NOT NULL DEFAULT current_date,
  person_id  bigint REFERENCES people ON DELETE CASCADE,
  details    text NOT NULL,
  present    bigint[] NOT NULL DEFAULT '{}',
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','done','rejected')),
  created_by bigint NOT NULL REFERENCES users,
  FOREIGN KEY (unit_id, parish_id) REFERENCES parish_units (id, parish_id)
);
CREATE UNIQUE INDEX one_meeting_a_day ON unit_reports (unit_id, on_date) WHERE kind = 'meeting';
ALTER TABLE unit_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON unit_reports USING (parish_id = scope());
CREATE POLICY leader_read ON unit_reports FOR SELECT USING (unit_id IN (SELECT led_units()));
CREATE POLICY leader_add ON unit_reports FOR INSERT WITH CHECK (unit_id IN (SELECT led_units()) AND created_by = me() AND status = 'new');
GRANT SELECT, INSERT, UPDATE ON unit_reports TO app_user;
COMMIT;
