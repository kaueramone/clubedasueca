-- Preserve PostgREST argument names, defaults, OIDs and all existing RLS dependencies.
-- The elevated routines live outside the exposed API schemas. Only the authenticated
-- caller and (where previously allowed) the backend may reach their exact signatures.
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;

DO $isolate$
DECLARE
  signatures text[] := ARRAY[
    'admin_apply_bonus(uuid,uuid)',
    'admin_participation_controls()',
    'append_support_message(uuid,text)',
    'confirm_demo_eligibility(text,boolean)',
    'create_support_ticket(text,text)',
    'get_participation_controls()',
    'get_table_state(uuid)',
    'is_admin()',
    'is_game_participant(uuid,uuid)',
    'is_game_waiting(uuid)',
    'pay_affiliate(uuid,numeric,uuid)',
    'process_cancel_game(uuid,uuid)',
    'process_create_game(uuid,numeric)',
    'process_deposit(uuid,numeric)',
    'process_join_game(uuid,uuid,text)',
    'process_leave_game(uuid,uuid)',
    'process_turn_timeout(uuid)',
    'process_withdrawal(uuid,numeric,text)',
    'record_banner_click(uuid)',
    'redeem_promo_code(uuid,text)',
    'register_affiliate_referral(uuid,text)',
    'resolve_support_ticket(uuid)',
    'self_exclude_demo(integer)',
    'send_game_message(uuid,text,uuid)',
    'set_support_ticket_status(uuid,text)',
    'touch_last_seen()',
    'update_affiliate_status_admin(uuid,text,uuid)',
    'write_community_knowledge(text,text,text,text,integer)'
  ];
  sig text;
  src record;
  impl text;
  prefix text;
  binding text;
  target oid;
  was_service boolean;
BEGIN
  IF has_schema_privilege('anon','dashboard_internal','USAGE')
     OR has_schema_privilege('authenticated','dashboard_internal','CREATE')
     OR has_schema_privilege('authenticated','public','CREATE')
     OR NOT has_schema_privilege('authenticated','dashboard_internal','USAGE')
     OR NOT has_schema_privilege('service_role','dashboard_internal','USAGE') THEN
    RAISE EXCEPTION 'Unexpected schema privileges';
  END IF;
  IF to_regclass('public.profile_identity_documents') IS NOT NULL THEN
    signatures := array_append(signatures, 'identity_credit_status()');
  END IF;
  FOREACH sig IN ARRAY signatures LOOP
    SELECT p.*, pg_get_functiondef(p.oid) AS ddl INTO STRICT src
      FROM pg_proc p WHERE oid=('public.'||sig)::regprocedure;
    IF NOT src.prosecdef OR src.proowner<>current_user::regrole OR src.prokind<>'f'
       OR src.provolatile NOT IN ('s','v') OR src.proisstrict OR src.provariadic<>0
       OR src.proconfig IS NULL
       OR NOT has_function_privilege('authenticated',src.oid,'execute')
       OR has_function_privilege('anon',src.oid,'execute') THEN
      RAISE EXCEPTION 'Unexpected public contract for %',sig;
    END IF;
    was_service := has_function_privilege('service_role',src.oid,'execute');
    prefix := format('CREATE OR REPLACE FUNCTION public.%I(',src.proname);
    IF NOT starts_with(src.ddl,prefix) THEN RAISE EXCEPTION 'Unexpected DDL for %',sig; END IF;
    -- CREATE (never OR REPLACE) rejects collisions. Copy only the reviewed function,
    -- leaving schema references inside its body and its fixed search_path intact.
    impl := format('CREATE FUNCTION dashboard_internal.%I(',src.proname)
         || substr(src.ddl,length(prefix)+1);
    EXECUTE impl;
    target := ('dashboard_internal.'||sig)::regprocedure;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',target::regprocedure);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target::regprocedure);
    IF was_service THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',target::regprocedure);
    END IF;

    SELECT coalesce(string_agg('$'||n, ', ' ORDER BY n),'') INTO binding
      FROM generate_series(1,src.pronargs) n;
    -- BEGIN ATOMIC parses at DDL time. PostgreSQL records a dependency on the
    -- implementation and refuses an accidental drop while its API still exists.
    EXECUTE format(
      'CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE sql %s
       SECURITY INVOKER SET search_path = '''' BEGIN ATOMIC SELECT %sdashboard_internal.%I(%s); END',
       src.proname,pg_get_function_arguments(src.oid),pg_get_function_result(src.oid),
       CASE WHEN src.provolatile='s' THEN 'STABLE' ELSE 'VOLATILE' END,
       CASE WHEN src.proretset THEN '* FROM ' ELSE '' END,src.proname,binding);

    IF NOT EXISTS (
      SELECT FROM pg_proc api JOIN pg_proc core ON core.oid=target
      JOIN pg_depend d ON d.objid=api.oid AND d.refobjid=core.oid
        AND d.classid='pg_proc'::regclass AND d.refclassid='pg_proc'::regclass
      WHERE api.oid=src.oid AND NOT api.prosecdef AND core.prosecdef
        AND api.proacl IS NOT DISTINCT FROM src.proacl AND core.prosrc=src.prosrc
        AND core.proconfig=src.proconfig AND core.proowner=src.proowner
        AND pg_get_function_arguments(api.oid)=pg_get_function_arguments(core.oid)
        AND pg_get_function_result(api.oid)=pg_get_function_result(core.oid)
        AND NOT has_function_privilege('anon',target,'execute')
        AND has_function_privilege('service_role',target,'execute')=was_service
        AND has_function_privilege('authenticated',target,'execute')
    ) THEN RAISE EXCEPTION 'Role or contract mismatch for %',sig; END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
    AND prosecdef AND (has_function_privilege('authenticated',oid,'execute')
                    OR has_function_privilege('anon',oid,'execute'))) THEN
    RAISE EXCEPTION 'Unexpected exposed definer function';
  END IF;
END $isolate$;

-- Explicit denial also protects these records if someone later grants table access.
CREATE POLICY deny_browser_participation ON private.participation_controls
  AS RESTRICTIVE FOR ALL TO anon,authenticated USING(false) WITH CHECK(false);
CREATE POLICY deny_browser_offers ON private.table_offers
  AS RESTRICTIVE FOR ALL TO anon,authenticated USING(false) WITH CHECK(false);
NOTIFY pgrst, 'reload schema';
