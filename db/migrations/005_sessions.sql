BEGIN;

-- The layout expected by the connect-pg-simple library
CREATE TABLE session (
  sid    varchar NOT NULL PRIMARY KEY,
  sess   json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);

GRANT SELECT, INSERT, UPDATE, DELETE ON session TO app_user;

COMMIT;