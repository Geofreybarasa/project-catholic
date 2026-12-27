BEGIN;
-- Secretaries publish for now, until parish priest accounts are built
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, p.permission FROM roles r
JOIN (VALUES ('parish_secretary','announcement.publish'), ('parish_priest','announcement.draft'))
  AS p(role_name, permission) ON p.role_name = r.name
ON CONFLICT DO NOTHING;
COMMIT;