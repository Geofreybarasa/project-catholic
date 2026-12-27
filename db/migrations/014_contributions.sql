BEGIN;
CREATE TABLE contributions (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parish_id    bigint NOT NULL REFERENCES institutions,
  household_id bigint,
  person_id    bigint,
  unit_id      bigint,           -- the payer's Jumuiya at the time
  type         text NOT NULL CHECK (type IN
    ('zaka_tithe','jumuiya_collection','harambee','thanksgiving','other')),
  amount       numeric(12,2) NOT NULL CHECK (amount > 0),
  currency     text NOT NULL DEFAULT 'KES',
  method       text NOT NULL CHECK (method IN ('cash','mpesa','bank_transfer')),
  reference    text,
  paid_on      date NOT NULL,
  recorded_by  bigint NOT NULL REFERENCES users,
  created_at   timestamptz NOT NULL DEFAULT now(),
  voided_at    timestamptz,
  void_reason  text,
  CHECK (num_nonnulls(household_id, person_id) = 1),
  CHECK ((voided_at IS NULL) = (void_reason IS NULL)),
  FOREIGN KEY (household_id, parish_id) REFERENCES households (id, parish_id),
  FOREIGN KEY (person_id, parish_id) REFERENCES people (id, parish_id),
  FOREIGN KEY (unit_id, parish_id) REFERENCES parish_units (id, parish_id)
);
CREATE INDEX contributions_parish_date ON contributions (parish_id, paid_on);
CREATE UNIQUE INDEX contributions_reference ON contributions (parish_id, upper(reference))
  WHERE voided_at IS NULL;

ALTER TABLE contributions ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON contributions USING (parish_id = scope());
-- Members see their own; household giving is shown to the head and spouse only
CREATE POLICY own_read ON contributions FOR SELECT USING (
  person_id IN (SELECT id FROM people WHERE user_id = me())
  OR household_id IN (SELECT household_id FROM people
                      WHERE user_id = me() AND household_role IN ('head','spouse')));
-- Mistakes are cancelled with a reason, never deleted
GRANT SELECT, INSERT, UPDATE ON contributions TO app_user;

INSERT INTO role_permissions (role_id, permission)
SELECT id, 'finance.manage' FROM roles WHERE name IN ('parish_secretary','parish_priest');
COMMIT;
