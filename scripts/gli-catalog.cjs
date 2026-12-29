// Fingerprints of the isolated application catalogue, never rows, SQL bodies,
// grants to individual users, connection details, secrets or provider settings.
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const { connect } = require('../tests/local-supabase.cjs')
const hash = data => createHash('sha256').update(data).digest('hex')

async function snapshot(tx) {
  await tx`set local search_path = pg_catalog`
  const schemas = ['dashboard_internal','private','public']
  const [{version}] = await tx`select current_setting('server_version') version`
  const routines = await tx`select p.oid::regprocedure::text as signature,
      p.prosecdef as definer, pg_get_functiondef(p.oid) code,
      has_function_privilege('anon',p.oid,'execute') anon,
      has_function_privilege('authenticated',p.oid,'execute') authenticated,
      has_function_privilege('service_role',p.oid,'execute') service
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname=any(${schemas}::text[]) and p.prokind='f'
      and not exists(select from pg_depend d where d.classid='pg_proc'::regclass
        and d.objid=p.oid and d.deptype='e')
    order by p.oid::regprocedure::text collate "C"`
  const functions = routines.map(({code,...meta})=>({...meta,sha256:hash(code)}))
  assert(functions.some(f=>f.signature==='public.process_play_card(uuid,text,uuid,timestamp with time zone)'
    && f.authenticated && !f.anon))
  assert(functions.some(f=>f.signature==='public.process_play_card(uuid,text,uuid)' && !f.authenticated && !f.anon))
  const objects = await tx`with app as (
    select c.oid, c.oid::regclass::text relation, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname=any(${schemas}::text[]) and c.relkind in ('r','p','v','m')
  ), parts as (
    select 'relation' kind, relation, '' item, jsonb_build_array(relrowsecurity,relforcerowsecurity,
      has_table_privilege('anon',oid,'select'), has_table_privilege('authenticated',oid,'select'),
      has_table_privilege('authenticated',oid,'insert'),has_table_privilege('authenticated',oid,'update'),
      has_table_privilege('authenticated',oid,'delete'),pg_get_viewdef(oid))::text body from app
    union all
    select 'column',relation,a.attname::text,jsonb_build_array(a.attnum,format_type(a.atttypid,a.atttypmod),
      a.attnotnull,pg_get_expr(d.adbin,d.adrelid))::text from app
      join pg_attribute a on a.attrelid=app.oid and a.attnum>0 and not a.attisdropped
      left join pg_attrdef d on d.adrelid=app.oid and d.adnum=a.attnum
    union all
    select 'policy',relation,p.polname::text,jsonb_build_array(p.polpermissive,p.polcmd,
      (select jsonb_agg(case when roleid=0 then 'public' else pg_get_userbyid(roleid) end order by case when roleid=0 then 'public' else pg_get_userbyid(roleid) end)
        from unnest(p.polroles) roleid),pg_get_expr(p.polqual,p.polrelid),
        pg_get_expr(p.polwithcheck,p.polrelid))::text from app join pg_policy p on p.polrelid=app.oid
    union all
    select 'trigger',relation,t.tgname::text,t.tgenabled::text||pg_get_triggerdef(t.oid)
      from app join pg_trigger t on t.tgrelid=app.oid and not t.tgisinternal
    union all
    select 'constraint',relation,k.conname::text,pg_get_constraintdef(k.oid)
      from app join pg_constraint k on k.conrelid=app.oid
    union all
    select 'index',relation,i.indexrelid::regclass::text,pg_get_indexdef(i.indexrelid)
      from app join pg_index i on i.indrelid=app.oid
    union all
    select 'event',schemaname||'.'||tablename,pubname::text,coalesce(rowfilter,'')||attnames::text
      from pg_publication_tables where pubname='supabase_realtime' and schemaname=any(${schemas}::text[])
  ) select * from parts order by kind collate "C",relation collate "C",item collate "C"`
  const groups = {}
  for(const [kind,rows] of Object.entries(Object.groupBy(objects,r=>r.kind))) {
    groups[kind]={count:rows.length,sha256:hash(JSON.stringify(rows))}
  }
  assert(groups.policy.count>0 && groups.trigger.count>0 && groups.event.count>=8)
  const catalogue = {version,schemas,functions,groups}
  return {measuredAt:new Date().toISOString(),target:'isolated-local-supabase',
    catalogueSha256:hash(JSON.stringify(catalogue)),...catalogue}
}
async function run() {
  const {sql} = connect()
  try {
    const report=await sql.begin('isolation level repeatable read read only',snapshot)
    console.log(JSON.stringify(report,null,2))
  } finally { await sql.end({timeout:5}) }
}
run().catch(e=>{ console.error('Local catalogue check failed',e.code??e.name); process.exitCode=1 })
