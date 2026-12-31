BEGIN;
INSERT INTO role_permissions (role_id, permission)
SELECT id, 'platform.support' FROM roles WHERE name = 'platform_admin' ON CONFLICT DO NOTHING;
COMMIT;
