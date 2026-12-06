BEGIN;
-- Irreversible in the running database, including through future classifiers.
CREATE FUNCTION prevent_media_unblock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.classification='blocked' AND NEW.classification<>'blocked' THEN
  RAISE EXCEPTION 'Blocked media cannot be released' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER media_block_terminal BEFORE UPDATE OF classification ON assets
 FOR EACH ROW EXECUTE FUNCTION prevent_media_unblock();

-- Metadata only; the event does not grant permission to read the file.
CREATE TABLE quarantine_events (
 id uuid PRIMARY KEY,
 asset_id uuid NOT NULL REFERENCES assets(id),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 10 AND 1000),
 previous_classification text NOT NULL CHECK(previous_classification IN ('pending','standard','restricted','blocked')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quarantine_events_asset ON quarantine_events(asset_id,created_at DESC,id DESC);

-- Caller must quiesce the installation. Atomic, idempotent decision and event.
CREATE FUNCTION quarantine_asset(operation uuid, target uuid, rationale text)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE prior quarantine_events%ROWTYPE; previous text;
BEGIN
 IF rationale IS NULL OR char_length(btrim(rationale)) NOT BETWEEN 10 AND 1000 THEN
  RAISE EXCEPTION 'Invalid rationale' USING ERRCODE='22023';
 END IF;
 rationale:=btrim(rationale);
 PERFORM pg_advisory_xact_lock(hashtextextended(operation::text,4106005));
 SELECT * INTO prior FROM quarantine_events WHERE id=operation;
 IF FOUND THEN
  IF prior.asset_id<>target OR prior.reason<>rationale THEN
   RAISE EXCEPTION 'Conflicting operation' USING ERRCODE='23505';
  END IF;
 ELSE
  SELECT classification INTO previous FROM assets WHERE id=target FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Asset unavailable' USING ERRCODE='P0002'; END IF;
  UPDATE assets SET classification='blocked',updated_at=now() WHERE id=target;
  INSERT INTO quarantine_events(id,asset_id,reason,previous_classification)
   VALUES(operation,target,rationale,previous) RETURNING * INTO prior;
 END IF;
 RETURN jsonb_build_object('operationId',prior.id,'assetId',prior.asset_id,'classification','blocked','previousClassification',prior.previous_classification,'createdAt',prior.created_at);
END;
$$;
COMMIT;
