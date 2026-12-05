CREATE TABLE IF NOT EXISTS alarm_state (
  monitor_id text PRIMARY KEY,
  active boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS alarm_event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  monitor_id text NOT NULL REFERENCES alarm_state(monitor_id),
  server_name text NOT NULL,
  device_name text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alarm_event_recent ON alarm_event (monitor_id, id DESC);
CREATE TABLE IF NOT EXISTS telegram_delivery (
  event_id bigint PRIMARY KEY REFERENCES alarm_event(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  error_code text
);
CREATE INDEX IF NOT EXISTS telegram_delivery_due ON telegram_delivery (next_attempt)
  WHERE status IN ('pending','sending');
