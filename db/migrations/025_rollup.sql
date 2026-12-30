BEGIN;
-- Totals only, never names, and only for someone holding a role at that institution
CREATE FUNCTION institution_rollup(p_root bigint)
RETURNS TABLE (name text, type text, parishes bigint, catholics bigint, catechumens bigint, dormant bigint, sacraments bigint, giving numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE tree AS (
    SELECT i.id AS top, i.id AS node FROM institutions i
     WHERE (i.parent_id = p_root OR (i.id = p_root AND i.type = 'parish')) AND i.type <> 'deanery'
    UNION ALL
    SELECT t.top, i.id FROM institutions i JOIN tree t ON i.parent_id = t.node
  ), places AS (
    SELECT t.top, i.id FROM tree t JOIN institutions i ON i.id = t.node AND i.type = 'parish'
  )
  SELECT i.name, i.type,
    (SELECT count(*) FROM places x WHERE x.top = i.id),
    (SELECT count(*) FROM people p JOIN places x ON x.id = p.parish_id WHERE x.top = i.id AND p.religious_status = 'baptized_catholic' AND p.status IN ('active','inactive')),
    (SELECT count(*) FROM people p JOIN places x ON x.id = p.parish_id WHERE x.top = i.id AND p.religious_status = 'catechumen' AND p.status = 'active'),
    (SELECT count(*) FROM people p JOIN places x ON x.id = p.parish_id WHERE x.top = i.id AND p.status = 'inactive'),
    (SELECT count(*) FROM sacrament_records s JOIN people p ON p.id = s.person_id JOIN places x ON x.id = p.parish_id
      WHERE x.top = i.id AND s.administered_on >= date_trunc('year', current_date)),
    (SELECT coalesce(sum(c.amount), 0) FROM contributions c JOIN places x ON x.id = c.parish_id
      WHERE x.top = i.id AND c.voided_at IS NULL AND c.paid_on >= date_trunc('year', current_date))
  FROM institutions i
  WHERE i.id IN (SELECT top FROM tree)
    AND EXISTS (SELECT 1 FROM role_assignments a WHERE a.user_id = me() AND a.institution_id = p_root
                AND (a.ends_at IS NULL OR a.ends_at > now()))
  ORDER BY i.name
$$;
REVOKE ALL ON FUNCTION institution_rollup(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION institution_rollup(bigint) TO app_user;
COMMIT;
