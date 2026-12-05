CREATE TABLE IF NOT EXISTS server_snapshot (
  server_id text NOT NULL,
  source text NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (server_id, source)
);
CREATE TABLE IF NOT EXISTS game_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  server_id text NOT NULL,
  source text NOT NULL,
  event_type text NOT NULL,
  entity_key text NOT NULL,
  detail jsonb NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_event_recent ON game_event(server_id,id DESC);
