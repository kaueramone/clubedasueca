// Reproduce one atomic release from the exact application migrations.
// This utility only writes SQL to stdout. The caller must supply a transaction.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { installCurrentMigrations } = require('../../tests/database-schema.cjs')
const after = '20261027221119_admin_mfa'
const through = '20261229231000_waiting_pause'
const name = 'participation_multiplayer_and_support'
const normalize = sql => sql.replace(/\r\n/g, '\n').trim()

async function compose() {
  const sources = []
  await installCurrentMigrations(async () => {}, {
    after, through,
    onApplied(id, raw) {
      const sql = normalize(raw)
      assert.equal(sql.match(/^(?:BEGIN|COMMIT|ROLLBACK);\s*$/gmi)?.length, 2, id)
      assert.match(sql, /^(?:--[^\n]*\n)*BEGIN;[\s\S]*\nCOMMIT;$/i, id)
      sources.push('-- ' + id + '\n' + sql.replace(/^BEGIN;$/mi, '').replace(/\nCOMMIT;$/i, '').trim())
    },
  })
  assert.equal(sources.length, 17)
  const checks = normalize(fs.readFileSync(path.join(__dirname, '../../docs/gli/preflight-participation.sql'), 'utf8')).replace(/;$/, '')
  return `-- ${name} (after ${after}, including the October identity extension)
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '25s';
LOCK TABLE public.games IN SHARE ROW EXCLUSIVE MODE NOWAIT;
DO $gate$
BEGIN
  IF EXISTS (SELECT FROM public.games WHERE status IN ('waiting','playing')) THEN
    RAISE EXCEPTION 'Open tables, release cancelled';
  END IF;
  IF NOT EXISTS (SELECT FROM private.app_config WHERE singleton AND mode='beta' FOR SHARE)
     OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.is_admin()'::regprocedure AND prosrc ILIKE '%aal2%')
     OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.process_play_card(uuid,text,uuid)'::regprocedure
                    AND prosrc LIKE '%30 seconds%clock_timestamp()%')
     OR NOT EXISTS (SELECT FROM pg_proc WHERE oid='public.process_deposit(uuid,numeric)'::regprocedure
                    AND prosrc ILIKE '%private.identity_credit_error%')
     OR NOT EXISTS (SELECT FROM storage.buckets WHERE id='identity-documents' AND public IS FALSE)
     OR to_regnamespace('dashboard_internal') IS NOT NULL
     OR to_regclass('private.participation_controls') IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected beta, MFA, deadline, identity or release baseline';
  END IF;
END $gate$;

${sources.join('\n\n')}

DO $verify$
DECLARE failures text; total int;
BEGIN
  WITH controls AS (
${checks}
  )
  SELECT count(*), string_agg(control, ', ') FILTER (WHERE
    CASE control
      WHEN 'publicação de eventos' THEN state IS DISTINCT FROM
        'chat_messages, game_messages, game_players, games, global_messages, profiles, table_invites, wallets'
      WHEN 'variante de identidade' THEN state IS DISTINCT FROM 'confirmar integração documental'
      ELSE state IS NULL OR state !~ 'presente'
    END)
  INTO total, failures FROM controls;
  IF total <> 27 OR failures IS NOT NULL THEN
    RAISE EXCEPTION 'Post-migration checks failed (% controls): %', total, failures;
  END IF;
  IF has_function_privilege('anon', 'public.identity_credit_status()', 'execute')
     OR NOT has_function_privilege('authenticated', 'public.identity_credit_status()', 'execute')
     OR NOT EXISTS (SELECT FROM pg_class WHERE oid='public.profile_identity_documents'::regclass AND relrowsecurity)
     OR NOT EXISTS (SELECT FROM storage.buckets WHERE id='identity-documents' AND public IS FALSE)
     OR EXISTS (SELECT FROM public.games WHERE status IN ('waiting','playing')) THEN
    RAISE EXCEPTION 'Identity or table invariant failed';
  END IF;
END $verify$;
NOTIFY pgrst, 'reload schema';\n`
}

module.exports = { after, through, name, compose }
if (require.main === module) compose().then(source => process.stdout.write(source))
