CREATE TABLE IF NOT EXISTS rust_player_log (
  event_id uuid PRIMARY KEY,
  server_name text NOT NULL,
  at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('JOIN','LEAVE','DEATH','RESPAWN','ACTIVITY')),
  player_id text NOT NULL,
  player_name text,
  killer_id text,
  weapon text,
  detail text
);
CREATE INDEX IF NOT EXISTS rust_player_log_player ON rust_player_log(player_id,at DESC);
CREATE INDEX IF NOT EXISTS rust_player_log_killer ON rust_player_log(killer_id,at DESC) WHERE killer_id IS NOT NULL;
