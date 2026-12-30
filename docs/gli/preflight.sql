-- Somente leitura. Executar como auditor da BD, com acesso aos catálogos.
-- Sem linhas de contas, mensagens, cartas, documentos ou segredos do agendador.
WITH expected(name, signature, audience) AS (VALUES
  ('baralho', 'private.secure_sueca_deck()', 'internal'),
  ('estado', 'public.get_table_state(uuid)', 'player'),
  ('jogada', 'public.process_play_card(uuid,text,uuid,timestamptz)', 'player'),
  ('jogada anterior', 'public.process_play_card(uuid,text,uuid)', 'internal'),
  ('convite', 'public.send_table_invite(uuid,uuid,text)', 'player'),
  ('decisão de convite', 'public.respond_table_invite(uuid,boolean)', 'player'),
  ('lista de convites', 'public.pending_table_invites()', 'player'),
  ('participacao', 'public.get_participation_controls()', 'player'),
  ('pausa', 'public.self_exclude_demo(integer)', 'player'),
  ('expiração de propostas', 'dashboard_internal.expire_table_offers()', 'server'),
  ('denúncia por mesa', 'public.create_game_support_ticket(uuid,text,text)', 'player'),
  ('atribuição do pedido', 'private.lock_support_ticket(uuid,boolean)', 'internal'),
  ('lobby', 'public.list_waiting_games(text,integer)', 'player'),
  ('proposta', 'public.random_table(uuid,boolean)', 'player'),
  ('actividade', 'public.dashboard_heartbeat()', 'player'),
  ('indicadores', 'public.admin_demo_stats()', 'server'),
  ('integridade', 'public.admin_fair_play_signals()', 'server'),
  ('turnos', 'public.process_expired_turns(timestamptz,timestamptz,uuid)', 'server')
), routines AS (
  SELECT name,audience,to_regprocedure(signature) AS oid FROM expected
)
SELECT name AS control,
  CASE WHEN oid IS NULL THEN 'ausente'
       WHEN has_function_privilege('anon',oid,'EXECUTE')
         OR has_function_privilege('authenticated',oid,'EXECUTE')<>(audience='player')
         OR (audience='server' AND NOT has_function_privilege('service_role',oid,'EXECUTE'))
         THEN 'rever permissões'
       ELSE 'presente e permissões básicas verificadas' END AS state
FROM routines
-- Structural indicators only. Also exercise the actual RPCs in the upgrade test.
UNION ALL SELECT 'validação antes da distribuição', CASE WHEN EXISTS (
  SELECT FROM pg_proc WHERE oid=to_regprocedure('public.deal_cards_for_game(uuid)')
  AND prosrc LIKE '%array_upper(deck,1)%' AND prosrc LIKE '%EXCEPT SELECT unnest(deck)%'
) THEN 'validação do baralho presente' ELSE 'validação do baralho ausente' END
UNION ALL SELECT 'serialização de entradas', CASE WHEN EXISTS (
  SELECT FROM pg_proc WHERE oid=to_regprocedure('private.require_beta()') AND prosrc ILIKE '%FOR SHARE%'
) THEN 'bloqueio partilhado presente' ELSE 'bloqueio partilhado ausente' END
UNION ALL SELECT 'resposta antes do fecho', CASE WHEN EXISTS (
  SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.live_conversations')
  AND tgfoid=to_regprocedure('private.require_game_reply()') AND tgname='require_game_reply' AND tgenabled IN ('O','A')
) THEN 'controlo de fecho presente' ELSE 'controlo de fecho ausente' END
UNION ALL SELECT 'pausa durante a espera', CASE WHEN EXISTS (
  SELECT FROM pg_trigger WHERE tgrelid=to_regclass('public.games')
  AND tgfoid=to_regprocedure('private.check_waiting_pause()') AND tgname='check_waiting_pause' AND tgenabled IN ('O','A')
) AND EXISTS (
  SELECT FROM pg_proc api
    JOIN pg_depend d ON d.classid='pg_proc'::regclass AND d.objid=api.oid AND d.refclassid='pg_proc'::regclass
    JOIN pg_proc core ON core.oid=d.refobjid AND core.oid=to_regprocedure('dashboard_internal.self_exclude_demo(integer)')
  WHERE api.oid=to_regprocedure('public.self_exclude_demo(integer)')
    AND NOT api.prosecdef AND core.prosecdef AND NOT has_function_privilege('anon',core.oid,'execute')
    AND core.prosrc LIKE '%process_leave_game(%' AND core.prosrc LIKE '%process_cancel_game(%'
) THEN 'controlo de espera presente' ELSE 'controlo de espera ausente' END
UNION ALL SELECT 'hora efectiva das jogadas', CASE WHEN
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.games')
    AND tgfoid=to_regprocedure('private.start_next_sueca_turn()')
    AND tgname='start_next_sueca_turn' AND tgenabled IN ('O','A'))
  AND EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a
    ON a.attrelid=d.adrelid AND a.attnum=d.adnum
    WHERE d.adrelid=to_regclass('public.game_moves') AND a.attname='played_at'
      AND pg_get_expr(d.adbin,d.adrelid)='clock_timestamp()')
  THEN 'relógio de jogadas e avanço de turno presentes'
  ELSE 'relógio de jogada ou avanço de turno ausente' END
UNION ALL SELECT 'variante de identidade',CASE WHEN to_regprocedure('public.identity_credit_status()') IS NULL
  THEN 'sem RPC de documento' ELSE 'confirmar integração documental' END
UNION ALL SELECT 'recibos',CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE oid=to_regclass('public.game_receipts') AND relrowsecurity)
  THEN 'presente com RLS' ELSE 'verificar tabela e RLS' END
UNION ALL SELECT 'trilho administrativo',CASE WHEN EXISTS (SELECT 1 FROM pg_trigger
  WHERE tgrelid=to_regclass('public.profiles') AND tgname='audit_profile_access' AND tgenabled IN ('O','A'))
  THEN 'trigger presente' ELSE 'trigger ausente ou inactivo' END
UNION ALL SELECT 'publicação de eventos',coalesce(string_agg(tablename,', ' ORDER BY tablename),'sem publicação')
  FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public'
  AND tablename IN ('games','game_players','game_messages','global_messages','wallets','profiles','table_invites','chat_messages')
ORDER BY 1;
