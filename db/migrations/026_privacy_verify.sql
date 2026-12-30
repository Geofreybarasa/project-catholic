BEGIN;
ALTER TABLE contributions DROP CONSTRAINT contributions_type_check;
ALTER TABLE contributions ADD CONSTRAINT contributions_type_check CHECK (type IN
  ('zaka_tithe','jumuiya_collection','harambee','thanksgiving','building_project','other',
   'diocesan_levy','caritas_lenten','mission_sunday','peters_pence','seminarians','holy_childhood'));

ALTER TABLE users ADD COLUMN clergy_verified_at timestamptz;
UPDATE users SET clergy_verified_at = now() WHERE clergy_title IS NOT NULL AND status = 'active';

-- Above the parish, only money collected to be sent upward is totalled
ALTER FUNCTION institution_rollup(bigint) RENAME TO institution_rollup_all;
REVOKE ALL ON FUNCTION institution_rollup_all(bigint) FROM PUBLIC, app_user;
CREATE FUNCTION institution_rollup(p_root bigint)
RETURNS TABLE (name text, type text, parishes bigint, catholics bigint, catechumens bigint, dormant bigint, sacraments bigint, giving numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.name, r.type, r.parishes, r.catholics, r.catechumens, r.dormant, r.sacraments,
    CASE WHEN (SELECT i.type FROM institutions i WHERE i.id = p_root) = 'parish' THEN r.giving ELSE (
      WITH RECURSIVE t AS (
        SELECT i.id FROM institutions i WHERE i.parent_id = p_root AND i.name = r.name AND i.type = r.type
        UNION ALL SELECT i.id FROM institutions i JOIN t ON i.parent_id = t.id)
      SELECT coalesce(sum(c.amount), 0) FROM contributions c JOIN t ON t.id = c.parish_id
       WHERE c.voided_at IS NULL AND c.paid_on >= date_trunc('year', current_date)
         AND c.type IN ('diocesan_levy','caritas_lenten','mission_sunday','peters_pence','seminarians','holy_childhood')) END
  FROM institution_rollup_all(p_root) r
$$;
REVOKE ALL ON FUNCTION institution_rollup(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION institution_rollup(bigint) TO app_user;
COMMIT;
