BEGIN;
CREATE TABLE certificates (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token      text NOT NULL UNIQUE,
  parish_id  bigint NOT NULL REFERENCES institutions,
  person_id  bigint NOT NULL REFERENCES people,
  type       text NOT NULL CHECK (type IN ('baptism_extract','godparent','transfer','marriage_freedom')),
  snapshot   jsonb NOT NULL,
  issued_by  bigint NOT NULL REFERENCES users,
  issued_at  timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revocation_reason text,
  CHECK ((revoked_at IS NULL) = (revocation_reason IS NULL))
);
CREATE INDEX certificates_parish ON certificates (parish_id);
ALTER TABLE certificates ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON certificates USING (parish_id = scope());
GRANT SELECT, INSERT ON certificates TO app_user;
GRANT UPDATE (revoked_at, revocation_reason) ON certificates TO app_user;

CREATE FUNCTION verify_certificate(p_token text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT json_build_object('id', c.id, 'type', c.type, 'data', c.snapshot,
    'issued', to_char(c.issued_at, 'DD Mon YYYY'), 'expires', to_char(c.expires_at, 'DD Mon YYYY'),
    'status', CASE WHEN c.revoked_at IS NOT NULL THEN 'REVOKED' WHEN c.expires_at < now() THEN 'EXPIRED' ELSE 'VALID' END)
  FROM certificates c WHERE c.token = p_token
$$;
REVOKE ALL ON FUNCTION verify_certificate(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION verify_certificate(text) TO app_user;

INSERT INTO role_permissions (role_id, permission)
SELECT id, 'certificate.issue' FROM roles WHERE name IN ('parish_secretary','parish_priest') ON CONFLICT DO NOTHING;
COMMIT;
