// Only for disposable native PostgreSQL. Reconstruct historical structures
// missing from the game fixture without scheduling tasks or enabling webhooks.
'use strict'
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const source=name=>fs.readFileSync(path.join(__dirname,'..','supabase/migrations',name+'.sql'),'utf8').replaceAll('\r\n','\n')
function definition(file,signature) {
  const text=source(file)
  const prefix='CREATE OR REPLACE FUNCTION '+signature+'('
  const begin=text.indexOf(prefix)
  const end=text.indexOf('\n$$;',begin)
  assert(begin>=0 && end>begin && text.indexOf(prefix,begin+1)===-1)
  const part=text.slice(begin,end+4)
  assert.match(part,/\nLANGUAGE plpgsql\nSECURITY DEFINER\n/i)
  assert.doesNotMatch(part,/cron\.schedule|CREATE EXTENSION|vault\.create_secret/i)
  return part
}
async function restoreExtras(sql) {
  assert([].concat(sql.options.host).every(host=>host==='127.0.0.1'))
  await sql.begin(async tx=>{
    const [{clean}]=await tx`select to_regnamespace('cron') is null and to_regnamespace('net') is null
      and to_regnamespace('vault') is null and current_setting('application_name')='sueca-local-test'
      and not exists(select from auth.users) and not exists(select from public.games) as clean`
    assert(clean)
    const exec=statement=>tx.unsafe(statement).simple()
    // Historical 050_cms.sql at 3bbd252, before 3e73cd6. As for blog_posts,
    // 108 retains the original predicate and adds is_admin(). Security review
    // subsequently limits this policy to authenticated.
    await exec(`CREATE TABLE public.pages (
      id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
      slug text UNIQUE NOT NULL, title text NOT NULL, content text NOT NULL,
      is_published boolean DEFAULT false, author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
    );
    CREATE INDEX idx_pages_slug ON public.pages(slug);
    ALTER TABLE public.pages ENABLE ROW LEVEL SECURITY;
    CREATE POLICY "Public can view published pages" ON public.pages FOR SELECT USING (is_published=true);
    CREATE POLICY "Admins can manage pages" ON public.pages FOR ALL TO authenticated
      USING ((auth.uid() IN (SELECT id FROM public.profiles WHERE role = 'admin')) AND public.is_admin());`)
    await exec(source('089_banner_mobile_url'))
    // Historical SELECT policies observed in the hosted catalogue on 2026-12-30.
    // Retain every original migration policy. Exclusively for parity, never deployment.
    await exec(`CREATE POLICY gp_select_own ON public.game_players FOR SELECT TO authenticated
      USING (user_id=auth.uid());
      CREATE POLICY moves_select_participant ON public.game_moves FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.game_players gp WHERE gp.game_id=game_moves.game_id AND gp.user_id=auth.uid()));
      CREATE POLICY games_select_participant ON public.games FOR SELECT TO authenticated
      USING ((EXISTS (SELECT 1 FROM public.game_players gp WHERE gp.game_id=games.id AND gp.user_id=auth.uid()))
        OR host_id=auth.uid());`)
    // RLS is enabled in the observed catalogue. Migration 20261027220053
    // creates the server_only policies but assumes RLS was already enabled.
    await exec(`ALTER TABLE private.app_config ENABLE ROW LEVEL SECURITY;
      ALTER TABLE private.commission_effects ENABLE ROW LEVEL SECURITY;
      ALTER TABLE private.community_receipts ENABLE ROW LEVEL SECURITY;
      ALTER TABLE private.game_effects ENABLE ROW LEVEL SECURITY;
      ALTER TABLE private.welcome_credits ENABLE ROW LEVEL SECURITY;`)
    // The shared game fixture uses a short SQL equivalent of 097. Restore
    // the original PL/pgSQL in its post-isolation schema and preserve its ACL.
    await exec(definition('097_owner_inactive_expiry','public.touch_last_seen')
      .replace('FUNCTION public.touch_last_seen(', 'FUNCTION dashboard_internal.touch_last_seen('))
    await exec('ALTER FUNCTION dashboard_internal.touch_last_seen() SET search_path=pg_catalog,public')
    // Select only the uninvoked PL/pgSQL definitions. Never execute Vault
    // provisioning, pg_net, pg_cron, seed data, external requests or demo resets.
    for (const [file,name,signature] of [
      ['095_expire_stale_games','expire_stale_games','integer'],
      ['096_turn_watchdog','trigger_turn_watchdog',''],
      ['097_owner_inactive_expiry','expire_owner_inactive_games','integer'],
    ]) {
      await exec(definition(file,'public.'+name))
      const routine='public.'+name+'('+signature+')'
      await exec(`REVOKE ALL ON FUNCTION ${routine} FROM PUBLIC,anon,authenticated;
        ALTER FUNCTION ${routine} SET search_path=pg_catalog,public;
        GRANT EXECUTE ON FUNCTION ${routine} TO service_role;`)
    }
    await exec(definition('20261010110030_community_webhook_vault_auth','private.send_community_webhook'))
    await exec(`REVOKE ALL ON FUNCTION private.send_community_webhook() FROM PUBLIC,anon,authenticated,service_role;
      CREATE TRIGGER global_chat_bot AFTER INSERT ON public.global_messages
        FOR EACH ROW EXECUTE FUNCTION private.send_community_webhook();
      ALTER TABLE public.global_messages DISABLE TRIGGER global_chat_bot;`)
    const [{safe}]=await tx`select not exists(select from pg_trigger where tgname='global_chat_bot' and tgenabled<>'D')
      and to_regnamespace('cron') is null and to_regnamespace('net') is null and to_regnamespace('vault') is null as safe`
    assert(safe)
  })
}
module.exports={restoreExtras,definition}
