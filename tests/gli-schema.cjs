// Build two independent local databases. Never connect to a caller URL or read production.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const {withIsolatedPostgres} = require('./isolated-postgres.cjs')
const {installCurrentMigrations} = require('./database-schema.cjs')
const {restoreExtras} = require('./gli-schema-extra.cjs')
const {after,through,compose} = require('../supabase/maintenance/participation-release.cjs')
const root=path.resolve(__dirname,'..')
const read=name=>fs.readFileSync(path.join(root,'docs/gli',name),'utf8').replaceAll('\r\n','\n')
const json=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
const fingerprint=source=>createHash('sha256').update(source).digest('hex')
const query=read('esquema.sql')
const identifiers=read('esquema-nomes.sql')
const migrationCheck=read('esquema-migracoes.sql')
const auxiliary={'--names':identifiers,'--details':read('esquema-detalhe.sql'),
  '--variants':read('esquema-variacoes.sql'),'--policies':read('esquema-politicas.sql')}
const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,encoding:'utf8'}).trim()
const snapshot=(sql,text=query)=>sql.begin('isolation level repeatable read read only',async tx=>
  Array.from(await tx.unsafe(text)))
let step='setup'
function compare(reference,observed) {
  assert(Array.isArray(observed) && reference.length===observed.length)
  return reference.map(row=>{
    const [target,...extra]=observed.filter(item=>item.section===row.section)
    assert(target && !extra.length && Number.isSafeInteger(target.objects) && target.objects>=0)
    assert(typeof target.sha256==='string' && /^[a-f0-9]{64}$/.test(target.sha256))
    return {section:row.section,local:row.objects,observed:target.objects,observedSha256:target.sha256,
      equal:target.objects===row.objects && target.sha256===row.sha256}
  })
}
// A diagnostic export is never sent to the database. Only counts from known
// categories leave this function, never object names, functions or role lists.
async function diagnostics(sql,directory,report) {
  const load=label=>json(path.join(directory,'esquema-'+label+'-alojado.json'))
  const counts=Object.fromEntries(report.map(row=>[row.section,row.objects]))
  const results={}
  for(const [label,mode,kind,section] of [
    ['detalhe','--details','routine_grants','routine_grants'],
    ['politicas','--policies','policies','policies'],
    ['variacoes','--variants','routine','routine_bodies'],
    ['variacoes','--variants','trigger','triggers'],
    ['variacoes','--variants','flags','relations']
  ]) {
    const listed=rows=>rows.find(row=>row.kind===kind).items
    const local=listed(await snapshot(sql,auxiliary[mode]))
    const observed=listed(load(label))
    const keys=Object.keys(local)
    // The short diagnostic labels use argument count. Reject overloaded
    // signatures with the same arity instead of silently merging entries.
    assert(keys.length===counts[section] && Object.keys(observed).length===keys.length)
    assert(keys.every(key=>Object.hasOwn(observed,key)))
    const differences=keys.filter(key=>JSON.stringify(local[key])!==JSON.stringify(observed[key])).length
    results[section]={examined:keys.length,differences}
    if(kind==='routine_grants') {
      for (const [i,name] of ['definer','anon','authenticated','service_role'].entries()) {
        assert(keys.every(k=>Array.isArray(observed[k]) && observed[k].length===4 && typeof observed[k][i]==='boolean'))
        results[section][name]={
          localOnly:keys.filter(k=>local[k][i]&&!observed[k][i]).length,
          observedOnly:keys.filter(k=>!local[k][i]&&observed[k][i]).length
        }
      }
    }
    if(kind==='trigger') {
      const bot='public.global_messages.global_chat_bot'
      results[section].webhookDisabledLocallyEnabledInExport=local[bot]?.[0]==='D' && observed[bot]?.[0]==='O'
    }
  }
  const [history]=load('migracoes')
  const expected={identity_entries:3,identity_names:3,security_entries:1,mfa_entries:1,
    release_entries:1,isolation_entries:1,later_entries:0,grouped_release_in_order:true}
  assert(Number.isSafeInteger(history.recorded) && history.recorded>=0)
  results.history={recorded:history.recorded,expectedMarkersAndOrder:Object.entries(expected).every(([k,v])=>history[k]===v)}
  return results
}
async function exerciseHistory(sql) {
  // Only for the native fixture. The hosted check never needs CREATE, INSERT or UPDATE.
  await sql.unsafe(`CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY, name text);
    INSERT INTO supabase_migrations.schema_migrations VALUES
      ('20261013074321','profile_identity_documents'),('20261013082110','gemini_identity_extraction'),
      ('20261013093827','document_credit_eligibility'),('20261027220053','security_review'),
      ('20261027221119','admin_mfa'),('20261230000001','participation_multiplayer_and_support'),
      ('20261230102254','isolate_authenticated_routines')`).simple()
  const [clean]=await snapshot(sql,migrationCheck)
  assert.deepEqual(clean,{recorded:7,identity_entries:3,identity_names:3,security_entries:1,mfa_entries:1,
    release_entries:1,isolation_entries:1,later_entries:0,grouped_release_in_order:true})
  await sql`UPDATE supabase_migrations.schema_migrations SET version='20261231000000'
    WHERE name='participation_multiplayer_and_support'`
  const [drift]=await snapshot(sql,migrationCheck)
  assert(!drift.grouped_release_in_order && drift.later_entries===1)
}
async function changes(sql,baseline) {
  const expected=['relations','policies','routine_grants','indexes','triggers','columns','realtime']
  const rollback=new Error('end isolated negative test')
  let detected
  await assert.rejects(sql.begin(async tx=>{
    await tx.unsafe(`ALTER TABLE public.games FORCE ROW LEVEL SECURITY;
      CREATE POLICY gli_fixture_no_rows ON public.games AS RESTRICTIVE FOR SELECT TO authenticated USING(false);
      REVOKE EXECUTE ON FUNCTION public.is_admin() FROM authenticated;
      CREATE INDEX gli_fixture_status ON public.games(status);
      ALTER TABLE public.games DISABLE TRIGGER USER;
      ALTER TABLE public.games ADD COLUMN gli_fixture_only text;
      ALTER PUBLICATION supabase_realtime DROP TABLE public.games`).simple()
    detected=compare(baseline,Array.from(await tx.unsafe(query))).filter(r=>!r.equal).map(r=>r.section)
    for (const name of expected) assert(detected.includes(name),name)
    throw rollback
  }),error=>error===rollback)
  assert.deepEqual(await snapshot(sql),baseline)
  return detected
}
async function run() {
  const [mode,observed,details]=process.argv.slice(2)
  assert(!mode || (Object.hasOwn(auxiliary,mode) && !observed) ||
    (mode==='--compare' && observed && (!details || details==='--diagnostics')))
  const inputs=['src/lib/supabase/schema.sql','supabase/admin_schema.sql','supabase/storage_setup.sql',
    'supabase/migrations','tests/fixtures/identity','tests/database-schema.cjs','tests/isolated-postgres.cjs',
    'supabase/maintenance/participation-release.cjs','docs/gli/preflight-participation.sql']
  const revision=git('rev-parse','HEAD')
  git('diff','--quiet',revision,'--',...inputs)
  const isolated=fn=>withIsolatedPostgres(fn,{identity:true,max:2})
  if(Object.hasOwn(auxiliary,mode))return isolated(async sql=>{
    await restoreExtras(sql)
    return snapshot(sql,auxiliary[mode])
  })
  step='individual'
  const base=await isolated(async sql=>{
    const [{version}]=await sql`select current_setting('server_version') version`
    const before=await snapshot(sql)
    await restoreExtras(sql)
    const report=await snapshot(sql)
    assert(report.length===16 && report.every(row=>row.objects>0))
    const names=await snapshot(sql,identifiers)
    assert(names.length>=5)
    step='diagnostics'
    const summary=details?await diagnostics(sql,path.dirname(observed),report):undefined
    step='migration-markers'
    await exerciseHistory(sql)
    step='drift-and-rollback'
    const driftDetected=await changes(sql,report)
    return {version,report,driftDetected,diagnostics:summary,
      baselineCounts:Object.fromEntries(before.map(r=>[r.section,r.objects]))}
  })
  step='grouped'
  const release=await compose()
  const applied=[]
  const grouped=await withIsolatedPostgres(async sql=>{
    await sql.begin(tx=>tx.unsafe(release).simple())
    await installCurrentMigrations(text=>sql.begin(tx=>tx.unsafe(text).simple()),{
      after:through,onApplied:name=>applied.push(name),
    })
    await restoreExtras(sql)
    return snapshot(sql)
  },{identity:true,max:2,through:after})
  const mismatch=compare(base.report,grouped).filter(r=>!r.equal)
  assert.equal(mismatch.length,0,mismatch.map(r=>r.section).join(','))
  git('diff','--quiet',revision,'--',...inputs)
  const result={target:'isolated-native-postgres',measuredAt:new Date().toISOString(),revision,
    inputTreeSha256:fingerprint(git('ls-tree','-r',revision,'--',...inputs)),
    fixtureSha256:fingerprint(fs.readFileSync(require.resolve('./gli-schema-extra.cjs'),'utf8').replaceAll('\r\n','\n')),
    runnerSha256:fingerprint(fs.readFileSync(__filename,'utf8').replaceAll('\r\n','\n')),
    querySha256:fingerprint(query),groupedReleaseSha256:fingerprint(release),through,applied,
    individualAndGroupedEqual:true,negativeMigrationOrderDetected:true,rollbackVerified:true,...base}
  if(mode==='--compare') {
    step='compare'
    result.comparison=compare(base.report,json(observed))
    result.matchingSections=result.comparison.filter(row=>row.equal).length
    result.parity=result.matchingSections===base.report.length &&
      (!details || (base.diagnostics.history.expectedMarkersAndOrder &&
        Object.values(base.diagnostics).every(group=>!group.differences)))
    if(!result.parity)process.exitCode=2
  }
  return result
}
run().then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{
  console.error(JSON.stringify({step,error:error.code??error.name}))
  process.exitCode=1
})
