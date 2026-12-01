-- FHDOD development fixture.  All application content in this file is synthetic.
-- It intentionally contains no real patient, user, manifestation, credential or token.
-- The two synthetic accounts use deliberately invalid password hashes: create local
-- credentials after import using the project's supported seed/admin workflow.
\set ON_ERROR_STOP on

BEGIN;

INSERT INTO drizzle.__drizzle_migrations (id, hash, created_at) VALUES
  (1, 'b642fb03d4c9b7a6058adc35f89d55faae427dfea122ad19d9e1d058997dde73', 1792621938065),
  (2, '2fd073c471546c8dc202f4ad12b6f49082e49844b6e256030416351791221dc1', 1792700000000),
  (3, '9ea865b9f2e509496bec3f19c0de48c17ae3e133bd0b77aa5bcbd8e1ff8d9726', 1792700001000),
  (4, '90954af8cff4f995c7194fd31f5a10ad42e17e74229517777afbd7bbbeaf9539', 1792700002000),
  (5, 'dd79954fcea2b059ad855fa3fe18cc56100c9f62c1ad40f4922f9feac62a3aeb', 1793487670540),
  (6, 'a88fbac69749a7a705428dd415ad53440692ef820471032a77462252befb2403', 1793636951186),
  (7, 'd4f6245133125beddd6f92dc8ac863d1c0a4b4cbbd0a4648335b3aeab6c7c88a', 1793903993237),
  (8, '8c411d9e5257c95930f9eb3d7ec246f318866ae5d61a4b6f3cc34a21fc8d4507', 1793990400000),
  (9, 'bd2096a48e9d56f5896107f6d2a3ba29ab02b70e3c2a7fbac2e8529b403b3d8d', 1795291200000),
  (10, 'b6118359aac026431117bb81dcebc49d2e5ba2ed0b52c8926fd39adea21049ed', 1795377600000),
  (11, '72a7f5a87884b5f8ed0469586535d5ed60befffc03248968aa866577b803c482', 1795377601000),
  (12, '43fddc01b39f5b86a7ea9c76817ac38f96865f3c002e12c5e11d6e416f424521', 1795377602000),
  (13, '2a20847772f08a447028b44065b8e3a1038c05504f9a6d38fadae7c4b6499cfd', 1795377603000),
  (14, '0067f51c4a2f2993cb4deb98ea4428c28d2f6185740e3fc1256dc47d8187fe36', 1795377604000),
  (15, '9f3b1b9e88d09f13a73b3b48d86ed3bdd54d0d05ea34597e8fc11b37bb3397e5', 1795377605000),
  (16, '644bec0f304cb6734f84d632524ddba8357c5cce874bc84ca3c73531c1910474', 1795377606000),
  (17, 'a6b4a50abeaea6f8a61d52c04646133ac165267880dd0b738cf37be5c21da311', 1795377607000),
  (18, 'b05617e9b2d33bf2dfb5e9a180a46ee59d89336dc97200e5535a4ba229216913', 1795377608000),
  (19, 'e20a7167e96cc0031a61ba2489f65c648391549c14df80a74acd30299383442e', 1795377609000),
  (20, '5b7af7e0a7e2de38927e6f130d0c44a6254856f9c2c556cdea2c5c661a92de33', 1795377610000),
  (21, '460582444357669faa6c3ba677d37c630ee139b8ad9aa4d869a002eb5418af10', 1795377611000),
  (22, '59e96b9753254fb5fddbbc20d922c6d03b54c1f205aa0a80c09086ea9fcba927', 1795377612000),
  (23, 'ec4d5fbf1f4f3f42216dc0ca950b2f4f7a1b0d105807c17a8ed974d11ba970f2', 1795377613000),
  (24, 'f5f83b85eeef654e2432765578164c965e90c9de62c9c933dc5cf645ed1721b9', 1795377614000),
  (25, '316b01226b3a3a4f14e69506faef59db6e82ba8f65d90e075ce322b426f7f469', 1795377615000),
  (26, 'faa5f927fc327084f4b5397c7f156df5018e604cb455c904333fe6a3e66db396', 1795377616000);

INSERT INTO public.roles (id, code, name) VALUES
  (1, 'superuser', 'Administrador local sintético'),
  (2, 'sector_manager', 'Gestor local sintético');
INSERT INTO public.permissions (id, code, description) VALUES
  (1, 'users.manage', 'Gerenciar usuários locais'),
  (2, 'sectors.manage', 'Gerenciar setores locais'),
  (3, 'questions.manage_all', 'Gerenciar perguntas'),
  (4, 'questions.manage_assigned_sectors', 'Gerenciar perguntas vinculadas'),
  (5, 'dashboards.view_all', 'Consultar painéis'),
  (6, 'dashboards.view_assigned_sectors', 'Consultar painéis vinculados'),
  (7, 'ombudsman.manage', 'Gerenciar ouvidoria'),
  (8, 'shifts.manage', 'Gerenciar turnos'),
  (9, 'pages.manage', 'Gerenciar páginas'),
  (10, 'audit.view', 'Consultar auditoria'),
  (11, 'roles.manage', 'Gerenciar papéis');
INSERT INTO public.role_permissions (role_id, permission_id)
SELECT 1, id FROM public.permissions
UNION ALL SELECT 2, id FROM public.permissions WHERE id IN (4, 6);
INSERT INTO public.users (id, role_id, full_name, email, password_hash, must_change_password) VALUES
  (1, 1, 'Administrador Sintético', 'admin@fhdod.test', 'synthetic-non-login-hash', false),
  (2, 2, 'Gestor Sintético', 'gestor@fhdod.test', 'synthetic-non-login-hash', false);

INSERT INTO public.sectors (id, code, name, created_by_user_id) VALUES
  (1, 'demo-care', 'Setor de atendimento sintético', 1),
  (2, 'demo-other', 'Setor auxiliar sintético', 1);
INSERT INTO public.user_sector_assignments (id, user_id, sector_id, assigned_by_user_id) VALUES (1, 2, 1, 1);
INSERT INTO public.shift_sheet_versions (id, version_number, uploaded_by_user_id, is_current, csv_format) VALUES (1, 1, 1, false, 2);
INSERT INTO public.sector_shift_days (shift_sheet_version_id, sector_id, day_of_week, is_closed)
SELECT 1, 1, d, false FROM generate_series(1, 7) AS d;
INSERT INTO public.sector_shift_days (shift_sheet_version_id, sector_id, day_of_week, is_closed)
SELECT 1, 2, d, true FROM generate_series(1, 7) AS d;
INSERT INTO public.sector_shift_ranges (id, shift_sheet_version_id, sector_id, shift_name, starts_at, ends_at, day_of_week) VALUES
  (1, 1, 1, 'Manhã sintética', '08:00', '12:00', 1),
  (2, 1, 1, 'Tarde sintética', '12:00', '18:00', 1);
INSERT INTO public.sector_shift_ranges (id, shift_sheet_version_id, sector_id, shift_name, starts_at, ends_at, day_of_week)
SELECT d + 1, 1, 1, 'Turno padrão sintético', '08:00', '18:00', d
FROM generate_series(2, 7) AS d;
UPDATE public.shift_sheet_versions SET is_current = true WHERE id = 1;
INSERT INTO public.employees (id, employee_code, full_name) VALUES (1, 'SYN-001', 'Colaborador Sintético');
INSERT INTO public.employee_shift_assignments (id, shift_sheet_version_id, sector_id, shift_range_id, employee_id, day_of_week, employee_code, employee_name)
VALUES (1, 1, 1, 1, 1, 1, 'SYN-001', 'Colaborador Sintético');

INSERT INTO public.questions (id, question_kind, scope, sector_id, is_nps, display_order, created_by_user_id) VALUES
  (1, 'standard', 'selected_sectors', NULL, false, 1, 1),
  (2, 'standard', 'selected_sectors', NULL, true, 2, 1),
  (3, 'sector', 'sector_only', 1, false, 3, 1);
INSERT INTO public.question_versions (id, question_id, version_number, text, is_current, created_by_user_id) VALUES
  (1, 1, 1, 'Como você avalia o atendimento sintético?', true, 1),
  (2, 2, 1, 'Qual a chance de recomendar este setor sintético?', true, 1),
  (3, 3, 1, 'O ambiente sintético estava organizado?', true, 1);
INSERT INTO public.question_sector_assignments (id, question_id, sector_id, assignment_source, display_order, assigned_by_user_id) VALUES
  (1, 1, 1, 'selected', 1, 1);
INSERT INTO public.sector_nps_assignments (id, sector_id, question_id, assignment_source, assigned_by_user_id) VALUES
  (1, 1, 2, 'specific', 1);
INSERT INTO public.submission_form_versions (id, sector_id, version_number, fingerprint) VALUES
  (1, 1, 1, 'a8cd2e4b0feea46b24a80d4aea9af845277472d8851d858f0e35008cef63b3dd');
INSERT INTO public.submission_form_questions (form_version_id, question_id, question_version_id, position, question_kind, is_nps, text) VALUES
  (1, 1, 1, 1, 'standard', false, 'Como você avalia o atendimento sintético?'),
  (1, 2, 2, 2, 'standard', true, 'Qual a chance de recomendar este setor sintético?'),
  (1, 3, 3, 3, 'sector', false, 'O ambiente sintético estava organizado?');
INSERT INTO public.sector_current_forms (sector_id, form_version_id, revision) VALUES (1, 1, 1);

INSERT INTO public.content_pages (id, slug, title, created_by_user_id) VALUES (1, 'lgpd', 'Política local sintética', 1);
INSERT INTO public.content_page_versions (id, page_id, version_number, content, is_current, created_by_user_id) VALUES
  (1, 1, 1, 'Conteúdo inteiramente sintético para desenvolvimento local.', true, 1);
INSERT INTO public.ombudsman_tickets (id, sector_id, shift_sheet_version_id, shift_range_id, ticket_type, status, body, accepted_policy_version_id, policy_accepted_at) VALUES
  (1, 1, 1, 1, 'compliment', 'resolved', 'Manifestação sintética sem referência a pessoa real.', 1, now()),
  (2, 1, 1, 2, 'suggestion_other', 'open', 'Sugestão sintética para exercitar o fluxo local.', 1, now());
INSERT INTO public.ombudsman_notes (id, ticket_id, author_user_id, note) VALUES (1, 1, 1, 'Nota sintética de encerramento.');
INSERT INTO public.ombudsman_notification_state (user_id, unseen_count, toasts_enabled) VALUES (1, 0, true)
ON CONFLICT (user_id) DO UPDATE SET unseen_count = EXCLUDED.unseen_count, toasts_enabled = EXCLUDED.toasts_enabled;

INSERT INTO public.submission_sessions (id, sector_id, shift_sheet_version_id, shift_range_id, started_at, last_activity_at, ended_at, status, form_version_id, capability_hash) VALUES
  ('00000000-0000-4000-8000-000000000001', 1, 1, 1, now() - interval '2 hours', now() - interval '110 minutes', now() - interval '110 minutes', 'complete', 1, decode(repeat('11', 32), 'hex')),
  ('00000000-0000-4000-8000-000000000002', 1, 1, 2, now() - interval '1 hour', now() - interval '50 minutes', now() - interval '50 minutes', 'complete', 1, decode(repeat('22', 32), 'hex'));
INSERT INTO public.submission_session_questions (id, session_id, question_id, question_version_id, position, question_kind, is_nps) VALUES
  (1, '00000000-0000-4000-8000-000000000001', 1, 1, 1, 'standard', false),
  (2, '00000000-0000-4000-8000-000000000001', 2, 2, 2, 'standard', true),
  (3, '00000000-0000-4000-8000-000000000001', 3, 3, 3, 'sector', false),
  (4, '00000000-0000-4000-8000-000000000002', 1, 1, 1, 'standard', false),
  (5, '00000000-0000-4000-8000-000000000002', 2, 2, 2, 'standard', true),
  (6, '00000000-0000-4000-8000-000000000002', 3, 3, 3, 'sector', false);
INSERT INTO public.submission_answers (id, session_question_id, status, score) VALUES
  (1, 1, 'answered', 8), (2, 2, 'answered', 9), (3, 3, 'answered', 7),
  (4, 4, 'answered', 6), (5, 5, 'answered', 10), (6, 6, 'skipped', NULL);
INSERT INTO public.submission_form_answers (session_id, form_version_id, question_id, question_version_id, status, score) VALUES
  ('00000000-0000-4000-8000-000000000001', 1, 1, 1, 'answered', 8),
  ('00000000-0000-4000-8000-000000000001', 1, 2, 2, 'answered', 9),
  ('00000000-0000-4000-8000-000000000001', 1, 3, 3, 'answered', 7),
  ('00000000-0000-4000-8000-000000000002', 1, 1, 1, 'answered', 6),
  ('00000000-0000-4000-8000-000000000002', 1, 2, 2, 'answered', 10),
  ('00000000-0000-4000-8000-000000000002', 1, 3, 3, 'skipped', NULL);

INSERT INTO public.home_survey_campaigns (id, name, created_by_user_id) VALUES ('10000000-0000-4000-8000-000000000001', 'Pesquisa domiciliar sintética', 1);
INSERT INTO public.home_survey_campaign_sectors (campaign_id, sector_id, form_version_id) VALUES ('10000000-0000-4000-8000-000000000001', 1, 1);
INSERT INTO public.home_survey_questions (id, campaign_id, sector_id, form_version_id, question_id, question_version_id, text, position, is_nps, question_kind) VALUES
  (1, '10000000-0000-4000-8000-000000000001', 1, 1, 1, 1, 'Como você avalia o atendimento sintético?', 1, false, 'standard'),
  (2, '10000000-0000-4000-8000-000000000001', 1, 1, 2, 2, 'Qual a chance de recomendar este setor sintético?', 2, true, 'standard');
INSERT INTO public.home_survey_invites (id, campaign_id, token_hash, token_ciphertext, created_by_user_id, sent_at, expires_at, responded_at) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', repeat('a', 64), 'synthetic-not-a-secret', 1, now() - interval '1 hour', now() + interval '47 hours', now());
INSERT INTO public.home_survey_responses (id, invite_id, campaign_id) VALUES
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001');
INSERT INTO public.home_survey_answers (response_id, question_id, status, score, campaign_id) VALUES
  ('30000000-0000-4000-8000-000000000001', 1, 'answered', 8, '10000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000001', 2, 'answered', 9, '10000000-0000-4000-8000-000000000001');
INSERT INTO public.tv_wall_configuration (id, settings) VALUES (1, '{}'::jsonb);
INSERT INTO public.dashboard_summary_state (singleton_id) VALUES (1);

-- Align every owned integer identity/serial sequence after fixed synthetic IDs.
DO $$
DECLARE item record; last_id bigint;
BEGIN
  FOR item IN
    SELECT seq_ns.nspname AS sequence_schema, seq.relname AS sequence_name,
           tab_ns.nspname AS table_schema, tab.relname AS table_name, att.attname AS column_name
    FROM pg_class seq
    JOIN pg_namespace seq_ns ON seq_ns.oid = seq.relnamespace
    JOIN pg_depend dep ON dep.objid = seq.oid AND dep.deptype IN ('a', 'i')
    JOIN pg_class tab ON tab.oid = dep.refobjid
    JOIN pg_namespace tab_ns ON tab_ns.oid = tab.relnamespace
    JOIN pg_attribute att ON att.attrelid = tab.oid AND att.attnum = dep.refobjsubid
    WHERE seq.relkind = 'S' AND tab_ns.nspname IN ('public', 'drizzle')
  LOOP
    EXECUTE format('SELECT max(%I)::bigint FROM %I.%I', item.column_name, item.table_schema, item.table_name) INTO last_id;
    EXECUTE format('SELECT setval(%L, %s, %L)', item.sequence_schema || '.' || item.sequence_name, COALESCE(last_id, 1), last_id IS NOT NULL);
  END LOOP;
END $$;

COMMIT;
