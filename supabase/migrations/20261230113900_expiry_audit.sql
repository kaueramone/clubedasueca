-- Some installations omit the optional owner-expiry scheduler.
-- Patch only its known, restricted historical variant, preserving owner, grants and past logs.
DO $repair$
DECLARE
  target regprocedure := to_regprocedure('public.expire_owner_inactive_games(integer)');
  before_def text;
  previous text := $old$jsonb_build_object('reason','owner_inactive','minutes',p_minutes)$old$;
  corrected text := $new$jsonb_build_object('stake',v_game.stake,'reason','owner_inactive','minutes',p_minutes)$new$;
  original_acl aclitem[];
  original_owner oid;
BEGIN
  IF target IS NULL THEN RETURN; END IF;
  SELECT pg_get_functiondef(oid),proacl,proowner INTO STRICT before_def,original_acl,original_owner
    FROM pg_catalog.pg_proc WHERE oid=target AND prosecdef AND prorettype='jsonb'::regtype
    AND proconfig @> ARRAY['search_path=pg_catalog, public'];
  IF has_function_privilege('anon',target,'EXECUTE')
    OR has_function_privilege('authenticated',target,'EXECUTE')
    OR NOT has_function_privilege('service_role',target,'EXECUTE') THEN
    RAISE EXCEPTION 'Review expiry permissions first';
  END IF;
  IF (position(corrected IN before_def)>0 OR position($known$jsonb_build_object('stake', v_game.stake, 'reason', 'owner_inactive', 'minutes', p_minutes)$known$ IN before_def)>0) AND position(previous IN before_def)=0 THEN RETURN; END IF;
  IF array_length(string_to_array(before_def,previous),1) IS DISTINCT FROM 2
    OR position('INSERT INTO public.audit_logs' IN before_def)=0
    OR position('''expire_game''' IN before_def)=0
    OR position('''stake''' IN before_def)>0 THEN
    RAISE EXCEPTION 'Unexpected expiry definition, review manually';
  END IF;
  EXECUTE replace(before_def,previous,corrected);
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc WHERE oid=target AND proowner=original_owner
    AND proacl IS NOT DISTINCT FROM original_acl AND prosecdef
    AND pg_get_functiondef(oid)=replace(before_def,previous,corrected)) THEN
    RAISE EXCEPTION 'Expiry change exceeded scope';
  END IF;
END
$repair$ LANGUAGE plpgsql;
