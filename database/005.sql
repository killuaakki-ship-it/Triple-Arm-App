CREATE TABLE IF NOT EXISTS player_tracker (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  battlemetrics_id text NOT NULL,
  server_id text NOT NULL,
  steam_id text,
  alias text,
  group_name text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (battlemetrics_id, server_id)
);
CREATE TABLE IF NOT EXISTS player_observation (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tracker bigint NOT NULL REFERENCES player_tracker(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('ONLINE','OFFLINE','UNKNOWN','STALE','SOURCE_UNAVAILABLE')),
  observed_name text,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tracker_recent ON player_observation(tracker,id DESC);
