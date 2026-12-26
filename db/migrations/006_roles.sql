BEGIN;

INSERT INTO roles (name) VALUES
  ('platform_admin'),
  ('national_secretary'),
  ('provincial_secretary'),
  ('diocesan_secretary'),
  ('parish_priest'),
  ('parish_secretary');

INSERT INTO role_permissions (role_id, permission)
SELECT r.id, p.permission
FROM (VALUES
  ('platform_admin',       'institution.create'),
  ('platform_admin',       'role.assign'),
  ('national_secretary',   'institution.create'),
  ('national_secretary',   'role.assign'),
  ('provincial_secretary', 'institution.create'),
  ('provincial_secretary', 'role.assign'),
  ('diocesan_secretary',   'institution.create'),
  ('diocesan_secretary',   'role.assign'),
  ('parish_priest',        'role.assign'),
  ('parish_priest',        'announcement.publish'),
  ('parish_priest',        'membership.manage'),
  ('parish_secretary',     'parish.edit'),
  ('parish_secretary',     'mass.manage'),
  ('parish_secretary',     'announcement.draft'),
  ('parish_secretary',     'membership.manage')
) AS p(role_name, permission)
JOIN roles r ON r.name = p.role_name;

COMMIT;