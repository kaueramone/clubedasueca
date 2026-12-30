-- Requires the original private identity bucket and three historical document migrations.
-- Existing attachments are pending until an independent reviewer approves them.
BEGIN;
LOCK TABLE public.games IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS(SELECT FROM public.games WHERE status IN ('waiting','playing')) THEN
    RAISE EXCEPTION 'Drain all open tables before enabling admission checks';
  END IF;
  IF NOT EXISTS(SELECT FROM storage.buckets WHERE id='identity-documents' AND public IS FALSE)
    OR position('identity_credit_error' IN pg_get_functiondef('dashboard_internal.process_deposit(uuid,numeric)'::regprocedure))=0 THEN
    RAISE EXCEPTION 'Missing private document or credit controls';
  END IF;
END $$;

ALTER TABLE public.profile_identity_documents
  DROP CONSTRAINT profile_identity_documents_source_check,
  DROP CONSTRAINT profile_identity_documents_consent_version_check,
  ALTER COLUMN source SET DEFAULT 'manual_submission',
  ADD CONSTRAINT document_source CHECK (source IN ('manual_submission','gemini_server_extraction','blinkid_client_ocr')),
  ADD CONSTRAINT document_consent CHECK (consent_version IN ('bi-storage-2026-10-13','bi-storage-gemini-2026-10-13','manual-review-v1')),
  ADD COLUMN review_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN reviewed_by uuid,
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN review_reason text,
  ADD CONSTRAINT document_decision CHECK (
    (review_status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND review_reason IS NULL) OR
    (review_status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_by<>user_id
      AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL AND
        ((review_status='approved' AND review_reason='confirmed' AND photo_present) OR
         (review_status='rejected' AND review_reason IN ('unreadable','inconsistent','invalid','revoked')))));
ALTER POLICY identity_documents_private_read ON public.profile_identity_documents
 USING ((auth.jwt()->>'aal'='aal2' AND user_id=auth.uid()) OR public.is_admin());

-- Pending submissions cannot reserve a number. The unique index arbitrates concurrent decisions.
CREATE UNIQUE INDEX one_approved_document ON public.profile_identity_documents
  (country,document_type,(upper(regexp_replace(document_number,'[^A-Za-z0-9]','','g'))))
  WHERE review_status='approved';

CREATE FUNCTION private.reset_document_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.user_id<>OLD.user_id THEN RAISE EXCEPTION 'Invalid owner'; END IF;
  IF TG_OP='INSERT' OR NEW.revision IS DISTINCT FROM OLD.revision THEN
    NEW.review_status:='pending'; NEW.reviewed_at:=NULL; NEW.reviewed_by:=NULL; NEW.review_reason:=NULL;
    NEW.photo_present:=false;
    IF NEW.front_path<>NEW.user_id::text||'/'||NEW.revision::text||'/front.jpg'
      OR NEW.back_path<>NEW.user_id::text||'/'||NEW.revision::text||'/back.jpg' THEN
      RAISE EXCEPTION 'Invalid document revision';
    END IF;
    INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
      VALUES (NEW.user_id,'identity_submitted','document',NEW.revision,jsonb_build_object('source',NEW.source));
  ELSIF (NEW.full_name,NEW.document_number,NEW.birth_date,NEW.expiry_date,NEW.country,NEW.document_type,
         NEW.source,NEW.front_path,NEW.back_path,NEW.consent_version,NEW.submitted_at) IS DISTINCT FROM
        (OLD.full_name,OLD.document_number,OLD.birth_date,OLD.expiry_date,OLD.country,OLD.document_type,
         OLD.source,OLD.front_path,OLD.back_path,OLD.consent_version,OLD.submitted_at) THEN
    RAISE EXCEPTION 'New revision required';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.reset_document_review() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER reset_document_review BEFORE INSERT OR UPDATE ON public.profile_identity_documents
  FOR EACH ROW EXECUTE FUNCTION private.reset_document_review();

CREATE FUNCTION private.document_error(p_user_id uuid,p_pending boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE doc public.profile_identity_documents; profile public.profiles;
  today date := (statement_timestamp() AT TIME ZONE 'Africa/Maputo')::date; name text;
BEGIN
  SELECT * INTO profile FROM public.profiles WHERE id=p_user_id;
  IF profile.id IS NULL OR profile.is_banned THEN RETURN 'Conta indisponível.'; END IF;
  SELECT * INTO doc FROM public.profile_identity_documents WHERE user_id=p_user_id;
  IF doc.user_id IS NULL THEN RETURN 'Envie o documento de identificação no Perfil.'; END IF;
  IF NOT p_pending AND (doc.review_status<>'approved' OR NOT doc.photo_present) THEN
    RETURN CASE WHEN doc.review_status='pending' THEN 'Documento em análise. Aguarde a aprovação.'
      ELSE 'Documento recusado. Consulte o Perfil e faça um novo envio.' END;
  END IF;
  IF doc.birth_date < date '1900-01-01' OR doc.birth_date > (today-interval '18 years')::date
    OR doc.birth_date IS DISTINCT FROM profile.birth_date THEN RETURN 'Confirme a data de nascimento e a maioridade.'; END IF;
  IF doc.expiry_date<today OR doc.expiry_date>date '2200-01-01' THEN RETURN 'Documento expirado ou com validade inválida.'; END IF;
  name:=private.normalized_identity_name(doc.full_name);
  IF position(' ' IN name)=0 OR name<>private.normalized_identity_name(profile.full_name) THEN
    RETURN 'O nome no documento deve corresponder ao nome completo do perfil.';
  END IF;
  IF doc.document_number !~ '^[A-Za-z0-9 /-]{5,40}$' OR length(regexp_replace(doc.document_number,'[^A-Za-z0-9]','','g'))<5
    THEN RETURN 'Número de documento inválido.'; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.document_error(uuid,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.identity_credit_error(p_user_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user_id OR auth.jwt()->>'aal' IS DISTINCT FROM 'aal2' THEN
    RETURN 'Confirme o segundo fator em Segurança e limites.';
  END IF;
  RETURN private.document_error(p_user_id);
END $$;

CREATE FUNCTION dashboard_internal.review_identity_document(p_user_id uuid,p_revision uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE doc public.profile_identity_documents; problem text; accepted boolean:=p_reason='confirmed';
BEGIN
  IF NOT public.is_admin() OR auth.uid() IS NULL OR auth.uid()=p_user_id THEN
    RAISE EXCEPTION 'Revisor independente com MFA obrigatório.' USING ERRCODE='42501';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id=p_user_id FOR SHARE;
  SELECT * INTO doc FROM public.profile_identity_documents WHERE user_id=p_user_id AND revision=p_revision FOR UPDATE;
  IF NOT FOUND OR p_reason IS NULL OR NOT (
      (doc.review_status='pending' AND p_reason IN ('confirmed','unreadable','inconsistent','invalid'))
      OR (doc.review_status='approved' AND p_reason='revoked')) THEN
    RAISE EXCEPTION 'Atualize o pedido antes de decidir.' USING ERRCODE='P7121';
  END IF;
  IF accepted THEN
    problem:=private.document_error(p_user_id,true);
    IF problem IS NOT NULL THEN RAISE EXCEPTION '%' ,problem USING ERRCODE='P7122'; END IF;
    IF NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='identity-documents' AND name=doc.front_path)
      OR (doc.back_path IS NOT NULL AND NOT EXISTS(SELECT FROM storage.objects WHERE bucket_id='identity-documents' AND name=doc.back_path)) THEN
      RAISE EXCEPTION 'Anexo indisponível.' USING ERRCODE='P7123';
    END IF;
  END IF;
  UPDATE public.profile_identity_documents SET review_status=CASE WHEN accepted THEN 'approved' ELSE 'rejected' END,
    photo_present=accepted,reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_reason=p_reason WHERE user_id=p_user_id;
  INSERT INTO public.audit_logs(user_id,action,entity_type,entity_id,details)
    VALUES(auth.uid(),'identity_review','document',p_revision,jsonb_build_object('subject',p_user_id,'decision',p_reason));
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Documento já associado. Encaminhe para análise.' USING ERRCODE='P7124';
END $$;
CREATE FUNCTION public.review_identity_document(p_user_id uuid,p_revision uuid,p_reason text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT dashboard_internal.review_identity_document(p_user_id,p_revision,p_reason)
$$;
REVOKE ALL ON FUNCTION public.review_identity_document(uuid,uuid,text),
  dashboard_internal.review_identity_document(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.review_identity_document(uuid,uuid,text),
  dashboard_internal.review_identity_document(uuid,uuid,text) TO authenticated;

-- Every new seat, including the host and a random match, before any charge.
CREATE FUNCTION private.authorize_seat() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE problem text; participant uuid;
BEGIN
  PERFORM private.require_player(NEW.user_id);
  PERFORM 1 FROM public.profile_identity_documents WHERE user_id=NEW.user_id FOR SHARE;
  problem:=private.identity_credit_error(NEW.user_id);
  IF problem IS NOT NULL THEN RAISE EXCEPTION 'IDENTITY_REQUIRED: %',problem USING ERRCODE='P7120'; END IF;
  PERFORM private.assert_player_limits(NEW.user_id,(SELECT stake FROM public.games WHERE id=NEW.game_id));
  FOR participant IN SELECT user_id FROM public.game_players WHERE game_id=NEW.game_id ORDER BY user_id LOOP
    -- A cancellation can already hold the owner's profile and be waiting on this game.
    -- Never wait on another participant while holding the table lock.
    PERFORM 1 FROM public.profiles WHERE id=participant FOR SHARE NOWAIT;
    PERFORM 1 FROM public.profile_identity_documents WHERE user_id=participant FOR SHARE NOWAIT;
    IF private.document_error(participant) IS NOT NULL THEN
      RAISE EXCEPTION 'Um participante deixou de ser elegível. Escolha outra mesa.' USING ERRCODE='P7120';
    END IF;
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'Mesa em atualização. Tente novamente.' USING ERRCODE='55P03';
END $$;
REVOKE ALL ON FUNCTION private.authorize_seat() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER authorize_seat BEFORE INSERT ON public.game_players FOR EACH ROW EXECUTE FUNCTION private.authorize_seat();
COMMIT;
