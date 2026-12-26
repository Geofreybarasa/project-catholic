BEGIN;
DELETE FROM role_permissions
WHERE permission = 'institution.create'
  AND role_id = (SELECT id FROM roles WHERE name = 'platform_admin');
COMMIT;