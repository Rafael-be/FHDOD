CREATE FUNCTION notify_analytics_session_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('fhdod_analytics_changed', NEW.sector_id::text);
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER submission_session_analytics_changed AFTER INSERT OR UPDATE OF status, ended_at
  ON submission_sessions FOR EACH ROW EXECUTE FUNCTION notify_analytics_session_change();--> statement-breakpoint
CREATE FUNCTION notify_analytics_answer_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected_sector integer;
BEGIN
  SELECT sector_id INTO affected_sector FROM submission_sessions WHERE id=NEW.session_id;
  IF affected_sector IS NOT NULL THEN
    PERFORM pg_notify('fhdod_analytics_changed', affected_sector::text);
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER submission_answer_analytics_changed AFTER INSERT OR UPDATE ON submission_form_answers
  FOR EACH ROW EXECUTE FUNCTION notify_analytics_answer_change();--> statement-breakpoint
CREATE FUNCTION notify_tv_configuration_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('fhdod_analytics_changed', 'configuration');
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER tv_configuration_changed AFTER UPDATE ON tv_wall_configuration
  FOR EACH ROW EXECUTE FUNCTION notify_tv_configuration_change();--> statement-breakpoint
CREATE FUNCTION notify_ombudsman_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('fhdod_ombudsman_changed', NEW.id::text);
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER ombudsman_ticket_changed AFTER INSERT OR UPDATE OF status ON ombudsman_tickets
  FOR EACH ROW EXECUTE FUNCTION notify_ombudsman_change();
