-- Leitura de catálogo. Não consulta contas, mensagens, cartas ou credenciais.
with routes as (
  select a.proname,a.oid, a.proargtypes, a.proowner, a.prosecdef, a.provolatile, a.prosqlbody,
         a.proacl,c.oid core, c.proowner internal_owner, c.prosecdef elevated,c.provolatile internal_volatility
  from pg_proc a join pg_proc c on c.proname=a.proname and c.proargtypes=a.proargtypes and c.pronamespace='dashboard_internal'::regnamespace
  where a.pronamespace='public'::regnamespace and a.prosqlbody is not null
)
select count(*)::int as pairs, count(*) filter(where not prosecdef and elevated and proowner=internal_owner
      and provolatile=internal_volatility and pg_get_function_arguments(oid)=pg_get_function_arguments(core)
      and pg_get_function_result(oid)=pg_get_function_result(core)
      and has_function_privilege('authenticated',oid,'execute') and has_function_privilege('authenticated',core,'execute')
      and not has_function_privilege('anon',oid,'execute') and not has_function_privilege('anon',core,'execute')
      and has_function_privilege('service_role',oid,'execute')=has_function_privilege('service_role',core,'execute')
      and exists(select from pg_depend d where d.classid='pg_proc'::regclass and d.objid=routes.oid
        and d.refclassid='pg_proc'::regclass and d.refobjid=routes.core))::int as verified,
      (select count(*)::int from pg_proc where pronamespace='public'::regnamespace and prosecdef and
      (has_function_privilege('authenticated',oid,'execute') or has_function_privilege('anon',oid,'execute'))) as elevated_public,
      (select count(*)::int from pg_policies where schemaname='private' and policyname in ('deny_browser_participation','deny_browser_offers') and permissive='RESTRICTIVE' and qual='false' and with_check='false') as blocked_policies,
      (select count(*)::int from pg_depend d join pg_proc p on p.oid=d.refobjid and p.pronamespace='public'::regnamespace where d.classid='pg_policy'::regclass and d.refclassid='pg_proc'::regclass and p.proname in ('is_admin','is_game_waiting','is_game_participant')) as dependencies
 from routes;
