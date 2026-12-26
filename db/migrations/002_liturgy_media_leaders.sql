-- 002: confession times, temporary schedules, liturgical days, images, leader profiles
BEGIN;

-- While a temporary schedule covers a date, only its Masses show (e.g. 2 instead of 3).
CREATE TABLE temporary_schedules (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id bigint NOT NULL REFERENCES institutions,
  starts_on date NOT NULL,
  ends_on   date NOT NULL CHECK (ends_on >= starts_on),
  note      text NOT NULL,
  UNIQUE (id, parish_id)
);
ALTER TABLE masses ADD COLUMN schedule_id bigint,
  ADD FOREIGN KEY (schedule_id, parish_id) REFERENCES temporary_schedules (id, parish_id) ON DELETE CASCADE;

-- Either minutes before every Mass, or a fixed slot on a weekday.
CREATE TABLE confession_times (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id      bigint NOT NULL REFERENCES institutions,
  minutes_before int CHECK (minutes_before BETWEEN 5 AND 120),
  weekday        int CHECK (weekday BETWEEN 0 AND 6),
  starts_at      time,
  ends_at        time,
  CHECK ((minutes_before IS NOT NULL AND weekday IS NULL AND starts_at IS NULL AND ends_at IS NULL)
      OR (minutes_before IS NULL AND weekday IS NOT NULL AND starts_at IS NOT NULL
          AND ends_at IS NOT NULL AND ends_at > starts_at))
);

CREATE TABLE liturgical_days (
  on_date date PRIMARY KEY,
  title   text NOT NULL,
  colour  text NOT NULL CHECK (colour IN ('white','red','green','purple','rose','black')),
  meaning text NOT NULL
);

CREATE TABLE announcement_images (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  announcement_id bigint NOT NULL REFERENCES announcements ON DELETE CASCADE,
  file_key        text NOT NULL,
  alt_text        text NOT NULL
);
ALTER TABLE announcement_images ENABLE ROW LEVEL SECURITY;
-- Reading follows the announcement's own policies; writing needs its institution scope.
CREATE POLICY read_with_parent ON announcement_images FOR SELECT
  USING (EXISTS (SELECT 1 FROM announcements a WHERE a.id = announcement_id));
CREATE POLICY staff_write ON announcement_images
  USING (EXISTS (SELECT 1 FROM announcements a WHERE a.id = announcement_id AND a.institution_id = scope()))
  WITH CHECK (EXISTS (SELECT 1 FROM announcements a WHERE a.id = announcement_id AND a.institution_id = scope()));

CREATE TABLE leader_profiles (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  institution_id bigint NOT NULL REFERENCES institutions,
  category       text NOT NULL CHECK (category IN ('hierarchy','priest','leader','animator')),
  title          text NOT NULL,
  full_name      text NOT NULL,
  photo_key      text,
  unit_id        bigint,
  sort_order     int NOT NULL DEFAULT 0,
  consented_at   timestamptz,
  ended_on       date,
  CHECK (photo_key IS NULL OR consented_at IS NOT NULL),
  FOREIGN KEY (unit_id, institution_id) REFERENCES parish_units (id, parish_id)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON
  temporary_schedules, confession_times, liturgical_days, announcement_images, leader_profiles TO app_user;
COMMIT;
