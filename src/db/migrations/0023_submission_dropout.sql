ALTER TABLE submission_sessions ADD COLUMN last_reached_question_id integer;--> statement-breakpoint
ALTER TABLE submission_sessions ADD COLUMN last_reached_question_version_id integer;--> statement-breakpoint
ALTER TABLE submission_sessions ADD COLUMN end_reason text CHECK (end_reason IN ('closed', 'timeout', 'restart'));--> statement-breakpoint
ALTER TABLE submission_sessions ADD CONSTRAINT submission_dropout_question_pair CHECK
  ((last_reached_question_id IS NULL) = (last_reached_question_version_id IS NULL));--> statement-breakpoint
CREATE INDEX submission_dropout_stats_idx ON submission_sessions
  (sector_id, ended_at, last_reached_question_id, last_reached_question_version_id)
  WHERE status='incomplete' AND end_reason IS NOT NULL;
