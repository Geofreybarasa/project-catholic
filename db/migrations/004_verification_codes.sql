BEGIN;

-- One active code for each person
CREATE TABLE verification_codes (
  user_id    bigint PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  code_hash  text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts   int NOT NULL DEFAULT 0
);

-- Let the app's login use the new table
GRANT SELECT, INSERT, UPDATE, DELETE ON verification_codes TO app_user;

COMMIT;