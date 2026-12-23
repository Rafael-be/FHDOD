CREATE TABLE ombudsman_notification_state (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  unseen_count integer NOT NULL DEFAULT 0 CHECK (unseen_count >= 0),
  toasts_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
ALTER TABLE ombudsman_notification_state ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY fhdod_api_ombudsman_notification_select ON ombudsman_notification_state
  FOR SELECT TO fhdod_api USING (true);--> statement-breakpoint
CREATE POLICY fhdod_api_ombudsman_notification_insert ON ombudsman_notification_state
  FOR INSERT TO fhdod_api WITH CHECK (true);--> statement-breakpoint
CREATE POLICY fhdod_api_ombudsman_notification_update ON ombudsman_notification_state
  FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON ombudsman_notification_state TO fhdod_api;--> statement-breakpoint
CREATE FUNCTION increment_ombudsman_notifications() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ombudsman_notification_state(user_id,unseen_count)
  SELECT u.id,1 FROM users u JOIN roles r ON r.id=u.role_id
  WHERE r.code='superuser' AND u.deleted_at IS NULL
  ON CONFLICT (user_id) DO UPDATE SET unseen_count=ombudsman_notification_state.unseen_count+1,
    updated_at=now();
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER ombudsman_ticket_notification_count AFTER INSERT ON ombudsman_tickets
  FOR EACH ROW EXECUTE FUNCTION increment_ombudsman_notifications();--> statement-breakpoint
CREATE OR REPLACE FUNCTION notify_ombudsman_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('fhdod_ombudsman_changed',
    CASE WHEN TG_OP='INSERT' THEN 'new:' ELSE 'updated:' END || NEW.id::text);
  RETURN NEW;
END $$;
