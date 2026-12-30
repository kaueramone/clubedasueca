-- Apply to staging after the 20261010 migrations. No data deletion or real-money capability.
BEGIN;
CREATE TABLE private.participation_controls (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  declared_country text CHECK (declared_country='MZ'),
  declared_at timestamptz,
  terms_version text,
  excluded_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.participation_controls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.participation_controls FROM PUBLIC,anon,authenticated;

-- Shared profile lock serializes eligibility checks and self-exclusion updates.
-- Leave/cancel and support remain available. Service watchdog can complete active tables.
CREATE OR REPLACE FUNCTION private.require_player(p_uid uuid,p_eligible boolean DEFAULT true) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF auth.uid() IS NULL OR p_uid IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Não autorizado' USING ERRCODE='42501';
  END IF;
  IF p_eligible THEN
    PERFORM 1 FROM public.profiles WHERE id=p_uid AND NOT coalesce(is_banned,false)
      AND birth_date IS NOT NULL AND birth_date <= (current_date-interval '18 years')::date FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Conta não elegível: confirme a maioridade ou contacte o apoio' USING ERRCODE='42501'; END IF;
    IF NOT EXISTS(SELECT 1 FROM private.participation_controls WHERE user_id=p_uid
      AND declared_country='MZ' AND declared_at IS NOT NULL AND terms_version='2026-10-11'
      AND (excluded_until IS NULL OR excluded_until<=now())) THEN
      RAISE EXCEPTION 'Participação indisponível. Consulte Participação responsável para confirmar a elegibilidade ou o prazo de pausa.' USING ERRCODE='42501';
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.require_player(uuid,boolean) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.get_participation_controls() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c private.participation_controls;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado' USING ERRCODE='42501'; END IF;
  SELECT * INTO c FROM private.participation_controls WHERE user_id=auth.uid();
  RETURN jsonb_build_object('declared_country',c.declared_country,'terms_version',c.terms_version,
    'excluded_until',c.excluded_until,'server_now',now());
END $$;

CREATE FUNCTION public.confirm_demo_eligibility(p_country text,p_accept_terms boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF auth.uid() IS NULL OR p_country IS DISTINCT FROM 'MZ' OR p_accept_terms IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Confirme residência e participação em Moçambique e aceite as condições da demonstração' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id=auth.uid() AND NOT coalesce(is_banned,false)
    AND birth_date<=(current_date-interval '18 years')::date FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta não elegível' USING ERRCODE='42501'; END IF;
  INSERT INTO private.participation_controls(user_id,declared_country,declared_at,terms_version)
    VALUES(auth.uid(),'MZ',now(),'2026-10-11')
    ON CONFLICT(user_id) DO UPDATE SET declared_country='MZ',declared_at=now(),terms_version='2026-10-11',updated_at=now();
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(auth.uid(),'demo_eligibility_declared','profile',auth.uid(),jsonb_build_object('country','MZ','terms_version','2026-10-11','verification','self_declaration'));
END $$;

CREATE FUNCTION public.self_exclude_demo(p_days integer) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE until_at timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Não autenticado' USING ERRCODE='42501'; END IF;
  IF p_days IS NULL OR p_days NOT IN(1,7,30,90,365) THEN RAISE EXCEPTION 'Prazo de pausa inválido'; END IF;
  PERFORM 1 FROM public.profiles WHERE id=auth.uid() FOR UPDATE;
  until_at:=now()+make_interval(days=>p_days);
  INSERT INTO private.participation_controls(user_id,excluded_until) VALUES(auth.uid(),until_at)
    ON CONFLICT(user_id) DO UPDATE SET excluded_until=greatest(private.participation_controls.excluded_until,EXCLUDED.excluded_until),updated_at=now()
    RETURNING excluded_until INTO until_at;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(auth.uid(),'demo_self_exclusion','profile',auth.uid(),jsonb_build_object('until',until_at));
  RETURN until_at;
END $$;
REVOKE ALL ON FUNCTION public.get_participation_controls(),public.confirm_demo_eligibility(text,boolean),public.self_exclude_demo(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_participation_controls(),public.confirm_demo_eligibility(text,boolean),public.self_exclude_demo(integer) TO authenticated;

-- Retain an audit event even though the legacy cancellation engine deletes waiting tables.
CREATE OR REPLACE FUNCTION public.process_cancel_game(p_user_id uuid,p_game_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE result jsonb;
BEGIN
  PERFORM private.require_player(p_user_id,false);
  result:=private.process_cancel_game(p_user_id,p_game_id);
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(auth.uid(),'demo_table_cancelled','game',p_game_id,jsonb_build_object('ledger_mode','beta'));
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.process_cancel_game(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.process_cancel_game(uuid,uuid) TO authenticated;

CREATE FUNCTION public.admin_participation_controls() RETURNS TABLE(user_id uuid,declared_country text,terms_version text,excluded_until timestamptz,updated_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Não autorizado' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT c.user_id,c.declared_country,c.terms_version,c.excluded_until,c.updated_at
    FROM private.participation_controls c ORDER BY c.updated_at DESC LIMIT 100;
END $$;
REVOKE ALL ON FUNCTION public.admin_participation_controls() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_participation_controls() TO authenticated;

-- Replace overly broad legacy avatar mutation policies. Old owned names remain editable.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('avatars','avatars',true,2097152,ARRAY['image/jpeg','image/png','image/webp'])
ON CONFLICT(id) DO UPDATE SET file_size_limit=least(coalesce(storage.buckets.file_size_limit,2097152),2097152),
  allowed_mime_types=ARRAY['image/jpeg','image/png','image/webp'];
DROP POLICY IF EXISTS "Authenticated users can upload avatars" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own avatars" ON storage.objects;
CREATE POLICY avatars_own_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK(bucket_id='avatars' AND split_part(name,'/',1)=auth.uid()::text);
CREATE POLICY avatars_own_update ON storage.objects FOR UPDATE TO authenticated
  USING(bucket_id='avatars' AND (split_part(name,'/',1)=auth.uid()::text OR name LIKE auth.uid()::text||'-%'))
  WITH CHECK(bucket_id='avatars' AND (split_part(name,'/',1)=auth.uid()::text OR name LIKE auth.uid()::text||'-%'));
CREATE POLICY avatars_own_delete ON storage.objects FOR DELETE TO authenticated
  USING(bucket_id='avatars' AND (split_part(name,'/',1)=auth.uid()::text OR name LIKE auth.uid()::text||'-%'));
COMMIT;
