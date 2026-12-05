CREATE TABLE IF NOT EXISTS telegram_start_link (
  bot text PRIMARY KEY,
  hashed_code text NOT NULL,
  expires_at timestamptz NOT NULL
);
