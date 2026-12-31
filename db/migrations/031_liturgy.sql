BEGIN;
INSERT INTO role_permissions (role_id, permission)
SELECT id, 'calendar.manage' FROM roles WHERE name IN ('platform_admin','national_secretary') ON CONFLICT DO NOTHING;
COMMIT;
