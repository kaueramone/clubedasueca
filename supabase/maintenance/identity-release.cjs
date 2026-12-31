// Compose the five tested increments as ONE Supabase migration.
// Execute inside a transaction. No credentials, project reference or network access.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {candidateNames}=require('../../tests/database-schema.cjs')
const name='player_protection_identity_and_integrity'
const read=file=>fs.readFileSync(path.resolve(__dirname,file),'utf8').replaceAll('\r\n','\n')
const evidence=JSON.parse(read('../../docs/gli/evidencias/identidade/reconciliacao.json'))
const api=[
  'get_player_limits()','set_player_limit(text,numeric,integer)',
  'admin_game_interruptions(uuid,integer)','my_game_interruptions(integer)',
  'review_game_interruption(uuid,text,integer,timestamptz,text,uuid)',
  'fair_play_report(date,integer,text,jsonb)','review_identity_document(uuid,uuid,text)'
]
const gate=`SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='25s';
LOCK TABLE public.games IN SHARE ROW EXCLUSIVE MODE NOWAIT;
DO $gate$
BEGIN
  IF to_regclass('private.player_limits') IS NOT NULL
    OR to_regprocedure('public.review_identity_document(uuid,uuid,text)') IS NOT NULL
    OR NOT EXISTS(SELECT FROM private.app_config WHERE singleton AND mode='beta' FOR SHARE)
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='dashboard_internal.is_admin()'::regprocedure
      AND prosecdef AND prosrc LIKE '%aal2%')
    OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='dashboard_internal.process_deposit(uuid,numeric)'::regprocedure
      AND prosecdef AND prosrc LIKE '%identity_credit_error%') THEN
    RAISE EXCEPTION 'Unexpected baseline or repeat release';
  END IF;
  IF EXISTS(SELECT FROM public.games WHERE status IN ('waiting','playing')) THEN
    RAISE EXCEPTION 'Open tables, release cancelled';
  END IF;
  IF NOT EXISTS(SELECT FROM storage.buckets WHERE id='identity-documents' AND public IS FALSE
        AND file_size_limit=2097152 AND allowed_mime_types=ARRAY['image/jpeg']::text[])
    OR NOT has_table_privilege(current_user,'storage.objects','SELECT')
    OR NOT has_function_privilege('service_role','public.claim_identity_extraction(uuid)','EXECUTE')
    OR NOT has_schema_privilege('service_role','private','USAGE')
    OR EXISTS(SELECT FROM public.profile_identity_documents d WHERE
      d.front_path IS DISTINCT FROM d.user_id::text||'/'||d.revision::text||'/front.jpg'
      OR (d.back_path IS NOT NULL AND d.back_path<>d.user_id::text||'/'||d.revision::text||'/back.jpg')) THEN
    RAISE EXCEPTION 'Review document storage before release';
  END IF;
END $gate$;`
const check=`DO $verify$
DECLARE sig text; api oid; impl oid; passed integer;
BEGIN
  FOREACH sig IN ARRAY ARRAY[${api.map(s=>"'"+s+"'").join(',')}] LOOP
    api:=('public.'||sig)::regprocedure;
    impl:=('dashboard_internal.'||sig)::regprocedure;
    IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=api AND NOT prosecdef)
      OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=impl AND prosecdef AND proconfig IS NOT NULL)
      OR NOT has_function_privilege('authenticated',api,'EXECUTE')
      OR NOT has_function_privilege('authenticated',impl,'EXECUTE')
      OR has_function_privilege('anon',api,'EXECUTE') OR has_function_privilege('anon',impl,'EXECUTE')
      OR has_function_privilege('service_role',api,'EXECUTE') OR has_function_privilege('service_role',impl,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected rights for %',sig;
    END IF;
  END LOOP;
  IF EXISTS(SELECT FROM public.games WHERE suspended_at IS NOT NULL OR suspension_revision<>0)
    OR EXISTS(SELECT FROM public.profile_identity_documents WHERE review_status<>'pending')
    OR NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='public.game_players'::regclass
      AND tgfoid='private.authorize_seat()'::regprocedure AND tgenabled IN ('O','A'))
    OR EXISTS(SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosecdef AND
      (has_function_privilege('anon',oid,'EXECUTE') OR has_function_privilege('authenticated',oid,'EXECUTE')))
    THEN RAISE EXCEPTION 'Admission or isolation check failed'; END IF;
  WITH checks AS (
${read('../../docs/gli/preflight.sql').trim().replace(/;$/,'')}
  ) SELECT count(*) INTO passed FROM checks WHERE CASE control
    WHEN 'publicação de eventos' THEN state='chat_messages, game_messages, game_players, games, global_messages, profiles, table_invites, wallets'
    WHEN 'variante de identidade' THEN state='confirmar integração documental'
    ELSE state LIKE '%presente%' END;
  IF passed<>27 THEN RAISE EXCEPTION 'Pre-existing checks failed (%)',passed; END IF;
END $verify$;
NOTIFY pgrst,'reload schema';`
function compose(){
  assert.deepEqual(candidateNames,evidence.migrationFiles)
  const hash=createHash('sha256')
  const sources=candidateNames.map(id=>{
    const body=read('../migrations/'+id+'.sql')
    hash.update(body)
    const outer=body.match(/^(?:BEGIN|COMMIT|ROLLBACK);[ \t]*$/gmi)??[]
    assert.deepEqual(outer,id.endsWith('_identity_admission')?['BEGIN;','COMMIT;']:[])
    return '-- '+id+'\n'+body.replace(/^(?:BEGIN|COMMIT);$/gm,'').trim()
  })
  assert.equal(hash.digest('hex'),evidence.sqlSha256)
  return [gate,...sources,check,''].join('\n\n')
}
module.exports={compose,name,api}
if(require.main===module)process.stdout.write(compose())
