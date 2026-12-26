BEGIN;
-- Empty outstation_id means the main church
ALTER TABLE parish_units ADD COLUMN outstation_id bigint,
  ADD FOREIGN KEY (outstation_id, parish_id) REFERENCES parish_units (id, parish_id),
  ADD CHECK (type <> 'outstation' OR outstation_id IS NULL);

CREATE FUNCTION check_outstation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.outstation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM parish_units WHERE id = NEW.outstation_id AND type = 'outstation') THEN
    RAISE EXCEPTION 'a unit can only sit under an outstation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER unit_outstation BEFORE INSERT OR UPDATE ON parish_units
  FOR EACH ROW EXECUTE FUNCTION check_outstation();

-- No duplicate names in the same place
CREATE UNIQUE INDEX parish_units_name ON parish_units
  (parish_id, coalesce(outstation_id, 0), type, lower(name));
COMMIT;