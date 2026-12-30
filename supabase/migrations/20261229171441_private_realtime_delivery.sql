BEGIN;

-- Normal users can only read their own balance. Preserve the existing
-- administrator policy (verified MFA) and keep all balance changes in RPCs.
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallets FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.wallets TO authenticated;
CREATE POLICY wallet_realtime_boundary ON public.wallets AS RESTRICTIVE
  FOR SELECT TO authenticated USING (user_id=(SELECT auth.uid()) OR (SELECT public.is_admin()));

-- Make message authorship, addressing and timestamps immutable after delivery.
REVOKE ALL ON public.chat_messages FROM PUBLIC,anon,authenticated;
GRANT SELECT, INSERT(sender_id,receiver_id,content,image_url), UPDATE(is_read)
  ON public.chat_messages TO authenticated;
DROP POLICY IF EXISTS "Users can view their messages" ON public.chat_messages;
DROP POLICY IF EXISTS "Users can insert messages" ON public.chat_messages;
DROP POLICY IF EXISTS "Users can update received messages (mark as read)" ON public.chat_messages;
CREATE POLICY direct_members ON public.chat_messages AS RESTRICTIVE TO authenticated
  USING ((sender_id=(SELECT auth.uid()) OR receiver_id=(SELECT auth.uid())) AND
    (SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND NOT coalesce(is_banned,false))))
  WITH CHECK ((sender_id=(SELECT auth.uid()) OR receiver_id=(SELECT auth.uid())) AND
    (SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND NOT coalesce(is_banned,false))));
CREATE POLICY direct_read ON public.chat_messages FOR SELECT TO authenticated
  USING (sender_id=(SELECT auth.uid()) OR receiver_id=(SELECT auth.uid()));
CREATE POLICY direct_send ON public.chat_messages FOR INSERT TO authenticated
  WITH CHECK (sender_id=(SELECT auth.uid()) AND sender_id<>receiver_id);
CREATE POLICY direct_receipt ON public.chat_messages FOR UPDATE TO authenticated
  USING (receiver_id=(SELECT auth.uid())) WITH CHECK (receiver_id=(SELECT auth.uid()));

-- Supabase applies these SELECT policies for INSERT and UPDATE delivery.
-- Clients never subscribe to deletes on either table.
DO $$
BEGIN
  IF NOT EXISTS(SELECT FROM pg_publication_tables WHERE pubname='supabase_realtime'
    AND schemaname='public' AND tablename='wallets') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.wallets;
  END IF;
  IF NOT EXISTS(SELECT FROM pg_publication_tables WHERE pubname='supabase_realtime'
    AND schemaname='public' AND tablename='chat_messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
  END IF;
END $$;
COMMIT;
