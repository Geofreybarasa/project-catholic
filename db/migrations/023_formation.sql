BEGIN;
CREATE TABLE cohorts (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  program   text NOT NULL CHECK (program IN ('first_communion','confirmation','rcia_adult','baptism_parents')),
  name      text NOT NULL
);
CREATE TABLE enrollments (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  cohort_id bigint NOT NULL REFERENCES cohorts ON DELETE CASCADE,
  person_id bigint NOT NULL REFERENCES people ON DELETE CASCADE,
  sponsor   text,
  attended  int NOT NULL DEFAULT 0,
  status    text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled','ready','graduated','deferred')),
  UNIQUE (cohort_id, person_id)
);
CREATE TABLE cohort_sessions (
  parish_id bigint NOT NULL REFERENCES institutions,
  cohort_id bigint NOT NULL REFERENCES cohorts ON DELETE CASCADE,
  held_on   date NOT NULL,
  PRIMARY KEY (cohort_id, held_on)
);
CREATE TABLE banns (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id     bigint NOT NULL REFERENCES institutions,
  groom         text NOT NULL,
  groom_details text NOT NULL,
  bride         text NOT NULL,
  bride_details text NOT NULL,
  first_reading date NOT NULL CHECK (extract(dow FROM first_reading) = 0),
  wedding_date  date,
  halted        boolean NOT NULL DEFAULT false
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['cohorts','enrollments','cohort_sessions','banns'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY staff ON %I USING (parish_id = scope())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO app_user', t);
  END LOOP;
END $$;

-- Members see current banns of their own parish only
CREATE FUNCTION my_banns() RETURNS SETOF banns LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT b.* FROM banns b JOIN people p ON p.parish_id = b.parish_id
  WHERE p.user_id = me() AND p.status = 'active' AND NOT b.halted
    AND (now() AT TIME ZONE 'Africa/Nairobi')::date BETWEEN b.first_reading AND b.first_reading + 20
  ORDER BY b.first_reading
$$;
REVOKE ALL ON FUNCTION my_banns() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION my_banns() TO app_user;
COMMIT;
