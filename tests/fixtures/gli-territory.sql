-- Experimental boundary, loaded only by tests/gli-territory.cjs on fresh
-- disposable PostgreSQL. No production function, policy or grant is replaced.
BEGIN;
CREATE SCHEMA territory_lab;
CREATE ROLE territory_issuer NOLOGIN;
CREATE ROLE territory_service NOLOGIN;
CREATE ROLE territory_player NOLOGIN;
REVOKE ALL ON SCHEMA territory_lab FROM PUBLIC;
GRANT USAGE ON SCHEMA territory_lab TO territory_issuer,territory_service,territory_player;

CREATE TABLE territory_lab.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account uuid NOT NULL REFERENCES public.profiles(id),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz
);
CREATE UNIQUE INDEX one_lab_session ON territory_lab.sessions(account) WHERE revoked_at IS NULL;
CREATE TABLE territory_lab.checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES territory_lab.sessions(id),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  replaced boolean NOT NULL DEFAULT false,
  outcome text CHECK(outcome IN ('MZ','outside','unavailable')),
  checked_at timestamptz,
  valid_until timestamptz
);
CREATE UNIQUE INDEX one_lab_check ON territory_lab.checks(session_id) WHERE NOT replaced;
CREATE TABLE territory_lab.decisions (
  account uuid NOT NULL REFERENCES public.profiles(id),
  game_id uuid NOT NULL,
  check_id uuid REFERENCES territory_lab.checks(id),
  reason text NOT NULL CHECK(reason IN ('session','missing','pending','expired','outside','unavailable','allowed')),
  decided_at timestamptz NOT NULL
);
ALTER TABLE territory_lab.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE territory_lab.checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE territory_lab.decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA territory_lab FROM PUBLIC,territory_issuer,territory_service,territory_player;

-- Only the synthetic session authority can transfer a session. All changes
-- take the same account lock before reading current session or proof state.
CREATE FUNCTION territory_lab.rotate(p_account uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE token uuid;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=p_account FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown test account'; END IF;
  UPDATE territory_lab.sessions SET revoked_at=clock_timestamp()
    WHERE account=p_account AND revoked_at IS NULL;
  INSERT INTO territory_lab.sessions(account) VALUES(p_account) RETURNING id INTO token;
  RETURN token;
END $$;

-- Starting another check invalidates the previous answer immediately.
CREATE FUNCTION territory_lab.request_check() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); token uuid:=(auth.jwt()->>'session_id')::uuid; challenge uuid;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
  IF NOT EXISTS(SELECT FROM territory_lab.sessions WHERE account=actor AND id=token AND revoked_at IS NULL)
    THEN RAISE EXCEPTION 'Inactive session' USING ERRCODE='42501'; END IF;
  UPDATE territory_lab.checks SET replaced=true WHERE session_id=token AND NOT replaced;
  INSERT INTO territory_lab.checks(session_id) VALUES(token) RETURNING id INTO challenge;
  RETURN challenge;
END $$;

-- Only the simulated independent service can answer. A country outside the
-- test territory is reduced to 'outside', never stored as a specific location.
CREATE FUNCTION territory_lab.answer(p_check uuid,p_country text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid; stamp timestamptz;
BEGIN
  SELECT s.account INTO actor FROM territory_lab.sessions s JOIN territory_lab.checks c
    ON s.id=c.session_id WHERE c.id=p_check;
  IF actor IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public.profiles WHERE id=actor FOR UPDATE;
  stamp:=clock_timestamp();
  UPDATE territory_lab.checks c SET
    outcome=CASE WHEN p_country='MZ' THEN 'MZ' WHEN p_country ~ '^[A-Z]{2}$' THEN 'outside' ELSE 'unavailable' END,
    checked_at=stamp, valid_until=stamp+interval '4 seconds'
    FROM territory_lab.sessions s WHERE c.id=p_check AND s.id=c.session_id AND s.revoked_at IS NULL
      AND NOT c.replaced AND c.outcome IS NULL AND stamp<c.requested_at+interval '4 seconds';
  RETURN FOUND;
END $$;

CREATE FUNCTION territory_lab.admit(p_game uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid(); token uuid:=(auth.jwt()->>'session_id')::uuid;
  proof territory_lab.checks; moment timestamptz; decision text; result jsonb;
BEGIN
  PERFORM private.require_player(actor);
  PERFORM private.require_beta();
  IF NOT EXISTS (SELECT FROM territory_lab.sessions WHERE id=token AND account=actor AND revoked_at IS NULL) THEN
    decision:='session';
  ELSE
    SELECT * INTO proof FROM territory_lab.checks WHERE session_id=token AND NOT replaced;
    IF proof.outcome='MZ' THEN
      -- Same lock order as actual admission. No debit before revalidation.
      PERFORM 1 FROM public.games WHERE id=p_game FOR UPDATE;
      PERFORM 1 FROM public.wallets WHERE user_id=actor FOR UPDATE;
    END IF;
  END IF;
  moment:=clock_timestamp();
  IF decision IS NULL THEN
    IF proof.id IS NULL THEN decision:='missing';
    ELSIF moment>=coalesce(proof.valid_until,proof.requested_at+interval '4 seconds') THEN decision:='expired';
    ELSIF proof.outcome IS NULL THEN decision:='pending';
    ELSIF proof.outcome<>'MZ' THEN decision:=proof.outcome;
    ELSE
      result:=public.process_join_game(actor,p_game,NULL);
      IF (result->>'success') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Seat unavailable'; END IF;
      decision:='allowed';
    END IF;
  END IF;
  INSERT INTO territory_lab.decisions(account,game_id,check_id,reason,decided_at)
    VALUES(actor,p_game,proof.id,decision,moment);
  RETURN decision;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA territory_lab FROM PUBLIC,territory_player,territory_issuer,territory_service;
GRANT EXECUTE ON FUNCTION territory_lab.rotate(uuid) TO territory_issuer;
GRANT EXECUTE ON FUNCTION territory_lab.answer(uuid,text) TO territory_service;
GRANT EXECUTE ON FUNCTION territory_lab.request_check(),territory_lab.admit(uuid) TO territory_player;
COMMIT;
