BEGIN;
ALTER TABLE feedback
  ADD COLUMN subject text NOT NULL DEFAULT 'Message',
  ADD COLUMN reply text,
  ADD COLUMN replied_at timestamptz;
-- A member can read what they sent, and the answer
CREATE POLICY own_read ON feedback FOR SELECT USING (user_id = me());
COMMIT;