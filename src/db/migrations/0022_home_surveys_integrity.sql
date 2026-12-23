ALTER TABLE home_survey_campaign_sectors
  ADD CONSTRAINT home_survey_campaign_sectors_version_uq UNIQUE (campaign_id, sector_id, form_version_id);--> statement-breakpoint
ALTER TABLE home_survey_questions
  ADD CONSTRAINT home_survey_questions_campaign_version_fk
  FOREIGN KEY (campaign_id, sector_id, form_version_id)
  REFERENCES home_survey_campaign_sectors(campaign_id, sector_id, form_version_id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE home_survey_invites
  ADD CONSTRAINT home_survey_invites_id_campaign_uq UNIQUE (id, campaign_id);--> statement-breakpoint
ALTER TABLE home_survey_questions
  ADD CONSTRAINT home_survey_questions_id_campaign_uq UNIQUE (id, campaign_id);--> statement-breakpoint
ALTER TABLE home_survey_responses ADD COLUMN campaign_id uuid;--> statement-breakpoint
UPDATE home_survey_responses r SET campaign_id=i.campaign_id
  FROM home_survey_invites i WHERE i.id=r.invite_id;--> statement-breakpoint
ALTER TABLE home_survey_responses ALTER COLUMN campaign_id SET NOT NULL;--> statement-breakpoint
ALTER TABLE home_survey_responses
  ADD CONSTRAINT home_survey_responses_invite_campaign_fk
  FOREIGN KEY (invite_id, campaign_id)
  REFERENCES home_survey_invites(id, campaign_id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE home_survey_responses
  ADD CONSTRAINT home_survey_responses_id_campaign_uq UNIQUE (id, campaign_id);--> statement-breakpoint
ALTER TABLE home_survey_answers ADD COLUMN campaign_id uuid;--> statement-breakpoint
UPDATE home_survey_answers a SET campaign_id=r.campaign_id
  FROM home_survey_responses r WHERE r.id=a.response_id;--> statement-breakpoint
ALTER TABLE home_survey_answers ALTER COLUMN campaign_id SET NOT NULL;--> statement-breakpoint
ALTER TABLE home_survey_answers
  ADD CONSTRAINT home_survey_answers_response_campaign_fk
  FOREIGN KEY (response_id, campaign_id)
  REFERENCES home_survey_responses(id, campaign_id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE home_survey_answers
  ADD CONSTRAINT home_survey_answers_question_campaign_fk
  FOREIGN KEY (question_id, campaign_id)
  REFERENCES home_survey_questions(id, campaign_id) ON DELETE RESTRICT;
