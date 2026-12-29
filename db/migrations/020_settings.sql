BEGIN;
CREATE TABLE institution_settings (
  institution_id  bigint PRIMARY KEY REFERENCES institutions,
  theme           text NOT NULL DEFAULT 'blue' CHECK (theme IN ('blue','green','maroon','purple')),
  welcome_message text,
  show_family     boolean NOT NULL DEFAULT true,
  show_giving     boolean NOT NULL DEFAULT true,
  allow_messages  boolean NOT NULL DEFAULT true
);
GRANT SELECT, INSERT, UPDATE ON institution_settings TO app_user;

-- Diocese, province and national secretaries may publish to the parishes below them
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, p.permission FROM roles r
CROSS JOIN (VALUES ('announcement.draft'), ('announcement.publish')) AS p(permission)
WHERE r.name IN ('diocesan_secretary','provincial_secretary','national_secretary')
ON CONFLICT DO NOTHING;

-- The signed-in member's parish and everything above it
CREATE FUNCTION my_chain() RETURNS SETOF bigint LANGUAGE sql STABLE AS $$
  WITH RECURSIVE chain AS (
    SELECT i.id, i.parent_id FROM institutions i JOIN people p ON p.parish_id = i.id
     WHERE p.user_id = me() AND p.status = 'active'
    UNION ALL
    SELECT i.id, i.parent_id FROM institutions i JOIN chain c ON i.id = c.parent_id)
  SELECT id FROM chain
$$;
CREATE POLICY higher_level_read ON announcements FOR SELECT USING (
  status = 'published' AND publish_at <= now() AND audience = 'parishioners'
  AND institution_id IN (SELECT my_chain()));
COMMIT;