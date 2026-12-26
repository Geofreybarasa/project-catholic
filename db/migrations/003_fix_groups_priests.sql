BEGIN;
-- Only Jumuiyas and choirs make a person a member.
CREATE FUNCTION check_group_type() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM parish_units WHERE id = NEW.unit_id AND type IN ('jumuiya','choir')) THEN
    RAISE EXCEPTION 'group membership requires a jumuiya or choir';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER group_type BEFORE INSERT OR UPDATE ON group_memberships
  FOR EACH ROW EXECUTE FUNCTION check_group_type();

-- A priest's name is stored once: a linked profile takes it from priests.
ALTER TABLE leader_profiles ADD COLUMN priest_id bigint,
  ALTER COLUMN full_name DROP NOT NULL,
  ADD FOREIGN KEY (priest_id, institution_id) REFERENCES priests (id, parish_id),
  ADD CHECK (priest_id IS NULL OR category = 'priest'),
  ADD CHECK ((priest_id IS NULL) = (full_name IS NOT NULL));

-- A one-date change can only name a priest of the same parish.
ALTER TABLE masses ADD UNIQUE (id, parish_id);
ALTER TABLE mass_changes ADD COLUMN parish_id bigint;
UPDATE mass_changes c SET parish_id = m.parish_id FROM masses m WHERE m.id = c.mass_id;
ALTER TABLE mass_changes ALTER COLUMN parish_id SET NOT NULL,
  ADD FOREIGN KEY (mass_id, parish_id) REFERENCES masses (id, parish_id) ON DELETE CASCADE,
  ADD FOREIGN KEY (priest_id, parish_id) REFERENCES priests (id, parish_id);
COMMIT;
