-- 001_init.sql  Catholic Church Communication Platform (PostgreSQL 14+)
-- Run as the database owner. The app connects as a member of app_user.
BEGIN;

CREATE TABLE institutions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  type       text NOT NULL CHECK (type IN ('national','province','diocese','deanery','parish')),
  name       text NOT NULL,
  parent_id  bigint REFERENCES institutions,
  deanery_id bigint REFERENCES institutions,
  county text, town text, latitude numeric(9,6), longitude numeric(9,6),
  contact text, history text,
  CHECK (type = 'national' OR parent_id IS NOT NULL)
);

CREATE TABLE workspaces (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  institution_id bigint NOT NULL UNIQUE REFERENCES institutions,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended'))
);

CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text,
  phone         text UNIQUE,
  password_hash text,               -- null until an invitation is accepted
  is_official   boolean NOT NULL DEFAULT false,
  totp_secret   text,
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','suspended')),
  verified_at   timestamptz,
  consented_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE user_tokens (          -- invitations, verification, password reset
  token_hash text PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  purpose    text NOT NULL CHECK (purpose IN ('invite','verify','reset')),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz
);

CREATE TABLE roles (
  id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);
CREATE TABLE role_permissions (
  role_id    bigint NOT NULL REFERENCES roles ON DELETE CASCADE,
  permission text NOT NULL,         -- e.g. announcement.publish
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE parish_units (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  type      text NOT NULL CHECK (type IN ('outstation','jumuiya','choir','other')),
  name      text NOT NULL,
  latitude numeric(9,6), longitude numeric(9,6),
  UNIQUE (id, parish_id)
);

CREATE TABLE role_assignments (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        bigint NOT NULL REFERENCES users,
  role_id        bigint NOT NULL REFERENCES roles,
  institution_id bigint NOT NULL REFERENCES institutions,
  unit_id        bigint,
  starts_at      timestamptz NOT NULL DEFAULT now(),
  ends_at        timestamptz,
  FOREIGN KEY (unit_id, institution_id) REFERENCES parish_units (id, parish_id)
);

CREATE TABLE child_profiles (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  guardian_id bigint NOT NULL REFERENCES users,
  full_name   text NOT NULL,
  birth_year  int NOT NULL,
  consented_at timestamptz NOT NULL,
  UNIQUE (id, guardian_id)
);

-- One person's relationship with one parish.
CREATE TABLE affiliations (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id    bigint NOT NULL REFERENCES institutions,
  user_id      bigint REFERENCES users,   -- account holder (the parent, for a child)
  child_id     bigint,
  full_name    text NOT NULL,
  outstation_id bigint,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','ended')),
  reason       text,
  consented_at timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, parish_id),
  CHECK (child_id IS NULL OR user_id IS NOT NULL),
  FOREIGN KEY (child_id, user_id) REFERENCES child_profiles (id, guardian_id),
  FOREIGN KEY (outstation_id, parish_id) REFERENCES parish_units (id, parish_id)
);
CREATE UNIQUE INDEX one_open_request ON affiliations (parish_id, user_id, coalesce(child_id,0))
  WHERE status IN ('pending','approved');

-- A person with an active row here is a member; an approved person without one is an attendant.
CREATE TABLE group_memberships (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id      bigint NOT NULL,
  affiliation_id bigint NOT NULL,
  unit_id        bigint NOT NULL,
  joined_on      date NOT NULL DEFAULT current_date,
  left_on        date,
  FOREIGN KEY (affiliation_id, parish_id) REFERENCES affiliations (id, parish_id) ON DELETE CASCADE,
  FOREIGN KEY (unit_id, parish_id) REFERENCES parish_units (id, parish_id)
);

CREATE TABLE follows (
  user_id        bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  institution_id bigint NOT NULL REFERENCES institutions,
  notify         boolean NOT NULL DEFAULT true,
  PRIMARY KEY (user_id, institution_id)
);

CREATE TABLE priests (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  full_name text NOT NULL,
  UNIQUE (id, parish_id)
);

CREATE TABLE masses (               -- weekly (weekday) or one-off (on_date)
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  unit_id   bigint,
  priest_id bigint,
  weekday   int CHECK (weekday BETWEEN 0 AND 6),
  on_date   date,
  starts_at time NOT NULL,
  language  text NOT NULL,
  CHECK ((weekday IS NULL) <> (on_date IS NULL)),
  FOREIGN KEY (unit_id, parish_id) REFERENCES parish_units (id, parish_id),
  FOREIGN KEY (priest_id, parish_id) REFERENCES priests (id, parish_id)
);
CREATE TABLE mass_changes (
  mass_id   bigint NOT NULL REFERENCES masses ON DELETE CASCADE,
  on_date   date NOT NULL,
  cancelled boolean NOT NULL DEFAULT false,
  new_time  time,
  priest_id bigint REFERENCES priests,
  PRIMARY KEY (mass_id, on_date)
);

CREATE TABLE announcements (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  institution_id bigint NOT NULL REFERENCES institutions,
  unit_id        bigint,
  audience       text NOT NULL CHECK (audience IN ('public','parishioners','members','unit')),
  title text NOT NULL, body text NOT NULL,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','published','withdrawn')),
  author_id      bigint NOT NULL REFERENCES users,
  publisher_id   bigint REFERENCES users,
  return_reason  text,
  publish_at     timestamptz,
  CHECK ((audience = 'unit') = (unit_id IS NOT NULL)),
  CHECK (status <> 'published' OR (publisher_id IS NOT NULL AND publish_at IS NOT NULL)),
  FOREIGN KEY (unit_id, institution_id) REFERENCES parish_units (id, parish_id)
);
CREATE TABLE announcement_revisions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  announcement_id bigint NOT NULL REFERENCES announcements ON DELETE CASCADE,
  title text NOT NULL, body text NOT NULL,
  changed_by bigint NOT NULL REFERENCES users,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  message    text NOT NULL,
  link       text,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE feedback (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id  bigint NOT NULL REFERENCES institutions,
  user_id    bigint NOT NULL REFERENCES users,
  message    text NOT NULL CHECK (length(trim(message)) > 0),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_logs (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id       bigint REFERENCES users,
  institution_id bigint REFERENCES institutions,
  action         text NOT NULL,
  target         text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Row-level security ---------------------------------------------------
-- The app runs, inside each transaction:
--   SELECT set_config('app.user_id', $1, true), set_config('app.institution_id', $2, true);
-- and sets app.institution_id only after checking the user's role there.
CREATE FUNCTION me() RETURNS bigint LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::bigint $$;
CREATE FUNCTION scope() RETURNS bigint LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.institution_id', true), '')::bigint $$;

ALTER TABLE affiliations ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON affiliations USING (parish_id = scope());
CREATE POLICY own_read ON affiliations FOR SELECT USING (user_id = me());
CREATE POLICY own_apply ON affiliations FOR INSERT WITH CHECK (user_id = me() AND status = 'pending');

ALTER TABLE group_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON group_memberships USING (parish_id = scope());
CREATE POLICY own_read ON group_memberships FOR SELECT
  USING (affiliation_id IN (SELECT id FROM affiliations WHERE user_id = me()));

ALTER TABLE child_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY guardian ON child_profiles USING (guardian_id = me());
CREATE POLICY staff_read ON child_profiles FOR SELECT
  USING (EXISTS (SELECT 1 FROM affiliations a WHERE a.child_id = child_profiles.id AND a.parish_id = scope()));

ALTER TABLE feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON feedback USING (parish_id = scope());
CREATE POLICY own_send ON feedback FOR INSERT WITH CHECK (user_id = me() AND resolved_at IS NULL);

ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON announcements USING (institution_id = scope());
CREATE POLICY public_read ON announcements FOR SELECT
  USING (status = 'published' AND publish_at <= now() AND audience = 'public');
CREATE POLICY parishioner_read ON announcements FOR SELECT
  USING (status = 'published' AND publish_at <= now() AND EXISTS (
    SELECT 1 FROM affiliations a
    WHERE a.parish_id = announcements.institution_id AND a.user_id = me()
      AND a.child_id IS NULL AND a.status = 'approved'
      AND (announcements.audience = 'parishioners' OR EXISTS (
        SELECT 1 FROM group_memberships g
        WHERE g.affiliation_id = a.id AND g.left_on IS NULL
          AND (announcements.audience = 'members' OR g.unit_id = announcements.unit_id)))));

-- Privileges -----------------------------------------------------------
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN CREATE ROLE app_user NOLOGIN; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
REVOKE UPDATE, DELETE ON audit_logs FROM app_user;

COMMIT;
