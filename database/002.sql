ALTER TABLE alarm_event ADD COLUMN IF NOT EXISTS acknowledged_at timestamptz;
ALTER TABLE telegram_delivery ADD COLUMN IF NOT EXISTS recipient text;
