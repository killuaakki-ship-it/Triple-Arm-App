CREATE TABLE IF NOT EXISTS steam_tracker (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  steam_id text NOT NULL UNIQUE,
  alias text,
  group_name text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS steam_observation (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tracker bigint NOT NULL REFERENCES steam_tracker(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('ONLINE','OFFLINE','UNKNOWN','SOURCE_UNAVAILABLE')),
  observed_name text,
  game text,
  avatar text,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS steam_observations_recent ON steam_observation(tracker,id DESC);
INSERT INTO steam_tracker(steam_id,alias,group_name,note)
SELECT DISTINCT ON (steam_id) steam_id,alias,group_name,note FROM player_tracker
WHERE steam_id ~ '^[0-9]{17}$' ORDER BY steam_id,id DESC ON CONFLICT DO NOTHING;
