BEGIN;
DROP TABLE mass_changes;
DROP TABLE masses;
DROP TABLE temporary_schedules;
DROP TABLE confession_times;

CREATE TABLE service_schedules (          -- the weekly pattern
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id     bigint NOT NULL REFERENCES institutions,
  outstation_id bigint,                   -- empty means the main church
  service_type  text NOT NULL CHECK (service_type IN ('mass','confession','adoration','catechism','office_hours')),
  day_of_week   int NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time    time NOT NULL,
  end_time      time CHECK (end_time > start_time),
  language      text,
  audience      text NOT NULL DEFAULT 'general' CHECK (audience IN ('general','youth','children')),
  UNIQUE (id, parish_id),
  FOREIGN KEY (outstation_id, parish_id) REFERENCES parish_units (id, parish_id)
);
CREATE TRIGGER schedule_outstation BEFORE INSERT OR UPDATE ON service_schedules
  FOR EACH ROW EXECUTE FUNCTION check_outstation();

CREATE TABLE service_exceptions (         -- one date only
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id      bigint NOT NULL REFERENCES institutions,
  schedule_id    bigint,
  target_date    date NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('cancelled','time_changed','merged','special')),
  new_start_time time,
  title          text,
  reason         text NOT NULL,
  CHECK ((kind = 'special') = (schedule_id IS NULL)),
  CHECK (kind = 'cancelled' OR new_start_time IS NOT NULL),
  CHECK (kind <> 'special' OR title IS NOT NULL),
  UNIQUE (schedule_id, target_date),
  FOREIGN KEY (schedule_id, parish_id) REFERENCES service_schedules (id, parish_id) ON DELETE CASCADE
);

CREATE TABLE calendar_events (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint REFERENCES institutions,   -- empty means the whole Church
  on_date   date NOT NULL,
  title     text NOT NULL,
  category  text NOT NULL CHECK (category IN ('liturgical','parish','diocese'))
);
INSERT INTO calendar_events (on_date, title, category) VALUES
  ('2027-02-10','Ash Wednesday','liturgical'), ('2027-03-21','Palm Sunday','liturgical'),
  ('2027-03-28','Easter Sunday','liturgical'), ('2027-05-16','Pentecost','liturgical'),
  ('2027-08-15','The Assumption','liturgical'), ('2027-11-01','All Saints','liturgical'),
  ('2027-12-25','Christmas','liturgical');

-- Anyone may read times; only the parish may change its own
ALTER TABLE service_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_exceptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE calendar_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY anyone_reads ON service_schedules FOR SELECT USING (true);
CREATE POLICY anyone_reads ON service_exceptions FOR SELECT USING (true);
CREATE POLICY anyone_reads ON calendar_events FOR SELECT USING (true);
CREATE POLICY staff ON service_schedules USING (parish_id = scope());
CREATE POLICY staff ON service_exceptions USING (parish_id = scope());
CREATE POLICY staff ON calendar_events USING (parish_id = scope());
GRANT SELECT, INSERT, UPDATE, DELETE ON service_schedules, service_exceptions, calendar_events TO app_user;
COMMIT;