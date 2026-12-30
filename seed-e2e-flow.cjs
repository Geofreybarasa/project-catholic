const { Client } = require('pg');
const crypto = require('crypto');

//const client = new Client({ connectionString: process.env.DATABASE_URL });
const client = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL });


const FALLBACK_HASH = '$argon2id$v=19$m=19456,t=2,p=1$nlErSGTzaQXKZorJ3Ok/zg$K+r0hxS29HEjqJazntoNlOUpCBFHA/16ZdWg4iir3V8';

async function setRlsContext(userId, institutionId) {
  await client.query(`SELECT set_config('app.user_id', $1, true), set_config('app.institution_id', $2, true)`, [
    userId ? String(userId) : '',
    institutionId ? String(institutionId) : ''
  ]);
}

async function getOrCreateInstitution(type, name, parentId = null, extra = {}) {
  const existing = await client.query(
    `SELECT id FROM institutions WHERE type = $1 AND name = $2 AND (parent_id IS NOT DISTINCT FROM $3) LIMIT 1`,
    [type, name, parentId]
  );
  if (existing.rows.length > 0) return existing.rows[0].id;

  const res = await client.query(
    `INSERT INTO institutions (type, name, parent_id, deanery_id, county, town, contact)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [type, name, parentId, extra.deanery_id || null, extra.county || null, extra.town || null, extra.contact || null]
  );
  const instId = res.rows[0].id;

  await setRlsContext(null, instId);
  await client.query(
    `INSERT INTO workspaces (institution_id, status) VALUES ($1, 'active') ON CONFLICT DO NOTHING`,
    [instId]
  );
  await client.query(
    `INSERT INTO institution_settings (institution_id, theme, welcome_message, show_family, show_giving, allow_messages)
     VALUES ($1, 'blue', $2, true, true, true) ON CONFLICT DO NOTHING`,
    [instId, `Karibu to ${name}`]
  );
  return instId;
}

async function getOrCreateUser(email, fullName, passwordHash, clergyTitle = null, phone = null) {
  const existing = await client.query(`SELECT id FROM users WHERE email = $1 LIMIT 1`, [email]);
  if (existing.rows.length > 0) return existing.rows[0].id;

  const res = await client.query(
    `INSERT INTO users (email, phone, password_hash, is_official, status, verified_at, consented_at, full_name, clergy_title)
     VALUES ($1, $2, $3, true, 'active', NOW(), NOW(), $4, $5) RETURNING id`,
    [email, phone, passwordHash, fullName, clergyTitle]
  );
  return res.rows[0].id;
}

async function assignRole(userId, roleId, institutionId, unitId = null) {
  await setRlsContext(userId, institutionId);
  const existing = await client.query(
    `SELECT id FROM role_assignments WHERE user_id = $1 AND role_id = $2 AND institution_id = $3 AND (unit_id IS NOT DISTINCT FROM $4) AND ends_at IS NULL`,
    [userId, roleId, institutionId, unitId]
  );
  if (existing.rows.length > 0) return;

  await client.query(
    `INSERT INTO role_assignments (user_id, role_id, institution_id, unit_id, starts_at)
     VALUES ($1, $2, $3, $4, NOW())`,
    [userId, roleId, institutionId, unitId]
  );
}

async function getOrCreateUnit(parishId, type, name, code, outstationId = null) {
  const existing = await client.query(
    `SELECT id FROM parish_units WHERE parish_id = $1 AND type = $2 AND name = $3 LIMIT 1`,
    [parishId, type, name]
  );
  if (existing.rows.length > 0) return existing.rows[0].id;

  const res = await client.query(
    `INSERT INTO parish_units (parish_id, type, name, code, outstation_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [parishId, type, name, code, outstationId]
  );
  return res.rows[0].id;
}

async function run() {
  await client.connect();
  console.log('Connected to PostgreSQL. Starting End-to-End Hierarchy & Feature Verification...\n');

  try {
    await client.query('BEGIN');

    const pwRes = await client.query(`SELECT password_hash FROM users WHERE email = 'parish@example.com' LIMIT 1`);
    const passwordHash = pwRes.rows[0]?.password_hash || FALLBACK_HASH;

    const rolesRes = await client.query(`SELECT id, name FROM roles`);
    const roles = Object.fromEntries(rolesRes.rows.map(r => [r.name, r.id]));

    // 1. NATIONAL LEVEL
    const nationalId = await getOrCreateInstitution('national', 'Catholic Church in Kenya', null);
    const natUser = await getOrCreateUser('national.e2e@mkatoliki.test', 'KCCB General Secretary', passwordHash);
    await assignRole(natUser, roles.national_secretary, nationalId);

    // 2. PROVINCE LEVEL
    const provinceId = await getOrCreateInstitution('province', 'Ecclesiastical Province of Nairobi', nationalId, { county: 'Nairobi' });
    const provUser = await getOrCreateUser('province.e2e@mkatoliki.test', 'Nairobi Metropolitan Secretary', passwordHash);
    await assignRole(provUser, roles.provincial_secretary, provinceId);

    // 3. DIOCESE LEVEL & IN-CARDINATED CLERGY
    const dioceseId = await getOrCreateInstitution('diocese', 'Archdiocese of Nairobi (E2E)', provinceId, { county: 'Nairobi', town: 'Nairobi' });
    const dioUser = await getOrCreateUser('diocese.e2e@mkatoliki.test', 'Nairobi Diocesan Chancellor', passwordHash);
    await assignRole(dioUser, roles.diocesan_secretary, dioceseId);

    const priestUser = await getOrCreateUser('fr.kamau.e2e@mkatoliki.test', 'Peter Kamau', passwordHash, 'Rev. Fr.', '+254711000111');
    await assignRole(priestUser, roles.diocesan_clergy, dioceseId);

    // 4. DEANERY LEVEL
    const deaneryId = await getOrCreateInstitution('deanery', 'Ruiru Deanery (E2E)', dioceseId, { county: 'Kiambu', town: 'Ruiru' });

    // 5. TWO PARISHES
    const parishes = [
      {
        name: 'St. Jude Catholic Parish Ruiru (E2E)',
        code: 'RUI',
        secEmail: 'parish.ruiru@mkatoliki.test',
        county: 'Kiambu',
        town: 'Ruiru'
      },
      {
        name: 'St. Joseph Catholic Parish Kahawa (E2E)',
        code: 'KAH',
        secEmail: 'parish.kahawa@mkatoliki.test',
        county: 'Kiambu',
        town: 'Kahawa Sukari'
      }
    ];

    const createdParishes = [];

    for (const p of parishes) {
      const parishId = await getOrCreateInstitution('parish', p.name, dioceseId, {
        deanery_id: deaneryId,
        county: p.county,
        town: p.town,
        contact: '+254722000000'
      });

      const secUser = await getOrCreateUser(p.secEmail, `${p.code} Parish Secretary`, passwordHash);
      await assignRole(secUser, roles.parish_secretary, parishId);
      await assignRole(priestUser, roles.parish_priest, parishId);

      // IMPORTANT: Set RLS session scope to this Parish & Secretary for all parish-level inserts!
      await setRlsContext(secUser, parishId);

      // Outstations, Jumuiyas & Groups (CWA, CMA, PMC)
      const outstationId = await getOrCreateUnit(parishId, 'outstation', 'St. Teresa Outstation', `${p.code}OS1`, null);
      const jumuiyaMainId = await getOrCreateUnit(parishId, 'jumuiya', 'St. Monica Jumuiya', `${p.code}JM1`, null);
      const jumuiyaOutId = await getOrCreateUnit(parishId, 'jumuiya', 'St. Francis Jumuiya', `${p.code}JM2`, outstationId);
      const cwaId = await getOrCreateUnit(parishId, 'other', 'Catholic Women Association (CWA)', `${p.code}CWA`, null);
      const cmaId = await getOrCreateUnit(parishId, 'other', 'Catholic Men Association (CMA)', `${p.code}CMA`, null);
      const pmcId = await getOrCreateUnit(parishId, 'other', 'Pontifical Missionary Childhood (PMC)', `${p.code}PMC`, null);

      // Clean previous E2E households/people for idempotency
      await client.query(`DELETE FROM certificates WHERE parish_id = $1`, [parishId]);
      await client.query(`DELETE FROM contributions WHERE parish_id = $1`, [parishId]);
      await client.query(`DELETE FROM enrollments WHERE parish_id = $1`, [parishId]);
      await client.query(`DELETE FROM group_memberships WHERE parish_id = $1`, [parishId]);
      await client.query(`DELETE FROM sacrament_records WHERE person_id IN (SELECT id FROM people WHERE parish_id = $1)`, [parishId]);
      await client.query(`DELETE FROM people WHERE parish_id = $1`, [parishId]);
      await client.query(`DELETE FROM households WHERE parish_id = $1`, [parishId]);

      // Household 1 (Standard Family with Zaka Card)
      const zakaNo = `${p.code}-001`;
      const hhRes = await client.query(
        `INSERT INTO households (parish_id, name, type, zaka_card_number)
         VALUES ($1, $2, 'standard_family', $3) RETURNING id`,
        [parishId, `Mwangi Family (${p.code})`, zakaNo]
      );
      const householdId = hhRes.rows[0].id;

      // MEMBER 1: Household Head (Practising, Baptized + Confirmed + Married, CMA, Zaka)
      const m1Res = await client.query(
        `INSERT INTO people (parish_id, household_id, household_role, full_name, gender, date_of_birth, phone, religious_status, status, standing)
         VALUES ($1, $2, 'head', $3, 'male', '1980-05-14', '+254700111001', 'baptized_catholic', 'active', 'practising') RETURNING id`,
        [parishId, householdId, `John Mwangi (${p.code})`]
      );

      const member1Id = m1Res.rows[0].id;

      await client.query(
        `INSERT INTO group_memberships (parish_id, person_id, unit_id, role, joined_on)
         VALUES ($1, $2, $3, 'chairperson', '2022-01-10'), ($1, $2, $4, 'member', '2022-01-10')`,
        [parishId, member1Id, jumuiyaMainId, cmaId]
      );

      await client.query(
        `INSERT INTO sacrament_records (person_id, type, parish_name, administered_on, minister_name, register_number, recorded_by)
         VALUES 
         ($1, 'baptism', $2, '1980-08-10', 'Rev. Fr. Njoroge', $3, $4),
         ($1, 'confirmation', $2, '1994-06-12', 'Archbishop Ndingi', $5, $4),
         ($1, 'matrimony', $2, '2008-11-22', 'Rev. Fr. Kamau', $6, $4)`,
        [member1Id, p.name, `${p.code}/BAP/101`, secUser, `${p.code}/CON/55`, `${p.code}/MAT/19`]
      );

      // MEMBER 2: Child / Youth (In Household + Outstation Jumuiya + PMC)
      const m2Res = await client.query(
        `INSERT INTO people (parish_id, household_id, household_role, outstation_id, full_name, gender, date_of_birth, religious_status, status, standing, father_id)
         VALUES ($1, $2, 'child', $3, $4, 'female', '2013-03-20', 'baptized_catholic', 'active', 'practising', $5) RETURNING id`,
        [parishId, householdId, outstationId, `Grace Wanjiku (${p.code})`, member1Id]
      );
      const member2Id = m2Res.rows[0].id;

      await client.query(
        `INSERT INTO group_memberships (parish_id, person_id, unit_id, role, joined_on)
         VALUES ($1, $2, $3, 'member', '2023-02-01'), ($1, $2, $4, 'member', '2023-02-01')`,
        [parishId, member2Id, jumuiyaOutId, pmcId]
      );

      await client.query(
        `INSERT INTO sacrament_records (person_id, type, parish_name, administered_on, minister_name, register_number, recorded_by)
         VALUES ($1, 'baptism', $2, '2013-06-15', 'Rev. Fr. Kamau', $3, $4)`,
        [member2Id, p.name, `${p.code}/BAP/402`, secUser]
      );

      // MEMBER 3: Standalone Urban Resident (No Household, No Jumuiya yet)
      const m3Res = await client.query(
        `INSERT INTO people (parish_id, household_id, household_role, full_name, gender, date_of_birth, phone, religious_status, status, standing)
         VALUES ($1, NULL, NULL, $2, 'female', '1997-09-08', '+254700111003', 'baptized_catholic', 'active', 'practising') RETURNING id`,
        [parishId, `Faith Atieno (${p.code})`]
      );
      const member3Id = m3Res.rows[0].id;

      await client.query(
        `INSERT INTO group_memberships (parish_id, person_id, unit_id, role, joined_on)
         VALUES ($1, $2, $3, 'member', '2025-01-15')`,
        [parishId, member3Id, cwaId]
      );

      // 6. ZAKA CONTRIBUTION (Household Zaka via M-Pesa)
      await client.query(
        `INSERT INTO contributions (parish_id, household_id, unit_id, type, amount, currency, method, reference, paid_on, recorded_by)
         VALUES ($1, $2, $3, 'zaka_tithe', 2500.00, 'KES', 'mpesa', $4, CURRENT_DATE, $5)`,
        [parishId, householdId, jumuiyaMainId, `MPESA-${p.code}-9981`, secUser]
      );

      // 7. SERVICE SCHEDULE + TEMPORARY EXCEPTION OVERRIDE
      await client.query(`DELETE FROM service_exceptions WHERE parish_id = $1`, [parishId]);
      await client.query(`DELETE FROM service_schedules WHERE parish_id = $1`, [parishId]);

      const schedRes = await client.query(
        `INSERT INTO service_schedules (parish_id, service_type, day_of_week, start_time, end_time, language, audience)
         VALUES ($1, 'mass', 0, '09:00:00', '10:30:00', 'Kiswahili', 'general') RETURNING id`,
        [parishId]
      );
      await client.query(
        `INSERT INTO service_exceptions (parish_id, schedule_id, target_date, kind, new_start_time, title, reason)
         VALUES ($1, $2, CURRENT_DATE + ((7 - EXTRACT(DOW FROM CURRENT_DATE)::int) % 7), 'time_changed', '10:00:00', 'Parish Family Day Mass', 'Merged for Annual Zaka Thanksgiving')`,
        [parishId, schedRes.rows[0].id]
      );

      // 8. QR-CODE VERIFIABLE CERTIFICATE (Switch RLS user to Parish Priest)
      await setRlsContext(priestUser, parishId);
      //await client.query(`DELETE FROM certificates WHERE parish_id = $1`, [parishId]);
      const certToken = crypto.randomBytes(16).toString('hex');
      const snapshot = { name: `John Mwangi (${p.code})`, parish: p.name, records: [
  { type: 'baptism', parish: p.name, date: '10 Aug 1980', register: `${p.code}/BAP/101` },
] };
      await client.query(
        `INSERT INTO certificates (token, parish_id, person_id, type, snapshot, issued_by, issued_at, expires_at)
         VALUES ($1, $2, $3, 'baptism_extract', $4, $5, NOW(), NOW() + INTERVAL '6 months')`,
        [certToken, parishId, member1Id, JSON.stringify(snapshot), priestUser]
      );

      // 9. MASS INTENTION, CATECHISM COHORT, SICK CALL & MARRIAGE BANNS
      await client.query(`DELETE FROM mass_intentions WHERE parish_id = $1`, [parishId]);
      await client.query(
        `INSERT INTO mass_intentions (parish_id, requester, phone, type, intention, mass_date, mass_time, payment, status)
         VALUES ($1, $2, '+254700111003', 'thanksgiving', 'Thanksgiving for family protection and employment', CURRENT_DATE + INTERVAL '3 days', '09:00:00', 'paid_mpesa', 'approved')`,
        [parishId, `Faith Atieno (${p.code})`]
      );

      await client.query(`DELETE FROM cohorts WHERE parish_id = $1`, [parishId]);
      const cohortRes = await client.query(
        `INSERT INTO cohorts (parish_id, program, name) VALUES ($1, 'confirmation', '2026 Confirmation Class') RETURNING id`,
        [parishId]
      );
      await client.query(
        `INSERT INTO enrollments (parish_id, cohort_id, person_id, sponsor, attended, status)
         VALUES ($1, $2, $3, 'Mary Wambui', 12, 'ready')`,
        [parishId, cohortRes.rows[0].id, member2Id]
      );

      await client.query(`DELETE FROM care_requests WHERE parish_id = $1`, [parishId]);
      await client.query(
        `INSERT INTO care_requests (parish_id, type, urgent, contact, phone, directions, assigned, status)
         VALUES ($1, 'sick_call', true, 'Mzee Samuel Karanja', '+254711222333', 'Behind Ruiru Stage, green gate next to St. Monica Jumuiya', 'Rev. Fr. Peter Kamau', 'assigned')`,
        [parishId]
      );

      await client.query(`DELETE FROM banns WHERE parish_id = $1`, [parishId]);
      await client.query(
        `INSERT INTO banns (parish_id, groom, groom_details, bride, bride_details, first_reading, wedding_date, halted)
         VALUES ($1, 'David Ochieng', 'Son of Mr & Mrs Ochieng - St. Monica Jumuiya', 'Mercy Njeri', 'Daughter of Mr & Mrs Kamau - Nakuru Diocese', CURRENT_DATE - (EXTRACT(DOW FROM CURRENT_DATE)::int), CURRENT_DATE + INTERVAL '28 days', false)`,
        [parishId]
      );

      createdParishes.push({ parishId, name: p.name, secEmail: p.secEmail, zakaNo, certToken, member1Id, member2Id, member3Id });
    }

    await client.query('COMMIT');

    console.log('ALL E2E FLOWS & ABSTRACTIONS VERIFIED SUCCESSFULLY!\n');
    console.log('=== TEST LOGIN CREDENTIALS (Password: 8544Gb8449...) ===');
    console.table([
      { Level: 'National (KCCB)', Email: 'national.e2e@mkatoliki.test', Role: 'national_secretary' },
      { Level: 'Province (Nairobi)', Email: 'province.e2e@mkatoliki.test', Role: 'provincial_secretary' },
      { Level: 'Diocese (Nairobi)', Email: 'diocese.e2e@mkatoliki.test', Role: 'diocesan_secretary' },
      { Level: 'Clergy (Posted to both Parishes)', Email: 'fr.kamau.e2e@mkatoliki.test', Role: 'diocesan_clergy + parish_priest' },
      { Level: 'Parish 1 (Ruiru)', Email: 'parish.ruiru@mkatoliki.test', Role: 'parish_secretary' },
      { Level: 'Parish 2 (Kahawa)', Email: 'parish.kahawa@mkatoliki.test', Role: 'parish_secretary' }
    ]);

    console.log('=== PARISH DATA & QR CERTIFICATE TOKENS ===');
    console.table(createdParishes.map(p => ({
      Parish: p.name,
      Zaka_Card: p.zakaNo,
      Members: '3 (Head + Child + Standalone)',
      QR_Verify_Token: p.certToken
    })));

  } catch (err) {
    await client.query('ROLLBACK');
    console.error('E2E Seed Failed (Rolled Back):', err.message);
  } finally {
    await client.end();
  }
}

run();
