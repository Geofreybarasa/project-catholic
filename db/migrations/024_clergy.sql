BEGIN;
ALTER TABLE users ADD COLUMN full_name text,
  ADD COLUMN clergy_title text CHECK (clergy_title IN ('Rev. Fr.','Rev. Deacon'));
INSERT INTO roles (name) VALUES ('diocesan_clergy'), ('assistant_priest') ON CONFLICT DO NOTHING;
INSERT INTO role_permissions (role_id, permission)
SELECT r.id, p.permission FROM roles r JOIN (
  SELECT 'parish_priest' AS role, unnest(ARRAY['membership.manage','parish.edit','mass.manage','finance.manage',
    'announcement.draft','announcement.publish','certificate.issue']) AS permission
  UNION ALL SELECT 'assistant_priest', unnest(ARRAY['membership.manage','mass.manage','announcement.draft'])
  UNION ALL SELECT 'diocesan_secretary', 'clergy.manage'
) p ON p.role = r.name ON CONFLICT DO NOTHING;

-- Certificates name who issued them, wherever that priest serves later
CREATE OR REPLACE FUNCTION verify_certificate(p_token text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT json_build_object('id', c.id, 'type', c.type,
    'data', c.snapshot || jsonb_build_object('issuedBy', concat_ws(' ', u.clergy_title, u.full_name)),
    'issued', to_char(c.issued_at, 'DD Mon YYYY'), 'expires', to_char(c.expires_at, 'DD Mon YYYY'),
    'status', CASE WHEN c.revoked_at IS NOT NULL THEN 'REVOKED' WHEN c.expires_at < now() THEN 'EXPIRED' ELSE 'VALID' END)
  FROM certificates c JOIN users u ON u.id = c.issued_by WHERE c.token = p_token
$$;
COMMIT;
