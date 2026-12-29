BEGIN;
CREATE TABLE mass_intentions (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  user_id   bigint REFERENCES users,
  requester text NOT NULL,
  phone     text,
  type      text NOT NULL CHECK (type IN ('thanksgiving','requiem','healing','birthday_anniversary','special')),
  intention text NOT NULL,
  mass_date date NOT NULL,
  mass_time time,
  payment   text NOT NULL DEFAULT 'unpaid' CHECK (payment IN ('unpaid','paid_mpesa','paid_cash','waived')),
  status    text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','completed','declined'))
);
CREATE TABLE care_requests (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id  bigint NOT NULL REFERENCES institutions,
  user_id    bigint REFERENCES users,
  type       text NOT NULL CHECK (type IN ('sick_call','home_communion','house_blessing','counselling')),
  urgent     boolean NOT NULL DEFAULT false,
  contact    text NOT NULL,
  phone      text NOT NULL,
  directions text NOT NULL,
  assigned   text,
  status     text NOT NULL DEFAULT 'open' CHECK (status IN ('open','assigned','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['mass_intentions','care_requests'] LOOP
    EXECUTE format('CREATE INDEX ON %I (parish_id, status)', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY staff ON %I USING (parish_id = scope())', t);
    EXECUTE format('CREATE POLICY own_read ON %I FOR SELECT USING (user_id = me())', t);
    EXECUTE format('CREATE POLICY own_add ON %I FOR INSERT WITH CHECK (user_id = me() AND parish_id IN (SELECT parish_id FROM people WHERE user_id = me()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO app_user', t);
  END LOOP;
END $$;
COMMIT;
