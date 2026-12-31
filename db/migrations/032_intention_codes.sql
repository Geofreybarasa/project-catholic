BEGIN;
ALTER TABLE mass_intentions ADD COLUMN mpesa_code text;
COMMIT;
