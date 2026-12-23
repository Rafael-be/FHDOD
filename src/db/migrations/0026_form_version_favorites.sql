-- Custom SQL migration file, put your code below! --
CREATE TABLE submission_form_version_favorites (
  sector_id integer NOT NULL,
  form_version_id integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT submission_form_version_favorites_pkey PRIMARY KEY (sector_id, form_version_id),
  CONSTRAINT submission_form_version_favorites_form_sector_fk
    FOREIGN KEY (sector_id, form_version_id)
    REFERENCES submission_form_versions(sector_id, id)
    ON DELETE CASCADE
);--> statement-breakpoint
ALTER TABLE submission_form_version_favorites ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX submission_form_version_favorites_sector_created_idx
  ON submission_form_version_favorites(sector_id, created_at DESC);--> statement-breakpoint
CREATE POLICY fhdod_api_form_version_favorites_select ON submission_form_version_favorites
  FOR SELECT TO fhdod_api USING (true);--> statement-breakpoint
CREATE POLICY fhdod_api_form_version_favorites_insert ON submission_form_version_favorites
  FOR INSERT TO fhdod_api WITH CHECK (true);--> statement-breakpoint
CREATE POLICY fhdod_api_form_version_favorites_delete ON submission_form_version_favorites
  FOR DELETE TO fhdod_api USING (true);--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON submission_form_version_favorites TO fhdod_api;
