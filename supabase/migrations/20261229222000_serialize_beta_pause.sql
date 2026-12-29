BEGIN;

-- Admission and an operator's change of mode must commit in a consistent
-- order, including when admission later blocks on a seat or a wallet.
-- FOR SHARE allows other admissions, but conflicts with UPDATE mode.
CREATE OR REPLACE FUNCTION private.require_beta() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM private.app_config WHERE singleton AND mode='beta' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Créditos de teste indisponíveis';
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.require_beta() FROM PUBLIC,anon,authenticated;

COMMIT;
