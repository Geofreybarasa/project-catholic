BEGIN;
-- Past groups and payments stay with the old parish when a person moves
ALTER TABLE group_memberships DROP CONSTRAINT group_memberships_person_id_parish_id_fkey,
  ADD FOREIGN KEY (person_id) REFERENCES people ON DELETE CASCADE;
ALTER TABLE contributions DROP CONSTRAINT contributions_person_id_parish_id_fkey,
  ADD FOREIGN KEY (person_id) REFERENCES people;

CREATE FUNCTION check_person_parish() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.person_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM people WHERE id = NEW.person_id AND parish_id = NEW.parish_id) THEN
    RAISE EXCEPTION 'person is not in this parish' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER membership_parish BEFORE INSERT ON group_memberships
  FOR EACH ROW EXECUTE FUNCTION check_person_parish();
CREATE TRIGGER contribution_parish BEFORE INSERT ON contributions
  FOR EACH ROW EXECUTE FUNCTION check_person_parish();

CREATE TABLE parish_requests (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('transfer','details')),
  from_parish bigint NOT NULL REFERENCES institutions,
  to_parish   bigint NOT NULL REFERENCES institutions,
  person_id   bigint REFERENCES people ON DELETE CASCADE,
  person_name text,
  note        text NOT NULL,
  reply       text,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','answered')),
  created_by  bigint NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (from_parish <> to_parish),
  CHECK (kind <> 'transfer' OR person_id IS NOT NULL)
);
CREATE UNIQUE INDEX one_pending_transfer ON parish_requests (person_id) WHERE kind = 'transfer' AND status = 'pending';

ALTER TABLE parish_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY both_read ON parish_requests FOR SELECT USING (scope() IN (from_parish, to_parish));
CREATE POLICY sender_adds ON parish_requests FOR INSERT WITH CHECK (from_parish = scope() AND status = 'pending');
CREATE POLICY receiver_answers ON parish_requests FOR UPDATE USING (to_parish = scope());
GRANT SELECT, INSERT, UPDATE ON parish_requests TO app_user;

-- Only the receiving parish can accept, and only then does the person move
CREATE FUNCTION accept_transfer(p_id bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r parish_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM parish_requests
   WHERE id = p_id AND to_parish = scope() AND kind = 'transfer' AND status = 'pending' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM people WHERE id = r.person_id AND parish_id = r.from_parish) THEN
    RETURN false;
  END IF;
  UPDATE group_memberships SET left_on = current_date WHERE person_id = r.person_id AND left_on IS NULL;
  UPDATE people SET parish_id = r.to_parish, household_id = NULL, household_role = NULL,
    outstation_id = NULL, zaka_card_number = NULL, status = 'active' WHERE id = r.person_id;
  UPDATE parish_requests SET status = 'accepted' WHERE id = p_id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION accept_transfer(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accept_transfer(bigint) TO app_user;
COMMIT;