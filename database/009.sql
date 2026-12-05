CREATE TABLE IF NOT EXISTS player_exit_subscription (
  recipient text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS player_exit_delivery (
  recipient text NOT NULL REFERENCES player_exit_subscription(recipient) ON DELETE CASCADE,
  event_key text NOT NULL,
  message text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recipient,event_key)
);
CREATE INDEX IF NOT EXISTS player_exit_due ON player_exit_delivery(recipient,next_attempt)
  WHERE state IN ('pending','sending');
