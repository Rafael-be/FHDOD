CREATE TABLE report_jobs (
  id uuid PRIMARY KEY,
  owner_user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  owner_role text NOT NULL CHECK (owner_role IN ('superuser', 'sector_manager')),
  request jsonb NOT NULL CHECK (jsonb_typeof(request) = 'object'),
  fingerprint text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'expired')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  error_message text,
  content bytea,
  content_length integer CHECK (content_length BETWEEN 0 AND 10485760),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  CHECK ((status = 'completed') = (content IS NOT NULL)),
  CHECK ((content IS NULL) = (content_length IS NULL))
);--> statement-breakpoint
CREATE INDEX report_jobs_claim_idx ON report_jobs (next_attempt_at, created_at) WHERE status IN ('pending', 'processing');--> statement-breakpoint
CREATE INDEX report_jobs_owner_idx ON report_jobs (owner_user_id, fingerprint, expires_at);--> statement-breakpoint
CREATE INDEX report_jobs_expiry_idx ON report_jobs (expires_at);--> statement-breakpoint
ALTER TABLE report_jobs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY fhdod_api_report_jobs_select ON report_jobs FOR SELECT TO fhdod_api USING (true);--> statement-breakpoint
CREATE POLICY fhdod_api_report_jobs_insert ON report_jobs FOR INSERT TO fhdod_api WITH CHECK (true);--> statement-breakpoint
CREATE POLICY fhdod_api_report_jobs_update ON report_jobs FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY fhdod_api_report_jobs_delete ON report_jobs FOR DELETE TO fhdod_api USING (expires_at <= now() - interval '24 hours');--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON report_jobs TO fhdod_api;
