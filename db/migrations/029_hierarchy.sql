BEGIN;
-- A person may explore an institution they hold a role at, or anything below it
CREATE FUNCTION may_explore(p_node bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE up(id) AS (
    SELECT p_node UNION
    SELECT x.above FROM up JOIN institutions i ON i.id = up.id
      CROSS JOIN LATERAL (VALUES (i.parent_id), (i.deanery_id)) AS x(above) WHERE x.above IS NOT NULL)
  SELECT EXISTS (SELECT 1 FROM role_assignments a JOIN roles r ON r.id = a.role_id
    WHERE a.user_id = me() AND a.unit_id IS NULL AND a.institution_id IN (SELECT id FROM up)
      AND r.name <> 'diocesan_clergy' AND (a.ends_at IS NULL OR a.ends_at > now()))
$$;
CREATE FUNCTION parishes_under(p_node bigint) RETURNS SETOF bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE t(id) AS (
    SELECT p_node UNION
    SELECT i.id FROM institutions i JOIN t ON i.parent_id = t.id OR i.deanery_id = t.id)
  SELECT i.id FROM institutions i JOIN t ON t.id = i.id WHERE i.type = 'parish'
$$;

-- One level at a time: names and totals only, never a lay person's name or any money
CREATE FUNCTION hierarchy_children(p_node bigint, p_unit bigint)
RETURNS TABLE (id bigint, unit boolean, name text, type text, parishes bigint, communities bigint, members bigint, priest text, has_children boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT i.id, false, i.name, i.type,
    (SELECT count(*) FROM parishes_under(i.id)),
    (SELECT count(*) FROM parish_units u WHERE u.parish_id IN (SELECT parishes_under(i.id)) AND u.type IN ('outstation','jumuiya')),
    (SELECT count(*) FROM people p WHERE p.parish_id IN (SELECT parishes_under(i.id))
       AND p.religious_status = 'baptized_catholic' AND p.status IN ('active','inactive')),
    (SELECT concat_ws(' ', u.clergy_title, u.full_name) FROM role_assignments a JOIN roles r ON r.id = a.role_id JOIN users u ON u.id = a.user_id
       WHERE a.institution_id = i.id AND r.name = 'parish_priest' AND a.ends_at IS NULL LIMIT 1),
    CASE WHEN i.type = 'parish' THEN EXISTS (SELECT 1 FROM parish_units u WHERE u.parish_id = i.id)
         ELSE EXISTS (SELECT 1 FROM institutions c WHERE c.parent_id = i.id OR c.deanery_id = i.id) END
  FROM institutions i, institutions n
  WHERE n.id = p_node AND p_unit IS NULL AND may_explore(p_node) AND CASE n.type
      WHEN 'deanery' THEN i.deanery_id = n.id
      WHEN 'diocese' THEN i.parent_id = n.id AND i.deanery_id IS NULL
      ELSE i.parent_id = n.id END
  UNION ALL
  SELECT u.id, true, u.name, u.type, 0,
    (SELECT count(*) FROM parish_units c WHERE c.outstation_id = u.id AND c.type = 'jumuiya'),
    CASE WHEN u.type = 'outstation' THEN (SELECT count(*) FROM people p WHERE p.outstation_id = u.id AND p.status IN ('active','inactive'))
         ELSE (SELECT count(*) FROM group_memberships g WHERE g.unit_id = u.id AND g.left_on IS NULL) END,
    NULL, EXISTS (SELECT 1 FROM parish_units c WHERE c.outstation_id = u.id)
  FROM parish_units u
  WHERE u.parish_id = p_node AND may_explore(p_node) AND u.outstation_id IS NOT DISTINCT FROM p_unit
  ORDER BY 2, 4, 3
$$;

CREATE FUNCTION hierarchy_search(p_root bigint, p_like text) RETURNS TABLE (name text, type text, within text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH RECURSIVE t(id) AS (
    SELECT p_root UNION SELECT i.id FROM institutions i JOIN t ON i.parent_id = t.id OR i.deanery_id = t.id)
  SELECT * FROM (
    SELECT i.name, i.type, p.name FROM institutions i JOIN t ON t.id = i.id LEFT JOIN institutions p ON p.id = i.parent_id
     WHERE i.name ILIKE p_like
    UNION ALL
    SELECT u.name, u.type, i.name FROM parish_units u JOIN t ON t.id = u.parish_id JOIN institutions i ON i.id = u.parish_id
     WHERE u.name ILIKE p_like) f
  WHERE may_explore(p_root) LIMIT 30
$$;
REVOKE ALL ON FUNCTION may_explore(bigint), parishes_under(bigint), hierarchy_children(bigint, bigint), hierarchy_search(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION may_explore(bigint), hierarchy_children(bigint, bigint), hierarchy_search(bigint, text) TO app_user;
COMMIT;
