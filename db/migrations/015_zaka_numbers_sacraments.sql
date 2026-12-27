BEGIN;
ALTER TABLE parish_units ADD COLUMN code text CHECK (code ~ '^[A-Z0-9]{1,6}$');
UPDATE parish_units u SET code = n.code FROM (
  SELECT id, CASE type WHEN 'jumuiya' THEN lpad(row_number() OVER (PARTITION BY parish_id, type ORDER BY id)::text, 2, '0')
    ELSE 'O' || row_number() OVER (PARTITION BY parish_id, type ORDER BY id) END AS code
  FROM parish_units WHERE type IN ('jumuiya','outstation')) n WHERE n.id = u.id;

CREATE TABLE zaka_counters (
  parish_id bigint PRIMARY KEY REFERENCES institutions,
  last      int NOT NULL
);
ALTER TABLE zaka_counters ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON zaka_counters USING (parish_id = scope());
GRANT SELECT, INSERT, UPDATE ON zaka_counters TO app_user;

-- One number belongs to one family or one person in a parish
CREATE FUNCTION check_zaka() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.zaka_card_number IS NULL THEN RETURN NEW; END IF;
  IF (TG_TABLE_NAME = 'people' AND EXISTS (SELECT 1 FROM households
        WHERE parish_id = NEW.parish_id AND zaka_card_number = NEW.zaka_card_number))
     OR (TG_TABLE_NAME = 'households' AND EXISTS (SELECT 1 FROM people
        WHERE parish_id = NEW.parish_id AND zaka_card_number = NEW.zaka_card_number)) THEN
    RAISE EXCEPTION 'zaka number already used' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER zaka_people BEFORE INSERT OR UPDATE OF zaka_card_number ON people
  FOR EACH ROW EXECUTE FUNCTION check_zaka();
CREATE TRIGGER zaka_households BEFORE INSERT OR UPDATE OF zaka_card_number ON households
  FOR EACH ROW EXECUTE FUNCTION check_zaka();

-- Gives the family (or a single person) a number such as O1-02-0012, or returns the one they have
CREATE FUNCTION issue_zaka(p_person bigint) RETURNS text LANGUAGE plpgsql AS $$
DECLARE p people%ROWTYPE; existing text; prefix text; number text; n int;
BEGIN
  SELECT * INTO p FROM people WHERE id = p_person FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(p.zaka_card_number,
    (SELECT zaka_card_number FROM households WHERE id = p.household_id)) INTO existing;
  IF existing IS NOT NULL THEN RETURN existing; END IF;
  prefix := coalesce((SELECT code FROM parish_units WHERE id = p.outstation_id), 'MC') || '-' ||
    coalesce((SELECT u.code FROM group_memberships g JOIN parish_units u ON u.id = g.unit_id
      WHERE g.person_id = p.id AND g.left_on IS NULL AND u.type = 'jumuiya'), '00');
  LOOP
    INSERT INTO zaka_counters AS c (parish_id, last) VALUES (p.parish_id, 1)
      ON CONFLICT (parish_id) DO UPDATE SET last = c.last + 1 RETURNING c.last INTO n;
    number := prefix || '-' || lpad(n::text, 4, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM people WHERE parish_id = p.parish_id AND zaka_card_number = number)
      AND NOT EXISTS (SELECT 1 FROM households WHERE parish_id = p.parish_id AND zaka_card_number = number);
  END LOOP;
  IF p.household_id IS NULL THEN UPDATE people SET zaka_card_number = number WHERE id = p.id;
  ELSE UPDATE households SET zaka_card_number = number WHERE id = p.household_id;
  END IF;
  RETURN number;
END $$;

-- A member may read their own number, including the family one
CREATE FUNCTION my_zaka() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(p.zaka_card_number, h.zaka_card_number) FROM people p
  LEFT JOIN households h ON h.id = p.household_id WHERE p.user_id = me()
$$;
REVOKE ALL ON FUNCTION my_zaka() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_zaka() TO app_user;

ALTER TABLE contributions DROP CONSTRAINT contributions_type_check;
ALTER TABLE contributions ADD CONSTRAINT contributions_type_check CHECK (type IN
  ('zaka_tithe','jumuiya_collection','harambee','thanksgiving','building_project','diocesan_levy','other'));

-- First Reconciliation is recorded; confessions themselves are never recorded
ALTER TABLE sacrament_records DROP CONSTRAINT sacrament_records_type_check;
ALTER TABLE sacrament_records ADD CONSTRAINT sacrament_records_type_check CHECK (type IN
  ('baptism','first_reconciliation','first_communion','confirmation','matrimony','holy_orders','anointing'));
DROP INDEX sacrament_once;
CREATE UNIQUE INDEX sacrament_once ON sacrament_records (person_id, type)
  WHERE type IN ('baptism','first_reconciliation','first_communion','confirmation');

CREATE TABLE baptism_extracts (
  code_hash  text PRIMARY KEY,
  person_id  bigint NOT NULL REFERENCES people ON DELETE CASCADE,
  issued_by  bigint NOT NULL REFERENCES users,
  issued_at  timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days'
);
ALTER TABLE baptism_extracts ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON baptism_extracts
  USING (EXISTS (SELECT 1 FROM people p WHERE p.id = person_id AND p.parish_id = scope()));
GRANT SELECT, INSERT, DELETE ON baptism_extracts TO app_user;

-- Anyone holding the code can check it; nothing else is readable
CREATE FUNCTION read_extract(p_hash text) RETURNS json
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT json_build_object('name', p.full_name, 'born', to_char(p.date_of_birth, 'DD Mon YYYY'),
    'father', f.full_name, 'mother', m.full_name, 'parish', i.name,
    'issued', to_char(x.issued_at, 'DD Mon YYYY'), 'expires', to_char(x.expires_at, 'DD Mon YYYY'),
    'records', (SELECT json_agg(json_build_object('type', s.type, 'parish', s.parish_name,
        'date', to_char(s.administered_on, 'DD Mon YYYY'), 'register', s.register_number, 'minister', s.minister_name)
        ORDER BY (s.type <> 'baptism'), s.administered_on)
      FROM sacrament_records s WHERE s.person_id = p.id
        AND s.type IN ('baptism','confirmation','matrimony','holy_orders')))
  FROM baptism_extracts x JOIN people p ON p.id = x.person_id
  JOIN institutions i ON i.id = p.parish_id
  LEFT JOIN people f ON f.id = p.father_id LEFT JOIN people m ON m.id = p.mother_id
  WHERE x.code_hash = p_hash AND x.expires_at > now()
$$;
REVOKE ALL ON FUNCTION read_extract(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION read_extract(text) TO app_user;
COMMIT;
