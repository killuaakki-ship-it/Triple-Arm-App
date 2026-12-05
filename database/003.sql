CREATE TABLE IF NOT EXISTS telegram_link (
  bot text PRIMARY KEY,
  chat_id text,
  muted boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS telegram_challenge (
  hashed_code text PRIMARY KEY,
  bot text NOT NULL,
  chat_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE (bot, chat_id)
);
CREATE TABLE IF NOT EXISTS timer (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  ends_at timestamptz NOT NULL,
  completed_at timestamptz,
  cancelled_at timestamptz
);
CREATE INDEX IF NOT EXISTS timer_due ON timer(ends_at) WHERE completed_at IS NULL AND cancelled_at IS NULL;
