--
-- PostgreSQL database dump
--

\restrict qv2TxYxo1laM3pAAX3QS3K1WaAjIW0gwbUSxfxk3VXpol6wl0CfJdUB2gLuaTsx

-- Dumped from database version 17.12 (Debian 17.12-1.pgdg13+1)
-- Dumped by pg_dump version 18.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

-- This export is intended for a new, disposable database. PostgreSQL creates
-- the public schema with every new database, so clear only the two FHDOD
-- schemas before recreating the exported objects below.
DROP SCHEMA IF EXISTS drizzle CASCADE;
DROP SCHEMA IF EXISTS public CASCADE;

--
-- Name: drizzle; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA drizzle;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: answer_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.answer_status AS ENUM (
    'answered',
    'skipped'
);


--
-- Name: dashboard_summary_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.dashboard_summary_type AS ENUM (
    'answers',
    'sessions',
    'ombudsman'
);


--
-- Name: nps_assignment_source; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.nps_assignment_source AS ENUM (
    'global',
    'specific'
);


--
-- Name: ombudsman_ticket_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.ombudsman_ticket_status AS ENUM (
    'open',
    'in_contact_attempt',
    'resolved',
    'unresolved',
    'read',
    'contact_attempt',
    'contact_failed'
);


--
-- Name: ombudsman_ticket_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.ombudsman_ticket_type AS ENUM (
    'complaint',
    'compliment',
    'suggestion_other'
);


--
-- Name: question_assignment_source; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.question_assignment_source AS ENUM (
    'global',
    'selected'
);


--
-- Name: question_kind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.question_kind AS ENUM (
    'sector',
    'standard'
);


--
-- Name: question_scope; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.question_scope AS ENUM (
    'sector_only',
    'all_sectors',
    'selected_sectors'
);


--
-- Name: shift_upload_result; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.shift_upload_result AS ENUM (
    'accepted',
    'rejected'
);


--
-- Name: submission_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.submission_status AS ENUM (
    'incomplete',
    'complete'
);


--
-- Name: increment_ombudsman_notifications(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_ombudsman_notifications() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO ombudsman_notification_state(user_id,unseen_count)
  SELECT u.id,1 FROM users u JOIN roles r ON r.id=u.role_id
  WHERE r.code='superuser' AND u.deleted_at IS NULL
  ON CONFLICT (user_id) DO UPDATE SET unseen_count=ombudsman_notification_state.unseen_count+1,
    updated_at=now();
  RETURN NEW;
END $$;


--
-- Name: notify_analytics_answer_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_analytics_answer_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE affected_sector integer;
BEGIN
  SELECT sector_id INTO affected_sector FROM submission_sessions WHERE id=NEW.session_id;
  IF affected_sector IS NOT NULL THEN
    PERFORM pg_notify('fhdod_analytics_changed', affected_sector::text);
  END IF;
  RETURN NEW;
END $$;


--
-- Name: notify_analytics_session_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_analytics_session_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('fhdod_analytics_changed', NEW.sector_id::text);
  RETURN NEW;
END $$;


--
-- Name: notify_ombudsman_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_ombudsman_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('fhdod_ombudsman_changed',
    CASE WHEN TG_OP='INSERT' THEN 'new:' ELSE 'updated:' END || NEW.id::text);
  RETURN NEW;
END $$;


--
-- Name: notify_tv_configuration_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.notify_tv_configuration_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify('fhdod_analytics_changed', 'configuration');
  RETURN NEW;
END $$;


--
-- Name: reject_published_form_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reject_published_form_changes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'Published form versions are immutable'; END;
$$;


--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


--
-- Name: validate_current_form(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_current_form() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (SELECT count(*) FROM submission_form_questions WHERE form_version_id=NEW.form_version_id AND is_nps) <> 1
     OR NOT EXISTS (SELECT 1 FROM submission_form_questions
                    WHERE form_version_id=NEW.form_version_id AND question_kind='standard' AND NOT is_nps) THEN
    RAISE EXCEPTION 'Current form must contain one NPS and a standard question' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: validate_current_shift_sheet(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_current_shift_sheet() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.is_current AND NEW.csv_format = 2 THEN
    IF EXISTS (
      SELECT 1 FROM sectors s CROSS JOIN generate_series(1, 7) d(day)
      LEFT JOIN sector_shift_days sd ON sd.shift_sheet_version_id = NEW.id AND sd.sector_id = s.id AND sd.day_of_week = d.day
      WHERE s.deleted_at IS NULL AND sd.sector_id IS NULL
    ) OR EXISTS (
      SELECT 1 FROM sector_shift_days sd
      WHERE sd.shift_sheet_version_id = NEW.id AND sd.is_closed = false
        AND NOT EXISTS (SELECT 1 FROM sector_shift_ranges r WHERE r.shift_sheet_version_id = sd.shift_sheet_version_id AND r.sector_id = sd.sector_id AND r.day_of_week = sd.day_of_week)
    ) THEN
      RAISE EXCEPTION 'A versão de horários está incompleta.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;


--
-- Name: validate_question_classification_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_question_classification_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW.question_kind <> 'standard' OR NEW.is_nps)
     AND EXISTS (SELECT 1 FROM public.question_sector_assignments WHERE question_id = NEW.id) THEN
    RAISE EXCEPTION 'Não é permitido tornar incompatível uma pergunta com vínculos comuns históricos.' USING ERRCODE = '23514';
  END IF;

  IF (NEW.question_kind <> 'standard' OR NOT NEW.is_nps)
     AND EXISTS (SELECT 1 FROM public.sector_nps_assignments WHERE question_id = NEW.id) THEN
    RAISE EXCEPTION 'Não é permitido tornar incompatível uma pergunta com vínculos NPS históricos.' USING ERRCODE = '23514';
  END IF;

  IF NEW.scope IS DISTINCT FROM OLD.scope
     AND EXISTS (SELECT 1 FROM public.sector_nps_assignments WHERE question_id = NEW.id) THEN
    RAISE EXCEPTION 'Não é permitido alterar o escopo de um NPS com vínculos históricos.' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END
$$;


--
-- Name: validate_question_link_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_question_link_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  linked_question public.questions%ROWTYPE;
BEGIN
  SELECT * INTO linked_question FROM public.questions WHERE id = NEW.question_id;

  IF TG_TABLE_NAME = 'question_sector_assignments'
     AND (linked_question.question_kind <> 'standard' OR linked_question.is_nps) THEN
    RAISE EXCEPTION 'Vínculos comuns exigem pergunta padrão não-NPS.' USING ERRCODE = '23514';
  END IF;

  IF TG_TABLE_NAME = 'sector_nps_assignments' THEN
    -- Once an assignment is closed it is an audit record. Its sector, question,
    -- source, timestamps and actor must remain exactly as recorded.
    IF TG_OP = 'UPDATE' AND OLD.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'Não é permitido alterar vínculo NPS histórico encerrado.' USING ERRCODE = '23514';
    END IF;

    IF linked_question.question_kind <> 'standard' OR NOT linked_question.is_nps THEN
      RAISE EXCEPTION 'Vínculos NPS exigem pergunta NPS padrão.' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'INSERT' THEN
      IF linked_question.scope <> 'selected_sectors' OR NEW.assignment_source <> 'specific' THEN
        RAISE EXCEPTION 'Vínculos NPS novos exigem override específico de pergunta com escopo setorial.' USING ERRCODE = '23514';
      END IF;
    ELSIF (NEW.question_id IS DISTINCT FROM OLD.question_id
           OR NEW.assignment_source IS DISTINCT FROM OLD.assignment_source
           OR (NEW.ended_at IS NULL AND OLD.ended_at IS NOT NULL))
      AND (linked_question.scope <> 'selected_sectors' OR NEW.assignment_source <> 'specific') THEN
      RAISE EXCEPTION 'Não é permitido reativar ou alterar vínculo NPS histórico incompatível.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: __drizzle_migrations; Type: TABLE; Schema: drizzle; Owner: -
--

CREATE TABLE drizzle.__drizzle_migrations (
    id integer NOT NULL,
    hash text NOT NULL,
    created_at bigint
);
ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN id SET (pg_attver=26724392);
ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN hash SET (pg_attver=26724392);
ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN created_at SET (pg_attver=26724392);


--
-- Name: __drizzle_migrations_id_seq; Type: SEQUENCE; Schema: drizzle; Owner: -
--

CREATE SEQUENCE drizzle.__drizzle_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: __drizzle_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: drizzle; Owner: -
--

ALTER SEQUENCE drizzle.__drizzle_migrations_id_seq OWNED BY drizzle.__drizzle_migrations.id;


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id integer NOT NULL,
    actor_user_id integer,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id integer,
    old_values jsonb,
    new_values jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN id SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN actor_user_id SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN action SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN entity_type SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN entity_id SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN old_values SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN new_values SET (pg_attver=26798240);
ALTER TABLE ONLY public.audit_logs ALTER COLUMN created_at SET (pg_attver=26798240);


--
-- Name: audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.audit_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_refresh_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_refresh_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    token_hash text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    replaced_by_token_id uuid,
    CONSTRAINT auth_refresh_tokens_consumed_check CHECK (((consumed_at IS NULL) OR (consumed_at >= issued_at))),
    CONSTRAINT auth_refresh_tokens_expiry_check CHECK ((expires_at > issued_at)),
    CONSTRAINT auth_refresh_tokens_not_self_replaced_check CHECK (((replaced_by_token_id IS NULL) OR (replaced_by_token_id <> id)))
);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN id SET (pg_attver=26815000);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN session_id SET (pg_attver=26815000);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN token_hash SET (pg_attver=26815000);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN issued_at SET (pg_attver=26815000);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN expires_at SET (pg_attver=26815000);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN consumed_at SET (pg_attver=26815000);
ALTER TABLE ONLY public.auth_refresh_tokens ALTER COLUMN replaced_by_token_id SET (pg_attver=26815000);


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id integer NOT NULL,
    csrf_token text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT auth_sessions_csrf_token_length_check CHECK ((length(csrf_token) >= 32)),
    CONSTRAINT auth_sessions_expiry_check CHECK ((expires_at > created_at))
);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN id SET (pg_attver=26879200);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN user_id SET (pg_attver=26879200);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN csrf_token SET (pg_attver=26879200);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN created_at SET (pg_attver=26879200);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN last_used_at SET (pg_attver=26879200);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN expires_at SET (pg_attver=26879200);
ALTER TABLE ONLY public.auth_sessions ALTER COLUMN revoked_at SET (pg_attver=26879200);


--
-- Name: content_page_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_page_versions (
    id integer NOT NULL,
    page_id integer NOT NULL,
    version_number integer NOT NULL,
    content text NOT NULL,
    is_current boolean DEFAULT true NOT NULL,
    created_by_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT content_page_version_number_check CHECK ((version_number >= 1))
);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN id SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN page_id SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN version_number SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN content SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN is_current SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN created_by_user_id SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN created_at SET (pg_attver=26895488);
ALTER TABLE ONLY public.content_page_versions ALTER COLUMN published_at SET (pg_attver=26895488);


--
-- Name: content_page_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.content_page_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.content_page_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: content_pages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_pages (
    id integer NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    created_by_user_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.content_pages ALTER COLUMN id SET (pg_attver=26922472);
ALTER TABLE ONLY public.content_pages ALTER COLUMN slug SET (pg_attver=26922472);
ALTER TABLE ONLY public.content_pages ALTER COLUMN title SET (pg_attver=26922472);
ALTER TABLE ONLY public.content_pages ALTER COLUMN created_by_user_id SET (pg_attver=26922472);
ALTER TABLE ONLY public.content_pages ALTER COLUMN created_at SET (pg_attver=26922472);
ALTER TABLE ONLY public.content_pages ALTER COLUMN updated_at SET (pg_attver=26922472);


--
-- Name: content_pages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.content_pages ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.content_pages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: dashboard_dirty_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dashboard_dirty_groups (
    id integer NOT NULL,
    summary_type public.dashboard_summary_type NOT NULL,
    hour_bucket timestamp with time zone NOT NULL,
    sector_id integer NOT NULL,
    shift_range_id integer NOT NULL,
    question_id integer,
    question_version_id integer,
    ticket_type public.ombudsman_ticket_type,
    ticket_status public.ombudsman_ticket_status,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dashboard_dirty_group_shape_check CHECK ((((summary_type = 'answers'::public.dashboard_summary_type) AND (question_id IS NOT NULL) AND (question_version_id IS NOT NULL) AND (ticket_type IS NULL) AND (ticket_status IS NULL)) OR ((summary_type = 'sessions'::public.dashboard_summary_type) AND (question_id IS NULL) AND (question_version_id IS NULL) AND (ticket_type IS NULL) AND (ticket_status IS NULL)) OR ((summary_type = 'ombudsman'::public.dashboard_summary_type) AND (question_id IS NULL) AND (question_version_id IS NULL) AND (ticket_type IS NOT NULL) AND (ticket_status IS NOT NULL))))
);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN id SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN summary_type SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN hour_bucket SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN sector_id SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN shift_range_id SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN question_id SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN question_version_id SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN ticket_type SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN ticket_status SET (pg_attver=26939808);
ALTER TABLE ONLY public.dashboard_dirty_groups ALTER COLUMN queued_at SET (pg_attver=26939808);


--
-- Name: dashboard_dirty_groups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.dashboard_dirty_groups ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.dashboard_dirty_groups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: dashboard_summary_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dashboard_summary_state (
    singleton_id smallint DEFAULT 1 NOT NULL,
    last_refreshed_at timestamp with time zone,
    last_closed_hour timestamp with time zone,
    CONSTRAINT dashboard_summary_state_singleton_check CHECK ((singleton_id = 1))
);
ALTER TABLE ONLY public.dashboard_summary_state ALTER COLUMN singleton_id SET (pg_attver=26954960);
ALTER TABLE ONLY public.dashboard_summary_state ALTER COLUMN last_refreshed_at SET (pg_attver=26954960);
ALTER TABLE ONLY public.dashboard_summary_state ALTER COLUMN last_closed_hour SET (pg_attver=26954960);


--
-- Name: employee_shift_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_shift_assignments (
    id integer NOT NULL,
    shift_sheet_version_id integer NOT NULL,
    sector_id integer NOT NULL,
    shift_range_id integer NOT NULL,
    employee_id integer,
    work_date date,
    day_of_week smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    employee_code text NOT NULL,
    employee_name text NOT NULL,
    CONSTRAINT employee_shift_code_nonempty_check CHECK ((btrim(employee_code) <> ''::text)),
    CONSTRAINT employee_shift_date_or_weekday_check CHECK ((((work_date IS NOT NULL) AND (day_of_week IS NULL)) OR ((work_date IS NULL) AND (day_of_week IS NOT NULL)))),
    CONSTRAINT employee_shift_name_nonempty_check CHECK ((btrim(employee_name) <> ''::text)),
    CONSTRAINT employee_shift_weekday_check CHECK (((day_of_week IS NULL) OR ((day_of_week >= 1) AND (day_of_week <= 7))))
);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN id SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN shift_sheet_version_id SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN sector_id SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN shift_range_id SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN employee_id SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN work_date SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN day_of_week SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN created_at SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN employee_code SET (pg_attver=26963288);
ALTER TABLE ONLY public.employee_shift_assignments ALTER COLUMN employee_name SET (pg_attver=26963288);


--
-- Name: employee_shift_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.employee_shift_assignments ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.employee_shift_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employees (
    id integer NOT NULL,
    employee_code text NOT NULL,
    full_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);
ALTER TABLE ONLY public.employees ALTER COLUMN id SET (pg_attver=27010728);
ALTER TABLE ONLY public.employees ALTER COLUMN employee_code SET (pg_attver=27010728);
ALTER TABLE ONLY public.employees ALTER COLUMN full_name SET (pg_attver=27010728);
ALTER TABLE ONLY public.employees ALTER COLUMN created_at SET (pg_attver=27010728);
ALTER TABLE ONLY public.employees ALTER COLUMN updated_at SET (pg_attver=27010728);
ALTER TABLE ONLY public.employees ALTER COLUMN deleted_at SET (pg_attver=27010728);


--
-- Name: employees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.employees ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.employees_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: home_survey_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.home_survey_answers (
    response_id uuid NOT NULL,
    question_id integer NOT NULL,
    status public.answer_status NOT NULL,
    score integer,
    campaign_id uuid NOT NULL,
    CONSTRAINT home_survey_answers_check CHECK ((((status = 'skipped'::public.answer_status) AND (score IS NULL)) OR ((status = 'answered'::public.answer_status) AND ((score >= 0) AND (score <= 10)))))
);
ALTER TABLE ONLY public.home_survey_answers ALTER COLUMN response_id SET (pg_attver=27028440);
ALTER TABLE ONLY public.home_survey_answers ALTER COLUMN question_id SET (pg_attver=27028440);
ALTER TABLE ONLY public.home_survey_answers ALTER COLUMN status SET (pg_attver=27028440);
ALTER TABLE ONLY public.home_survey_answers ALTER COLUMN score SET (pg_attver=27028440);
ALTER TABLE ONLY public.home_survey_answers ALTER COLUMN campaign_id SET (pg_attver=27028440);


--
-- Name: home_survey_campaign_sectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.home_survey_campaign_sectors (
    campaign_id uuid NOT NULL,
    sector_id integer NOT NULL,
    form_version_id integer NOT NULL
);
ALTER TABLE ONLY public.home_survey_campaign_sectors ALTER COLUMN campaign_id SET (pg_attver=27036112);
ALTER TABLE ONLY public.home_survey_campaign_sectors ALTER COLUMN sector_id SET (pg_attver=27036112);
ALTER TABLE ONLY public.home_survey_campaign_sectors ALTER COLUMN form_version_id SET (pg_attver=27036112);


--
-- Name: home_survey_campaigns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.home_survey_campaigns (
    id uuid NOT NULL,
    name text NOT NULL,
    created_by_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT home_survey_campaigns_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 160)))
);
ALTER TABLE ONLY public.home_survey_campaigns ALTER COLUMN id SET (pg_attver=27040640);
ALTER TABLE ONLY public.home_survey_campaigns ALTER COLUMN name SET (pg_attver=27040640);
ALTER TABLE ONLY public.home_survey_campaigns ALTER COLUMN created_by_user_id SET (pg_attver=27040640);
ALTER TABLE ONLY public.home_survey_campaigns ALTER COLUMN created_at SET (pg_attver=27040640);


--
-- Name: home_survey_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.home_survey_invites (
    id uuid NOT NULL,
    campaign_id uuid NOT NULL,
    token_hash text NOT NULL,
    token_ciphertext text NOT NULL,
    created_by_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    expires_at timestamp with time zone,
    responded_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT home_survey_invites_check CHECK (((sent_at IS NULL) = (expires_at IS NULL))),
    CONSTRAINT home_survey_invites_check1 CHECK (((sent_at IS NULL) OR (expires_at = (sent_at + '48:00:00'::interval)))),
    CONSTRAINT home_survey_invites_check2 CHECK (((responded_at IS NULL) OR (sent_at IS NOT NULL))),
    CONSTRAINT home_survey_invites_token_hash_check CHECK ((length(token_hash) = 64))
);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN id SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN campaign_id SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN token_hash SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN token_ciphertext SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN created_by_user_id SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN created_at SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN sent_at SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN expires_at SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN responded_at SET (pg_attver=27060136);
ALTER TABLE ONLY public.home_survey_invites ALTER COLUMN revoked_at SET (pg_attver=27060136);


--
-- Name: home_survey_questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.home_survey_questions (
    id integer NOT NULL,
    campaign_id uuid NOT NULL,
    sector_id integer NOT NULL,
    form_version_id integer NOT NULL,
    question_id integer NOT NULL,
    question_version_id integer NOT NULL,
    text text NOT NULL,
    "position" integer NOT NULL,
    is_nps boolean NOT NULL,
    question_kind public.question_kind NOT NULL,
    CONSTRAINT home_survey_questions_position_check CHECK (("position" > 0))
);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN id SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN campaign_id SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN sector_id SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN form_version_id SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN question_id SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN question_version_id SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN text SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN "position" SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN is_nps SET (pg_attver=27088152);
ALTER TABLE ONLY public.home_survey_questions ALTER COLUMN question_kind SET (pg_attver=27088152);


--
-- Name: home_survey_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_questions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.home_survey_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: home_survey_responses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.home_survey_responses (
    id uuid NOT NULL,
    invite_id uuid NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    campaign_id uuid NOT NULL
);
ALTER TABLE ONLY public.home_survey_responses ALTER COLUMN id SET (pg_attver=27108880);
ALTER TABLE ONLY public.home_survey_responses ALTER COLUMN invite_id SET (pg_attver=27108880);
ALTER TABLE ONLY public.home_survey_responses ALTER COLUMN completed_at SET (pg_attver=27108880);
ALTER TABLE ONLY public.home_survey_responses ALTER COLUMN campaign_id SET (pg_attver=27108880);


--
-- Name: hourly_answer_summaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hourly_answer_summaries (
    hour_bucket timestamp with time zone NOT NULL,
    sector_id integer NOT NULL,
    shift_range_id integer NOT NULL,
    question_id integer NOT NULL,
    question_version_id integer NOT NULL,
    score_0_count bigint DEFAULT 0 NOT NULL,
    score_1_count bigint DEFAULT 0 NOT NULL,
    score_2_count bigint DEFAULT 0 NOT NULL,
    score_3_count bigint DEFAULT 0 NOT NULL,
    score_4_count bigint DEFAULT 0 NOT NULL,
    score_5_count bigint DEFAULT 0 NOT NULL,
    score_6_count bigint DEFAULT 0 NOT NULL,
    score_7_count bigint DEFAULT 0 NOT NULL,
    score_8_count bigint DEFAULT 0 NOT NULL,
    score_9_count bigint DEFAULT 0 NOT NULL,
    score_10_count bigint DEFAULT 0 NOT NULL,
    skipped_count bigint DEFAULT 0 NOT NULL,
    recalculated_at timestamp with time zone
);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN hour_bucket SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN sector_id SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN shift_range_id SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN question_id SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN question_version_id SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_0_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_1_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_2_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_3_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_4_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_5_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_6_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_7_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_8_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_9_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN score_10_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN skipped_count SET (pg_attver=27114368);
ALTER TABLE ONLY public.hourly_answer_summaries ALTER COLUMN recalculated_at SET (pg_attver=27114368);


--
-- Name: hourly_ombudsman_summaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hourly_ombudsman_summaries (
    hour_bucket timestamp with time zone NOT NULL,
    sector_id integer NOT NULL,
    shift_range_id integer NOT NULL,
    ticket_type public.ombudsman_ticket_type NOT NULL,
    ticket_status public.ombudsman_ticket_status NOT NULL,
    ticket_count bigint DEFAULT 0 NOT NULL,
    recalculated_at timestamp with time zone,
    CONSTRAINT hourly_ombudsman_summary_count_check CHECK ((ticket_count >= 0))
);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN hour_bucket SET (pg_attver=27138800);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN sector_id SET (pg_attver=27138800);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN shift_range_id SET (pg_attver=27138800);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN ticket_type SET (pg_attver=27138800);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN ticket_status SET (pg_attver=27138800);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN ticket_count SET (pg_attver=27138800);
ALTER TABLE ONLY public.hourly_ombudsman_summaries ALTER COLUMN recalculated_at SET (pg_attver=27138800);


--
-- Name: hourly_session_summaries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hourly_session_summaries (
    hour_bucket timestamp with time zone NOT NULL,
    sector_id integer NOT NULL,
    shift_range_id integer NOT NULL,
    complete_count bigint DEFAULT 0 NOT NULL,
    incomplete_count bigint DEFAULT 0 NOT NULL,
    abandoned_count bigint DEFAULT 0 NOT NULL,
    recalculated_at timestamp with time zone,
    CONSTRAINT hourly_session_summary_counts_check CHECK (((complete_count >= 0) AND (incomplete_count >= 0) AND (abandoned_count >= 0)))
);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN hour_bucket SET (pg_attver=27147408);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN sector_id SET (pg_attver=27147408);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN shift_range_id SET (pg_attver=27147408);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN complete_count SET (pg_attver=27147408);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN incomplete_count SET (pg_attver=27147408);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN abandoned_count SET (pg_attver=27147408);
ALTER TABLE ONLY public.hourly_session_summaries ALTER COLUMN recalculated_at SET (pg_attver=27147408);


--
-- Name: ombudsman_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ombudsman_notes (
    id integer NOT NULL,
    ticket_id integer NOT NULL,
    author_user_id integer NOT NULL,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.ombudsman_notes ALTER COLUMN id SET (pg_attver=27158792);
ALTER TABLE ONLY public.ombudsman_notes ALTER COLUMN ticket_id SET (pg_attver=27158792);
ALTER TABLE ONLY public.ombudsman_notes ALTER COLUMN author_user_id SET (pg_attver=27158792);
ALTER TABLE ONLY public.ombudsman_notes ALTER COLUMN note SET (pg_attver=27158792);
ALTER TABLE ONLY public.ombudsman_notes ALTER COLUMN created_at SET (pg_attver=27158792);


--
-- Name: ombudsman_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.ombudsman_notes ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.ombudsman_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: ombudsman_notification_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ombudsman_notification_state (
    user_id integer NOT NULL,
    unseen_count integer DEFAULT 0 NOT NULL,
    toasts_enabled boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ombudsman_notification_state_unseen_count_check CHECK ((unseen_count >= 0))
);
ALTER TABLE ONLY public.ombudsman_notification_state ALTER COLUMN user_id SET (pg_attver=61622096);
ALTER TABLE ONLY public.ombudsman_notification_state ALTER COLUMN unseen_count SET (pg_attver=61622096);
ALTER TABLE ONLY public.ombudsman_notification_state ALTER COLUMN toasts_enabled SET (pg_attver=61622096);
ALTER TABLE ONLY public.ombudsman_notification_state ALTER COLUMN updated_at SET (pg_attver=61622096);


--
-- Name: ombudsman_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ombudsman_tickets (
    id integer NOT NULL,
    sector_id integer NOT NULL,
    shift_sheet_version_id integer,
    shift_range_id integer,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    ticket_type public.ombudsman_ticket_type NOT NULL,
    status public.ombudsman_ticket_status DEFAULT 'open'::public.ombudsman_ticket_status NOT NULL,
    body character varying(300) NOT NULL,
    phone_normalized character varying(20),
    accepted_policy_version_id integer NOT NULL,
    policy_accepted_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ombudsman_ticket_contact_requires_phone CHECK ((((status)::text <> ALL (ARRAY['contact_attempt'::text, 'contact_failed'::text])) OR (phone_normalized IS NOT NULL))),
    CONSTRAINT ombudsman_ticket_range_requires_version CHECK (((shift_range_id IS NULL) OR (shift_sheet_version_id IS NOT NULL)))
);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN id SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN sector_id SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN shift_sheet_version_id SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN shift_range_id SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN occurred_at SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN ticket_type SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN status SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN body SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN phone_normalized SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN accepted_policy_version_id SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN policy_accepted_at SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN created_at SET (pg_attver=27177808);
ALTER TABLE ONLY public.ombudsman_tickets ALTER COLUMN updated_at SET (pg_attver=27177808);


--
-- Name: ombudsman_tickets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.ombudsman_tickets ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.ombudsman_tickets_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    id integer NOT NULL,
    code text NOT NULL,
    description text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.permissions ALTER COLUMN id SET (pg_attver=27197848);
ALTER TABLE ONLY public.permissions ALTER COLUMN code SET (pg_attver=27197848);
ALTER TABLE ONLY public.permissions ALTER COLUMN description SET (pg_attver=27197848);
ALTER TABLE ONLY public.permissions ALTER COLUMN created_at SET (pg_attver=27197848);


--
-- Name: permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.permissions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.permissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: question_sector_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.question_sector_assignments (
    id integer NOT NULL,
    question_id integer NOT NULL,
    sector_id integer NOT NULL,
    assignment_source public.question_assignment_source NOT NULL,
    display_order integer NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_by_user_id integer,
    ended_at timestamp with time zone,
    CONSTRAINT question_sector_assignment_dates_check CHECK (((ended_at IS NULL) OR (ended_at >= assigned_at))),
    CONSTRAINT question_sector_assignment_order_check CHECK ((display_order >= 1))
);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN id SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN question_id SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN sector_id SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN assignment_source SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN display_order SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN assigned_at SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN assigned_by_user_id SET (pg_attver=27214264);
ALTER TABLE ONLY public.question_sector_assignments ALTER COLUMN ended_at SET (pg_attver=27214264);


--
-- Name: question_sector_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.question_sector_assignments ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.question_sector_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: question_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.question_versions (
    id integer NOT NULL,
    question_id integer NOT NULL,
    version_number integer NOT NULL,
    text text NOT NULL,
    is_current boolean DEFAULT true NOT NULL,
    created_by_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT question_versions_number_positive_check CHECK ((version_number >= 1))
);
ALTER TABLE ONLY public.question_versions ALTER COLUMN id SET (pg_attver=27228680);
ALTER TABLE ONLY public.question_versions ALTER COLUMN question_id SET (pg_attver=27228680);
ALTER TABLE ONLY public.question_versions ALTER COLUMN version_number SET (pg_attver=27228680);
ALTER TABLE ONLY public.question_versions ALTER COLUMN text SET (pg_attver=27228680);
ALTER TABLE ONLY public.question_versions ALTER COLUMN is_current SET (pg_attver=27228680);
ALTER TABLE ONLY public.question_versions ALTER COLUMN created_by_user_id SET (pg_attver=27228680);
ALTER TABLE ONLY public.question_versions ALTER COLUMN created_at SET (pg_attver=27228680);


--
-- Name: question_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.question_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.question_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.questions (
    id integer NOT NULL,
    question_kind public.question_kind NOT NULL,
    scope public.question_scope NOT NULL,
    sector_id integer,
    is_nps boolean DEFAULT false NOT NULL,
    display_order integer DEFAULT 1 NOT NULL,
    created_by_user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT questions_kind_scope_check CHECK ((((question_kind = 'sector'::public.question_kind) AND (sector_id IS NOT NULL) AND (scope = 'sector_only'::public.question_scope) AND (is_nps = false)) OR ((question_kind = 'standard'::public.question_kind) AND (sector_id IS NULL) AND (scope = ANY (ARRAY['all_sectors'::public.question_scope, 'selected_sectors'::public.question_scope]))))),
    CONSTRAINT questions_order_positive_check CHECK ((display_order >= 1))
);
ALTER TABLE ONLY public.questions ALTER COLUMN id SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN question_kind SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN scope SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN sector_id SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN is_nps SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN display_order SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN created_by_user_id SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN created_at SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN updated_at SET (pg_attver=27248016);
ALTER TABLE ONLY public.questions ALTER COLUMN deleted_at SET (pg_attver=27248016);


--
-- Name: questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.questions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: report_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.report_jobs (
    id uuid NOT NULL,
    owner_user_id integer NOT NULL,
    owner_role text NOT NULL,
    request jsonb NOT NULL,
    fingerprint text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_until timestamp with time zone,
    error_message text,
    content bytea,
    content_length integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL,
    CONSTRAINT report_jobs_attempts_check CHECK (((attempts >= 0) AND (attempts <= 3))),
    CONSTRAINT report_jobs_check CHECK (((status = 'completed'::text) = (content IS NOT NULL))),
    CONSTRAINT report_jobs_check1 CHECK (((content IS NULL) = (content_length IS NULL))),
    CONSTRAINT report_jobs_content_length_check CHECK (((content_length >= 0) AND (content_length <= 10485760))),
    CONSTRAINT report_jobs_owner_role_check CHECK ((owner_role = ANY (ARRAY['superuser'::text, 'sector_manager'::text]))),
    CONSTRAINT report_jobs_request_check CHECK ((jsonb_typeof(request) = 'object'::text)),
    CONSTRAINT report_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'expired'::text])))
);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN id SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN owner_user_id SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN owner_role SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN request SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN fingerprint SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN status SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN attempts SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN next_attempt_at SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN lease_until SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN error_message SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN content SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN content_length SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN created_at SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN updated_at SET (pg_attver=27266248);
ALTER TABLE ONLY public.report_jobs ALTER COLUMN expires_at SET (pg_attver=27266248);


--
-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    role_id integer NOT NULL,
    permission_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.role_permissions ALTER COLUMN role_id SET (pg_attver=27304816);
ALTER TABLE ONLY public.role_permissions ALTER COLUMN permission_id SET (pg_attver=27304816);
ALTER TABLE ONLY public.role_permissions ALTER COLUMN created_at SET (pg_attver=27304816);


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id integer NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.roles ALTER COLUMN id SET (pg_attver=27309960);
ALTER TABLE ONLY public.roles ALTER COLUMN code SET (pg_attver=27309960);
ALTER TABLE ONLY public.roles ALTER COLUMN name SET (pg_attver=27309960);
ALTER TABLE ONLY public.roles ALTER COLUMN created_at SET (pg_attver=27309960);
ALTER TABLE ONLY public.roles ALTER COLUMN updated_at SET (pg_attver=27309960);


--
-- Name: roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.roles ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: sector_current_forms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sector_current_forms (
    sector_id integer NOT NULL,
    form_version_id integer NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    CONSTRAINT sector_current_forms_revision_check CHECK ((revision >= 0))
);
ALTER TABLE ONLY public.sector_current_forms ALTER COLUMN sector_id SET (pg_attver=27326624);
ALTER TABLE ONLY public.sector_current_forms ALTER COLUMN form_version_id SET (pg_attver=27326624);
ALTER TABLE ONLY public.sector_current_forms ALTER COLUMN revision SET (pg_attver=27326624);


--
-- Name: sector_nps_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sector_nps_assignments (
    id integer NOT NULL,
    sector_id integer NOT NULL,
    question_id integer NOT NULL,
    assignment_source public.nps_assignment_source NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_by_user_id integer,
    ended_at timestamp with time zone,
    CONSTRAINT sector_nps_assignment_dates_check CHECK (((ended_at IS NULL) OR (ended_at >= assigned_at)))
);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN id SET (pg_attver=27333520);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN sector_id SET (pg_attver=27333520);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN question_id SET (pg_attver=27333520);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN assignment_source SET (pg_attver=27333520);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN assigned_at SET (pg_attver=27333520);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN assigned_by_user_id SET (pg_attver=27333520);
ALTER TABLE ONLY public.sector_nps_assignments ALTER COLUMN ended_at SET (pg_attver=27333520);


--
-- Name: sector_nps_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sector_nps_assignments ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sector_nps_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: sector_shift_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sector_shift_days (
    shift_sheet_version_id integer NOT NULL,
    sector_id integer NOT NULL,
    day_of_week smallint NOT NULL,
    is_closed boolean NOT NULL,
    CONSTRAINT sector_shift_days_day_of_week_check CHECK (((day_of_week >= 1) AND (day_of_week <= 7)))
);
ALTER TABLE ONLY public.sector_shift_days ALTER COLUMN shift_sheet_version_id SET (pg_attver=27347032);
ALTER TABLE ONLY public.sector_shift_days ALTER COLUMN sector_id SET (pg_attver=27347032);
ALTER TABLE ONLY public.sector_shift_days ALTER COLUMN day_of_week SET (pg_attver=27347032);
ALTER TABLE ONLY public.sector_shift_days ALTER COLUMN is_closed SET (pg_attver=27347032);


--
-- Name: sector_shift_ranges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sector_shift_ranges (
    id integer NOT NULL,
    shift_sheet_version_id integer NOT NULL,
    sector_id integer NOT NULL,
    shift_name text NOT NULL,
    starts_at time without time zone NOT NULL,
    ends_at time without time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    day_of_week smallint,
    CONSTRAINT sector_shift_range_nonzero_check CHECK ((starts_at <> ends_at)),
    CONSTRAINT sector_shift_range_weekday_check CHECK ((((day_of_week >= 1) AND (day_of_week <= 7)) OR (day_of_week IS NULL)))
);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN id SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN shift_sheet_version_id SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN sector_id SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN shift_name SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN starts_at SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN ends_at SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN created_at SET (pg_attver=27353864);
ALTER TABLE ONLY public.sector_shift_ranges ALTER COLUMN day_of_week SET (pg_attver=27353864);


--
-- Name: sector_shift_ranges_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sector_shift_ranges ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sector_shift_ranges_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: sectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sectors (
    id integer NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    created_by_user_id integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);
ALTER TABLE ONLY public.sectors ALTER COLUMN id SET (pg_attver=27375280);
ALTER TABLE ONLY public.sectors ALTER COLUMN code SET (pg_attver=27375280);
ALTER TABLE ONLY public.sectors ALTER COLUMN name SET (pg_attver=27375280);
ALTER TABLE ONLY public.sectors ALTER COLUMN created_by_user_id SET (pg_attver=27375280);
ALTER TABLE ONLY public.sectors ALTER COLUMN created_at SET (pg_attver=27375280);
ALTER TABLE ONLY public.sectors ALTER COLUMN updated_at SET (pg_attver=27375280);
ALTER TABLE ONLY public.sectors ALTER COLUMN deleted_at SET (pg_attver=27375280);


--
-- Name: sectors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.sectors ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.sectors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: shift_sheet_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shift_sheet_versions (
    id integer NOT NULL,
    version_number integer NOT NULL,
    uploaded_by_user_id integer,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    is_current boolean DEFAULT false NOT NULL,
    csv_format smallint DEFAULT 1 NOT NULL,
    CONSTRAINT shift_sheet_csv_format_check CHECK ((csv_format = ANY (ARRAY[1, 2]))),
    CONSTRAINT shift_sheet_version_number_check CHECK ((version_number >= 1))
);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN id SET (pg_attver=27391832);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN version_number SET (pg_attver=27391832);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN uploaded_by_user_id SET (pg_attver=27391832);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN uploaded_at SET (pg_attver=27391832);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN valid_from SET (pg_attver=27391832);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN is_current SET (pg_attver=27391832);
ALTER TABLE ONLY public.shift_sheet_versions ALTER COLUMN csv_format SET (pg_attver=27391832);


--
-- Name: shift_sheet_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.shift_sheet_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.shift_sheet_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: shift_upload_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shift_upload_attempts (
    id integer NOT NULL,
    uploaded_by_user_id integer NOT NULL,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    result public.shift_upload_result NOT NULL,
    resulting_version_id integer,
    validation_errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT shift_upload_result_version_check CHECK ((((result = 'accepted'::public.shift_upload_result) AND (resulting_version_id IS NOT NULL)) OR ((result = 'rejected'::public.shift_upload_result) AND (resulting_version_id IS NULL))))
);
ALTER TABLE ONLY public.shift_upload_attempts ALTER COLUMN id SET (pg_attver=27409368);
ALTER TABLE ONLY public.shift_upload_attempts ALTER COLUMN uploaded_by_user_id SET (pg_attver=27409368);
ALTER TABLE ONLY public.shift_upload_attempts ALTER COLUMN attempted_at SET (pg_attver=27409368);
ALTER TABLE ONLY public.shift_upload_attempts ALTER COLUMN result SET (pg_attver=27409368);
ALTER TABLE ONLY public.shift_upload_attempts ALTER COLUMN resulting_version_id SET (pg_attver=27409368);
ALTER TABLE ONLY public.shift_upload_attempts ALTER COLUMN validation_errors SET (pg_attver=27409368);


--
-- Name: shift_upload_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.shift_upload_attempts ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.shift_upload_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: submission_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_answers (
    id integer NOT NULL,
    session_question_id integer NOT NULL,
    status public.answer_status NOT NULL,
    score integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT submission_answer_status_score_check CHECK ((((status = 'answered'::public.answer_status) AND (score IS NOT NULL)) OR ((status = 'skipped'::public.answer_status) AND (score IS NULL))))
);
ALTER TABLE ONLY public.submission_answers ALTER COLUMN id SET (pg_attver=27463328);
ALTER TABLE ONLY public.submission_answers ALTER COLUMN session_question_id SET (pg_attver=27463328);
ALTER TABLE ONLY public.submission_answers ALTER COLUMN status SET (pg_attver=27463328);
ALTER TABLE ONLY public.submission_answers ALTER COLUMN score SET (pg_attver=27463328);
ALTER TABLE ONLY public.submission_answers ALTER COLUMN created_at SET (pg_attver=27463328);
ALTER TABLE ONLY public.submission_answers ALTER COLUMN updated_at SET (pg_attver=27463328);


--
-- Name: submission_answers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.submission_answers ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.submission_answers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: submission_form_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_form_answers (
    session_id uuid NOT NULL,
    form_version_id integer NOT NULL,
    question_id integer NOT NULL,
    question_version_id integer NOT NULL,
    status public.answer_status NOT NULL,
    score integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT submission_form_answer_score_check CHECK ((((status = 'skipped'::public.answer_status) AND (score IS NULL)) OR ((status = 'answered'::public.answer_status) AND (score IS NOT NULL) AND ((score >= 0) AND (score <= 10)))))
);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN session_id SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN form_version_id SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN question_id SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN question_version_id SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN status SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN score SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN created_at SET (pg_attver=27478608);
ALTER TABLE ONLY public.submission_form_answers ALTER COLUMN updated_at SET (pg_attver=27478608);


--
-- Name: submission_form_draft_questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_form_draft_questions (
    id integer NOT NULL,
    draft_id integer NOT NULL,
    question_id integer,
    source_question_version_id integer,
    "position" integer NOT NULL,
    question_kind public.question_kind NOT NULL,
    is_nps boolean NOT NULL,
    text text NOT NULL,
    CONSTRAINT submission_form_draft_questions_check CHECK ((((question_id IS NULL) AND (source_question_version_id IS NULL)) OR ((question_id IS NOT NULL) AND (source_question_version_id IS NOT NULL)))),
    CONSTRAINT submission_form_draft_questions_position_check CHECK (("position" > 0)),
    CONSTRAINT submission_form_draft_questions_text_check CHECK (((length(btrim(text)) >= 1) AND (length(btrim(text)) <= 2000)))
);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN id SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN draft_id SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN question_id SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN source_question_version_id SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN "position" SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN question_kind SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN is_nps SET (pg_attver=27488384);
ALTER TABLE ONLY public.submission_form_draft_questions ALTER COLUMN text SET (pg_attver=27488384);


--
-- Name: submission_form_draft_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_draft_questions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.submission_form_draft_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: submission_form_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_form_drafts (
    id integer NOT NULL,
    sector_id integer NOT NULL,
    base_form_version_id integer,
    revision integer DEFAULT 1 NOT NULL,
    updated_by_user_id integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT submission_form_drafts_revision_check CHECK ((revision > 0))
);
ALTER TABLE ONLY public.submission_form_drafts ALTER COLUMN id SET (pg_attver=27511032);
ALTER TABLE ONLY public.submission_form_drafts ALTER COLUMN sector_id SET (pg_attver=27511032);
ALTER TABLE ONLY public.submission_form_drafts ALTER COLUMN base_form_version_id SET (pg_attver=27511032);
ALTER TABLE ONLY public.submission_form_drafts ALTER COLUMN revision SET (pg_attver=27511032);
ALTER TABLE ONLY public.submission_form_drafts ALTER COLUMN updated_by_user_id SET (pg_attver=27511032);
ALTER TABLE ONLY public.submission_form_drafts ALTER COLUMN updated_at SET (pg_attver=27511032);


--
-- Name: submission_form_drafts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_drafts ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.submission_form_drafts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: submission_form_questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_form_questions (
    form_version_id integer NOT NULL,
    question_id integer NOT NULL,
    question_version_id integer NOT NULL,
    "position" integer NOT NULL,
    question_kind public.question_kind NOT NULL,
    is_nps boolean NOT NULL,
    text text NOT NULL,
    CONSTRAINT submission_form_questions_position_check CHECK (("position" > 0))
);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN form_version_id SET (pg_attver=27523896);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN question_id SET (pg_attver=27523896);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN question_version_id SET (pg_attver=27523896);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN "position" SET (pg_attver=27523896);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN question_kind SET (pg_attver=27523896);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN is_nps SET (pg_attver=27523896);
ALTER TABLE ONLY public.submission_form_questions ALTER COLUMN text SET (pg_attver=27523896);


--
-- Name: submission_form_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_form_versions (
    id integer NOT NULL,
    sector_id integer NOT NULL,
    version_number integer NOT NULL,
    fingerprint text NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT submission_form_versions_version_number_check CHECK ((version_number > 0))
);
ALTER TABLE ONLY public.submission_form_versions ALTER COLUMN id SET (pg_attver=27537152);
ALTER TABLE ONLY public.submission_form_versions ALTER COLUMN sector_id SET (pg_attver=27537152);
ALTER TABLE ONLY public.submission_form_versions ALTER COLUMN version_number SET (pg_attver=27537152);
ALTER TABLE ONLY public.submission_form_versions ALTER COLUMN fingerprint SET (pg_attver=27537152);
ALTER TABLE ONLY public.submission_form_versions ALTER COLUMN published_at SET (pg_attver=27537152);


--
-- Name: submission_form_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_versions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.submission_form_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: submission_session_questions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_session_questions (
    id integer NOT NULL,
    session_id uuid NOT NULL,
    question_id integer NOT NULL,
    question_version_id integer NOT NULL,
    "position" integer NOT NULL,
    question_kind public.question_kind NOT NULL,
    is_nps boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT submission_session_question_position_check CHECK (("position" >= 1))
);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN id SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN session_id SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN question_id SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN question_version_id SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN "position" SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN question_kind SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN is_nps SET (pg_attver=27554040);
ALTER TABLE ONLY public.submission_session_questions ALTER COLUMN created_at SET (pg_attver=27554040);


--
-- Name: submission_session_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.submission_session_questions ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.submission_session_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: submission_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.submission_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sector_id integer NOT NULL,
    shift_sheet_version_id integer,
    shift_range_id integer,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    last_activity_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    status public.submission_status DEFAULT 'incomplete'::public.submission_status NOT NULL,
    form_version_id integer,
    expires_at timestamp with time zone,
    refresh_count smallint DEFAULT 0 NOT NULL,
    capability_hash bytea NOT NULL,
    last_reached_question_id integer,
    last_reached_question_version_id integer,
    end_reason text,
    CONSTRAINT submission_dropout_question_pair CHECK (((last_reached_question_id IS NULL) = (last_reached_question_version_id IS NULL))),
    CONSTRAINT submission_session_activity_check CHECK ((last_activity_at >= started_at)),
    CONSTRAINT submission_session_complete_end_check CHECK (((status <> 'complete'::public.submission_status) OR (ended_at IS NOT NULL))),
    CONSTRAINT submission_session_end_check CHECK (((ended_at IS NULL) OR (ended_at >= started_at))),
    CONSTRAINT submission_sessions_capability_hash_length_check CHECK ((octet_length(capability_hash) = 32)),
    CONSTRAINT submission_sessions_end_reason_check CHECK ((end_reason = ANY (ARRAY['closed'::text, 'timeout'::text, 'restart'::text]))),
    CONSTRAINT submission_sessions_refresh_count_check CHECK (((refresh_count >= 0) AND (refresh_count <= 3)))
);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN id SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN sector_id SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN shift_sheet_version_id SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN shift_range_id SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN started_at SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN last_activity_at SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN ended_at SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN status SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN form_version_id SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN expires_at SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN refresh_count SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN capability_hash SET (pg_attver=27568352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN last_reached_question_id SET (pg_attver=61299816);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN last_reached_question_version_id SET (pg_attver=61321352);
ALTER TABLE ONLY public.submission_sessions ALTER COLUMN end_reason SET (pg_attver=61321816);


--
-- Name: tv_wall_configuration; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tv_wall_configuration (
    id integer NOT NULL,
    settings jsonb NOT NULL,
    CONSTRAINT tv_wall_configuration_id_check CHECK ((id = 1)),
    CONSTRAINT tv_wall_configuration_settings_check CHECK ((jsonb_typeof(settings) = 'object'::text))
);
ALTER TABLE ONLY public.tv_wall_configuration ALTER COLUMN id SET (pg_attver=27596104);
ALTER TABLE ONLY public.tv_wall_configuration ALTER COLUMN settings SET (pg_attver=27596104);


--
-- Name: user_sector_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_sector_assignments (
    id integer NOT NULL,
    user_id integer NOT NULL,
    sector_id integer NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_by_user_id integer,
    unassigned_at timestamp with time zone,
    unassigned_by_user_id integer,
    CONSTRAINT user_sector_assignment_dates_check CHECK (((unassigned_at IS NULL) OR (unassigned_at >= assigned_at)))
);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN id SET (pg_attver=27610176);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN user_id SET (pg_attver=27610176);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN sector_id SET (pg_attver=27610176);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN assigned_at SET (pg_attver=27610176);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN assigned_by_user_id SET (pg_attver=27610176);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN unassigned_at SET (pg_attver=27610176);
ALTER TABLE ONLY public.user_sector_assignments ALTER COLUMN unassigned_by_user_id SET (pg_attver=27610176);


--
-- Name: user_sector_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.user_sector_assignments ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.user_sector_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    role_id integer NOT NULL,
    full_name text NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    must_change_password boolean DEFAULT false NOT NULL,
    temporary_password_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT users_temporary_password_expiry_check CHECK ((must_change_password OR (temporary_password_expires_at IS NULL)))
);
ALTER TABLE ONLY public.users ALTER COLUMN id SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN role_id SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN full_name SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN email SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN password_hash SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN must_change_password SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN temporary_password_expires_at SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN created_at SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN updated_at SET (pg_attver=27622568);
ALTER TABLE ONLY public.users ALTER COLUMN deleted_at SET (pg_attver=27622568);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.users ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: __drizzle_migrations id; Type: DEFAULT; Schema: drizzle; Owner: -
--

ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN id SET DEFAULT nextval('drizzle.__drizzle_migrations_id_seq'::regclass);


--
-- Name: __drizzle_migrations __drizzle_migrations_pkey; Type: CONSTRAINT; Schema: drizzle; Owner: -
--

ALTER TABLE ONLY drizzle.__drizzle_migrations
    ADD CONSTRAINT __drizzle_migrations_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: auth_refresh_tokens auth_refresh_tokens_hash_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_refresh_tokens
    ADD CONSTRAINT auth_refresh_tokens_hash_uq UNIQUE (token_hash);


--
-- Name: auth_refresh_tokens auth_refresh_tokens_id_session_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_refresh_tokens
    ADD CONSTRAINT auth_refresh_tokens_id_session_uq UNIQUE (id, session_id);


--
-- Name: auth_refresh_tokens auth_refresh_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_refresh_tokens
    ADD CONSTRAINT auth_refresh_tokens_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: content_page_versions content_page_versions_id_page_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_page_versions
    ADD CONSTRAINT content_page_versions_id_page_uq UNIQUE (id, page_id);


--
-- Name: content_page_versions content_page_versions_page_version_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_page_versions
    ADD CONSTRAINT content_page_versions_page_version_uq UNIQUE (page_id, version_number);


--
-- Name: content_page_versions content_page_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_page_versions
    ADD CONSTRAINT content_page_versions_pkey PRIMARY KEY (id);


--
-- Name: content_pages content_pages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_pages
    ADD CONSTRAINT content_pages_pkey PRIMARY KEY (id);


--
-- Name: content_pages content_pages_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_pages
    ADD CONSTRAINT content_pages_slug_key UNIQUE (slug);


--
-- Name: dashboard_dirty_groups dashboard_dirty_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_dirty_groups
    ADD CONSTRAINT dashboard_dirty_groups_pkey PRIMARY KEY (id);


--
-- Name: dashboard_summary_state dashboard_summary_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_summary_state
    ADD CONSTRAINT dashboard_summary_state_pkey PRIMARY KEY (singleton_id);


--
-- Name: employee_shift_assignments employee_shift_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments
    ADD CONSTRAINT employee_shift_assignments_pkey PRIMARY KEY (id);


--
-- Name: employees employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_pkey PRIMARY KEY (id);


--
-- Name: home_survey_answers home_survey_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_answers
    ADD CONSTRAINT home_survey_answers_pkey PRIMARY KEY (response_id, question_id);


--
-- Name: home_survey_campaign_sectors home_survey_campaign_sectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaign_sectors
    ADD CONSTRAINT home_survey_campaign_sectors_pkey PRIMARY KEY (campaign_id, sector_id);


--
-- Name: home_survey_campaign_sectors home_survey_campaign_sectors_version_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaign_sectors
    ADD CONSTRAINT home_survey_campaign_sectors_version_uq UNIQUE (campaign_id, sector_id, form_version_id);


--
-- Name: home_survey_campaigns home_survey_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaigns
    ADD CONSTRAINT home_survey_campaigns_pkey PRIMARY KEY (id);


--
-- Name: home_survey_invites home_survey_invites_id_campaign_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_invites
    ADD CONSTRAINT home_survey_invites_id_campaign_uq UNIQUE (id, campaign_id);


--
-- Name: home_survey_invites home_survey_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_invites
    ADD CONSTRAINT home_survey_invites_pkey PRIMARY KEY (id);


--
-- Name: home_survey_invites home_survey_invites_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_invites
    ADD CONSTRAINT home_survey_invites_token_hash_key UNIQUE (token_hash);


--
-- Name: home_survey_questions home_survey_questions_campaign_id_sector_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_campaign_id_sector_id_position_key UNIQUE (campaign_id, sector_id, "position");


--
-- Name: home_survey_questions home_survey_questions_campaign_id_sector_id_question_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_campaign_id_sector_id_question_id_key UNIQUE (campaign_id, sector_id, question_id);


--
-- Name: home_survey_questions home_survey_questions_id_campaign_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_id_campaign_uq UNIQUE (id, campaign_id);


--
-- Name: home_survey_questions home_survey_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_pkey PRIMARY KEY (id);


--
-- Name: home_survey_responses home_survey_responses_id_campaign_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_responses
    ADD CONSTRAINT home_survey_responses_id_campaign_uq UNIQUE (id, campaign_id);


--
-- Name: home_survey_responses home_survey_responses_invite_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_responses
    ADD CONSTRAINT home_survey_responses_invite_id_key UNIQUE (invite_id);


--
-- Name: home_survey_responses home_survey_responses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_responses
    ADD CONSTRAINT home_survey_responses_pkey PRIMARY KEY (id);


--
-- Name: hourly_answer_summaries hourly_answer_summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_answer_summaries
    ADD CONSTRAINT hourly_answer_summaries_pkey PRIMARY KEY (hour_bucket, sector_id, shift_range_id, question_id, question_version_id);


--
-- Name: hourly_ombudsman_summaries hourly_ombudsman_summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_ombudsman_summaries
    ADD CONSTRAINT hourly_ombudsman_summaries_pkey PRIMARY KEY (hour_bucket, sector_id, shift_range_id, ticket_type, ticket_status);


--
-- Name: hourly_session_summaries hourly_session_summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_session_summaries
    ADD CONSTRAINT hourly_session_summaries_pkey PRIMARY KEY (hour_bucket, sector_id, shift_range_id);


--
-- Name: ombudsman_notes ombudsman_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_notes
    ADD CONSTRAINT ombudsman_notes_pkey PRIMARY KEY (id);


--
-- Name: ombudsman_notification_state ombudsman_notification_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_notification_state
    ADD CONSTRAINT ombudsman_notification_state_pkey PRIMARY KEY (user_id);


--
-- Name: ombudsman_tickets ombudsman_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_tickets
    ADD CONSTRAINT ombudsman_tickets_pkey PRIMARY KEY (id);


--
-- Name: permissions permissions_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_code_key UNIQUE (code);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);


--
-- Name: question_sector_assignments question_sector_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_sector_assignments
    ADD CONSTRAINT question_sector_assignments_pkey PRIMARY KEY (id);


--
-- Name: question_versions question_versions_id_question_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_id_question_uq UNIQUE (id, question_id);


--
-- Name: question_versions question_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_pkey PRIMARY KEY (id);


--
-- Name: question_versions question_versions_question_version_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_question_version_uq UNIQUE (question_id, version_number);


--
-- Name: questions questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.questions
    ADD CONSTRAINT questions_pkey PRIMARY KEY (id);


--
-- Name: report_jobs report_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_jobs
    ADD CONSTRAINT report_jobs_pkey PRIMARY KEY (id);


--
-- Name: role_permissions role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (role_id, permission_id);


--
-- Name: roles roles_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_code_key UNIQUE (code);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: sector_current_forms sector_current_forms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_current_forms
    ADD CONSTRAINT sector_current_forms_pkey PRIMARY KEY (sector_id);


--
-- Name: sector_nps_assignments sector_nps_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_nps_assignments
    ADD CONSTRAINT sector_nps_assignments_pkey PRIMARY KEY (id);


--
-- Name: sector_shift_days sector_shift_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_days
    ADD CONSTRAINT sector_shift_days_pkey PRIMARY KEY (shift_sheet_version_id, sector_id, day_of_week);


--
-- Name: sector_shift_ranges sector_shift_range_composite_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_ranges
    ADD CONSTRAINT sector_shift_range_composite_uq UNIQUE (id, shift_sheet_version_id, sector_id);


--
-- Name: sector_shift_ranges sector_shift_ranges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_ranges
    ADD CONSTRAINT sector_shift_ranges_pkey PRIMARY KEY (id);


--
-- Name: sectors sectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sectors
    ADD CONSTRAINT sectors_pkey PRIMARY KEY (id);


--
-- Name: shift_sheet_versions shift_sheet_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shift_sheet_versions
    ADD CONSTRAINT shift_sheet_versions_pkey PRIMARY KEY (id);


--
-- Name: shift_sheet_versions shift_sheet_versions_version_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shift_sheet_versions
    ADD CONSTRAINT shift_sheet_versions_version_number_key UNIQUE (version_number);


--
-- Name: shift_upload_attempts shift_upload_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shift_upload_attempts
    ADD CONSTRAINT shift_upload_attempts_pkey PRIMARY KEY (id);


--
-- Name: submission_answers submission_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_answers
    ADD CONSTRAINT submission_answers_pkey PRIMARY KEY (id);


--
-- Name: submission_answers submission_answers_session_question_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_answers
    ADD CONSTRAINT submission_answers_session_question_id_key UNIQUE (session_question_id);


--
-- Name: submission_form_answers submission_form_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_answers
    ADD CONSTRAINT submission_form_answers_pkey PRIMARY KEY (session_id, question_id);


--
-- Name: submission_form_draft_questions submission_form_draft_questions_draft_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_draft_questions
    ADD CONSTRAINT submission_form_draft_questions_draft_id_position_key UNIQUE (draft_id, "position");


--
-- Name: submission_form_draft_questions submission_form_draft_questions_draft_id_question_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_draft_questions
    ADD CONSTRAINT submission_form_draft_questions_draft_id_question_id_key UNIQUE (draft_id, question_id);


--
-- Name: submission_form_draft_questions submission_form_draft_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_draft_questions
    ADD CONSTRAINT submission_form_draft_questions_pkey PRIMARY KEY (id);


--
-- Name: submission_form_drafts submission_form_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_drafts
    ADD CONSTRAINT submission_form_drafts_pkey PRIMARY KEY (id);


--
-- Name: submission_form_drafts submission_form_drafts_sector_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_drafts
    ADD CONSTRAINT submission_form_drafts_sector_id_key UNIQUE (sector_id);


--
-- Name: submission_form_questions submission_form_questions_form_version_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_questions
    ADD CONSTRAINT submission_form_questions_form_version_id_position_key UNIQUE (form_version_id, "position");


--
-- Name: submission_form_questions submission_form_questions_form_version_id_question_id_quest_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_questions
    ADD CONSTRAINT submission_form_questions_form_version_id_question_id_quest_key UNIQUE (form_version_id, question_id, question_version_id);


--
-- Name: submission_form_questions submission_form_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_questions
    ADD CONSTRAINT submission_form_questions_pkey PRIMARY KEY (form_version_id, question_id);


--
-- Name: submission_form_versions submission_form_versions_id_sector_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_versions
    ADD CONSTRAINT submission_form_versions_id_sector_id_key UNIQUE (id, sector_id);


--
-- Name: submission_form_versions submission_form_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_versions
    ADD CONSTRAINT submission_form_versions_pkey PRIMARY KEY (id);


--
-- Name: submission_form_versions submission_form_versions_sector_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_versions
    ADD CONSTRAINT submission_form_versions_sector_id_version_number_key UNIQUE (sector_id, version_number);


--
-- Name: submission_sessions submission_session_form_pair_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_session_form_pair_uq UNIQUE (id, form_version_id);


--
-- Name: submission_session_questions submission_session_question_once_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_session_questions
    ADD CONSTRAINT submission_session_question_once_uq UNIQUE (session_id, question_id);


--
-- Name: submission_session_questions submission_session_question_position_uq; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_session_questions
    ADD CONSTRAINT submission_session_question_position_uq UNIQUE (session_id, "position");


--
-- Name: submission_session_questions submission_session_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_session_questions
    ADD CONSTRAINT submission_session_questions_pkey PRIMARY KEY (id);


--
-- Name: submission_sessions submission_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_sessions_pkey PRIMARY KEY (id);


--
-- Name: tv_wall_configuration tv_wall_configuration_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tv_wall_configuration
    ADD CONSTRAINT tv_wall_configuration_pkey PRIMARY KEY (id);


--
-- Name: user_sector_assignments user_sector_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sector_assignments
    ADD CONSTRAINT user_sector_assignments_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: audit_logs_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_actor_idx ON public.audit_logs USING btree (actor_user_id, created_at DESC);


--
-- Name: audit_logs_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_created_idx ON public.audit_logs USING btree (created_at DESC, id DESC);


--
-- Name: audit_logs_entity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_logs_entity_idx ON public.audit_logs USING btree (entity_type, entity_id, created_at DESC);


--
-- Name: auth_refresh_tokens_one_unconsumed_per_session_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_refresh_tokens_one_unconsumed_per_session_uq ON public.auth_refresh_tokens USING btree (session_id) WHERE (consumed_at IS NULL);


--
-- Name: auth_refresh_tokens_session_issued_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_refresh_tokens_session_issued_idx ON public.auth_refresh_tokens USING btree (session_id, issued_at DESC);


--
-- Name: auth_sessions_active_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_active_expiry_idx ON public.auth_sessions USING btree (expires_at) WHERE (revoked_at IS NULL);


--
-- Name: auth_sessions_one_unrevoked_per_user_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_sessions_one_unrevoked_per_user_uq ON public.auth_sessions USING btree (user_id) WHERE (revoked_at IS NULL);


--
-- Name: auth_sessions_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user_id_idx ON public.auth_sessions USING btree (user_id);


--
-- Name: content_page_versions_history_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_page_versions_history_idx ON public.content_page_versions USING btree (page_id, version_number DESC);


--
-- Name: content_page_versions_one_current_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX content_page_versions_one_current_uq ON public.content_page_versions USING btree (page_id) WHERE (is_current = true);


--
-- Name: dashboard_dirty_groups_answers_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX dashboard_dirty_groups_answers_uq ON public.dashboard_dirty_groups USING btree (hour_bucket, sector_id, shift_range_id, question_id, question_version_id) WHERE (summary_type = 'answers'::public.dashboard_summary_type);


--
-- Name: dashboard_dirty_groups_ombudsman_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX dashboard_dirty_groups_ombudsman_uq ON public.dashboard_dirty_groups USING btree (hour_bucket, sector_id, shift_range_id, ticket_type, ticket_status) WHERE (summary_type = 'ombudsman'::public.dashboard_summary_type);


--
-- Name: dashboard_dirty_groups_queue_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dashboard_dirty_groups_queue_idx ON public.dashboard_dirty_groups USING btree (queued_at, id);


--
-- Name: dashboard_dirty_groups_sessions_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX dashboard_dirty_groups_sessions_uq ON public.dashboard_dirty_groups USING btree (hour_bucket, sector_id, shift_range_id) WHERE (summary_type = 'sessions'::public.dashboard_summary_type);


--
-- Name: employee_shift_date_assignment_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX employee_shift_date_assignment_uq ON public.employee_shift_assignments USING btree (shift_range_id, lower(btrim(employee_code)), lower(btrim(employee_name)), work_date) WHERE (work_date IS NOT NULL);


--
-- Name: employee_shift_employee_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX employee_shift_employee_idx ON public.employee_shift_assignments USING btree (employee_id);


--
-- Name: employee_shift_team_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX employee_shift_team_lookup_idx ON public.employee_shift_assignments USING btree (shift_sheet_version_id, sector_id, shift_range_id);


--
-- Name: employee_shift_weekday_assignment_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX employee_shift_weekday_assignment_uq ON public.employee_shift_assignments USING btree (shift_range_id, lower(btrim(employee_code)), lower(btrim(employee_name)), day_of_week) WHERE (day_of_week IS NOT NULL);


--
-- Name: employees_code_normalized_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX employees_code_normalized_uq ON public.employees USING btree (lower(btrim(employee_code)));


--
-- Name: employees_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX employees_deleted_at_idx ON public.employees USING btree (deleted_at);


--
-- Name: home_survey_answers_question_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX home_survey_answers_question_idx ON public.home_survey_answers USING btree (question_id, status, score);


--
-- Name: home_survey_invites_campaign_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX home_survey_invites_campaign_idx ON public.home_survey_invites USING btree (campaign_id, created_at DESC);


--
-- Name: home_survey_invites_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX home_survey_invites_expiry_idx ON public.home_survey_invites USING btree (expires_at) WHERE ((responded_at IS NULL) AND (revoked_at IS NULL));


--
-- Name: home_survey_questions_campaign_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX home_survey_questions_campaign_idx ON public.home_survey_questions USING btree (campaign_id, sector_id, "position");


--
-- Name: hourly_answer_summaries_question_hour_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hourly_answer_summaries_question_hour_idx ON public.hourly_answer_summaries USING btree (question_id, question_version_id, hour_bucket DESC);


--
-- Name: hourly_answer_summaries_sector_hour_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hourly_answer_summaries_sector_hour_idx ON public.hourly_answer_summaries USING btree (sector_id, hour_bucket DESC);


--
-- Name: hourly_ombudsman_summaries_sector_hour_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hourly_ombudsman_summaries_sector_hour_idx ON public.hourly_ombudsman_summaries USING btree (sector_id, hour_bucket DESC);


--
-- Name: hourly_session_summaries_sector_hour_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hourly_session_summaries_sector_hour_idx ON public.hourly_session_summaries USING btree (sector_id, hour_bucket DESC);


--
-- Name: ombudsman_notes_ticket_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ombudsman_notes_ticket_idx ON public.ombudsman_notes USING btree (ticket_id, created_at);


--
-- Name: ombudsman_tickets_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ombudsman_tickets_created_idx ON public.ombudsman_tickets USING btree (created_at DESC);


--
-- Name: ombudsman_tickets_sector_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ombudsman_tickets_sector_created_idx ON public.ombudsman_tickets USING btree (sector_id, created_at DESC);


--
-- Name: ombudsman_tickets_status_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ombudsman_tickets_status_created_idx ON public.ombudsman_tickets USING btree (status, created_at DESC);


--
-- Name: ombudsman_tickets_type_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ombudsman_tickets_type_created_idx ON public.ombudsman_tickets USING btree (ticket_type, created_at DESC);


--
-- Name: question_sector_assignment_active_order_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX question_sector_assignment_active_order_uq ON public.question_sector_assignments USING btree (sector_id, display_order) WHERE (ended_at IS NULL);


--
-- Name: question_sector_assignment_active_question_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX question_sector_assignment_active_question_uq ON public.question_sector_assignments USING btree (question_id, sector_id) WHERE (ended_at IS NULL);


--
-- Name: question_sector_assignments_sector_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX question_sector_assignments_sector_idx ON public.question_sector_assignments USING btree (sector_id, ended_at, display_order);


--
-- Name: question_versions_one_current_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX question_versions_one_current_uq ON public.question_versions USING btree (question_id) WHERE (is_current = true);


--
-- Name: question_versions_question_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX question_versions_question_idx ON public.question_versions USING btree (question_id, version_number DESC);


--
-- Name: questions_active_scope_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX questions_active_scope_idx ON public.questions USING btree (scope, is_nps) WHERE (deleted_at IS NULL);


--
-- Name: questions_active_sector_order_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX questions_active_sector_order_uq ON public.questions USING btree (sector_id, display_order) WHERE ((question_kind = 'sector'::public.question_kind) AND (deleted_at IS NULL));


--
-- Name: questions_one_active_global_nps_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX questions_one_active_global_nps_uq ON public.questions USING btree (is_nps) WHERE ((is_nps = true) AND (scope = 'all_sectors'::public.question_scope) AND (deleted_at IS NULL));


--
-- Name: questions_sector_order_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX questions_sector_order_idx ON public.questions USING btree (sector_id, display_order) WHERE ((question_kind = 'sector'::public.question_kind) AND (deleted_at IS NULL));


--
-- Name: report_jobs_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX report_jobs_claim_idx ON public.report_jobs USING btree (next_attempt_at, created_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text]));


--
-- Name: report_jobs_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX report_jobs_expiry_idx ON public.report_jobs USING btree (expires_at);


--
-- Name: report_jobs_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX report_jobs_owner_idx ON public.report_jobs USING btree (owner_user_id, fingerprint, expires_at);


--
-- Name: sector_nps_one_current_per_sector_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sector_nps_one_current_per_sector_uq ON public.sector_nps_assignments USING btree (sector_id) WHERE (ended_at IS NULL);


--
-- Name: sector_nps_question_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sector_nps_question_idx ON public.sector_nps_assignments USING btree (question_id, ended_at);


--
-- Name: sector_shift_range_legacy_duplicate_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sector_shift_range_legacy_duplicate_uq ON public.sector_shift_ranges USING btree (shift_sheet_version_id, sector_id, shift_name, starts_at, ends_at) WHERE (day_of_week IS NULL);


--
-- Name: sector_shift_range_weekday_duplicate_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sector_shift_range_weekday_duplicate_uq ON public.sector_shift_ranges USING btree (shift_sheet_version_id, sector_id, day_of_week, shift_name, starts_at, ends_at) WHERE (day_of_week IS NOT NULL);


--
-- Name: sector_shift_ranges_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sector_shift_ranges_lookup_idx ON public.sector_shift_ranges USING btree (shift_sheet_version_id, sector_id, starts_at, ends_at);


--
-- Name: sector_shift_ranges_sector_version_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sector_shift_ranges_sector_version_idx ON public.sector_shift_ranges USING btree (sector_id, shift_sheet_version_id);


--
-- Name: sectors_code_normalized_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sectors_code_normalized_uq ON public.sectors USING btree (lower(btrim(code)));


--
-- Name: sectors_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sectors_deleted_at_idx ON public.sectors USING btree (deleted_at);


--
-- Name: shift_sheet_one_current_version_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX shift_sheet_one_current_version_uq ON public.shift_sheet_versions USING btree (is_current) WHERE (is_current = true);


--
-- Name: shift_sheet_versions_valid_from_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shift_sheet_versions_valid_from_idx ON public.shift_sheet_versions USING btree (valid_from DESC);


--
-- Name: shift_upload_attempts_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shift_upload_attempts_created_idx ON public.shift_upload_attempts USING btree (attempted_at DESC);


--
-- Name: shift_upload_attempts_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX shift_upload_attempts_user_idx ON public.shift_upload_attempts USING btree (uploaded_by_user_id, attempted_at DESC);


--
-- Name: submission_answers_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_answers_status_idx ON public.submission_answers USING btree (status);


--
-- Name: submission_dropout_stats_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_dropout_stats_idx ON public.submission_sessions USING btree (sector_id, ended_at, last_reached_question_id, last_reached_question_version_id) WHERE ((status = 'incomplete'::public.submission_status) AND (end_reason IS NOT NULL));


--
-- Name: submission_form_answers_question_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_form_answers_question_idx ON public.submission_form_answers USING btree (question_id, question_version_id);


--
-- Name: submission_form_draft_questions_draft_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_form_draft_questions_draft_idx ON public.submission_form_draft_questions USING btree (draft_id, "position");


--
-- Name: submission_session_questions_question_version_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_session_questions_question_version_idx ON public.submission_session_questions USING btree (question_id, question_version_id);


--
-- Name: submission_session_questions_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_session_questions_session_idx ON public.submission_session_questions USING btree (session_id, "position");


--
-- Name: submission_sessions_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_sessions_expiry_idx ON public.submission_sessions USING btree (expires_at) WHERE (ended_at IS NULL);


--
-- Name: submission_sessions_incomplete_activity_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_sessions_incomplete_activity_idx ON public.submission_sessions USING btree (last_activity_at) WHERE ((status = 'incomplete'::public.submission_status) AND (ended_at IS NULL));


--
-- Name: submission_sessions_sector_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_sessions_sector_time_idx ON public.submission_sessions USING btree (sector_id, started_at DESC);


--
-- Name: submission_sessions_shift_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX submission_sessions_shift_time_idx ON public.submission_sessions USING btree (shift_range_id, started_at DESC);


--
-- Name: user_sector_assignments_sector_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_sector_assignments_sector_idx ON public.user_sector_assignments USING btree (sector_id, unassigned_at);


--
-- Name: user_sector_assignments_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_sector_assignments_user_idx ON public.user_sector_assignments USING btree (user_id, unassigned_at);


--
-- Name: user_sector_one_active_assignment_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_sector_one_active_assignment_uq ON public.user_sector_assignments USING btree (user_id, sector_id) WHERE (unassigned_at IS NULL);


--
-- Name: users_deleted_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_deleted_at_idx ON public.users USING btree (deleted_at);


--
-- Name: users_email_case_insensitive_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_case_insensitive_uq ON public.users USING btree (lower(btrim(email)));


--
-- Name: users_role_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_role_id_idx ON public.users USING btree (role_id);


--
-- Name: ombudsman_tickets ombudsman_ticket_changed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ombudsman_ticket_changed AFTER INSERT OR UPDATE OF status ON public.ombudsman_tickets FOR EACH ROW EXECUTE FUNCTION public.notify_ombudsman_change();


--
-- Name: ombudsman_tickets ombudsman_ticket_notification_count; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ombudsman_ticket_notification_count AFTER INSERT ON public.ombudsman_tickets FOR EACH ROW EXECUTE FUNCTION public.increment_ombudsman_notifications();


--
-- Name: question_sector_assignments question_sector_assignments_validate_question_kind; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER question_sector_assignments_validate_question_kind BEFORE INSERT OR UPDATE OF question_id ON public.question_sector_assignments FOR EACH ROW EXECUTE FUNCTION public.validate_question_link_integrity();


--
-- Name: questions questions_validate_linked_question_classification; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER questions_validate_linked_question_classification BEFORE UPDATE OF question_kind, is_nps, scope ON public.questions FOR EACH ROW EXECUTE FUNCTION public.validate_question_classification_integrity();


--
-- Name: sector_current_forms sector_current_form_complete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sector_current_form_complete BEFORE INSERT OR UPDATE OF form_version_id ON public.sector_current_forms FOR EACH ROW EXECUTE FUNCTION public.validate_current_form();


--
-- Name: sector_nps_assignments sector_nps_assignments_validate_question_kind; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sector_nps_assignments_validate_question_kind BEFORE INSERT OR UPDATE ON public.sector_nps_assignments FOR EACH ROW EXECUTE FUNCTION public.validate_question_link_integrity();


--
-- Name: submission_form_answers submission_answer_analytics_changed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER submission_answer_analytics_changed AFTER INSERT OR UPDATE ON public.submission_form_answers FOR EACH ROW EXECUTE FUNCTION public.notify_analytics_answer_change();


--
-- Name: submission_form_questions submission_form_questions_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER submission_form_questions_immutable BEFORE UPDATE ON public.submission_form_questions FOR EACH ROW EXECUTE FUNCTION public.reject_published_form_changes();


--
-- Name: submission_form_versions submission_form_versions_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER submission_form_versions_immutable BEFORE UPDATE ON public.submission_form_versions FOR EACH ROW EXECUTE FUNCTION public.reject_published_form_changes();


--
-- Name: submission_sessions submission_session_analytics_changed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER submission_session_analytics_changed AFTER INSERT OR UPDATE OF status, ended_at ON public.submission_sessions FOR EACH ROW EXECUTE FUNCTION public.notify_analytics_session_change();


--
-- Name: tv_wall_configuration tv_configuration_changed; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER tv_configuration_changed AFTER UPDATE ON public.tv_wall_configuration FOR EACH ROW EXECUTE FUNCTION public.notify_tv_configuration_change();


--
-- Name: shift_sheet_versions validate_current_shift_sheet_before_write; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER validate_current_shift_sheet_before_write BEFORE INSERT OR UPDATE OF is_current ON public.shift_sheet_versions FOR EACH ROW EXECUTE FUNCTION public.validate_current_shift_sheet();


--
-- Name: audit_logs audit_logs_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: auth_refresh_tokens auth_refresh_tokens_replacement_same_session_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_refresh_tokens
    ADD CONSTRAINT auth_refresh_tokens_replacement_same_session_fk FOREIGN KEY (replaced_by_token_id, session_id) REFERENCES public.auth_refresh_tokens(id, session_id) ON DELETE RESTRICT;


--
-- Name: auth_refresh_tokens auth_refresh_tokens_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_refresh_tokens
    ADD CONSTRAINT auth_refresh_tokens_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.auth_sessions(id) ON DELETE RESTRICT;


--
-- Name: auth_sessions auth_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: content_page_versions content_page_versions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_page_versions
    ADD CONSTRAINT content_page_versions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: content_page_versions content_page_versions_page_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_page_versions
    ADD CONSTRAINT content_page_versions_page_id_fkey FOREIGN KEY (page_id) REFERENCES public.content_pages(id) ON DELETE RESTRICT;


--
-- Name: content_pages content_pages_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_pages
    ADD CONSTRAINT content_pages_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: dashboard_dirty_groups dashboard_dirty_group_question_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_dirty_groups
    ADD CONSTRAINT dashboard_dirty_group_question_version_fk FOREIGN KEY (question_version_id, question_id) REFERENCES public.question_versions(id, question_id) ON DELETE RESTRICT;


--
-- Name: dashboard_dirty_groups dashboard_dirty_groups_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_dirty_groups
    ADD CONSTRAINT dashboard_dirty_groups_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: dashboard_dirty_groups dashboard_dirty_groups_shift_range_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dashboard_dirty_groups
    ADD CONSTRAINT dashboard_dirty_groups_shift_range_id_fkey FOREIGN KEY (shift_range_id) REFERENCES public.sector_shift_ranges(id) ON DELETE RESTRICT;


--
-- Name: employee_shift_assignments employee_shift_assignments_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments
    ADD CONSTRAINT employee_shift_assignments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE RESTRICT;


--
-- Name: employee_shift_assignments employee_shift_range_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_shift_assignments
    ADD CONSTRAINT employee_shift_range_fk FOREIGN KEY (shift_range_id, shift_sheet_version_id, sector_id) REFERENCES public.sector_shift_ranges(id, shift_sheet_version_id, sector_id) ON DELETE RESTRICT;


--
-- Name: home_survey_answers home_survey_answers_question_campaign_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_answers
    ADD CONSTRAINT home_survey_answers_question_campaign_fk FOREIGN KEY (question_id, campaign_id) REFERENCES public.home_survey_questions(id, campaign_id) ON DELETE RESTRICT;


--
-- Name: home_survey_answers home_survey_answers_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_answers
    ADD CONSTRAINT home_survey_answers_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.home_survey_questions(id) ON DELETE RESTRICT;


--
-- Name: home_survey_answers home_survey_answers_response_campaign_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_answers
    ADD CONSTRAINT home_survey_answers_response_campaign_fk FOREIGN KEY (response_id, campaign_id) REFERENCES public.home_survey_responses(id, campaign_id) ON DELETE RESTRICT;


--
-- Name: home_survey_answers home_survey_answers_response_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_answers
    ADD CONSTRAINT home_survey_answers_response_id_fkey FOREIGN KEY (response_id) REFERENCES public.home_survey_responses(id) ON DELETE RESTRICT;


--
-- Name: home_survey_campaign_sectors home_survey_campaign_sectors_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaign_sectors
    ADD CONSTRAINT home_survey_campaign_sectors_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.home_survey_campaigns(id) ON DELETE RESTRICT;


--
-- Name: home_survey_campaign_sectors home_survey_campaign_sectors_form_version_id_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaign_sectors
    ADD CONSTRAINT home_survey_campaign_sectors_form_version_id_sector_id_fkey FOREIGN KEY (form_version_id, sector_id) REFERENCES public.submission_form_versions(id, sector_id) ON DELETE RESTRICT;


--
-- Name: home_survey_campaign_sectors home_survey_campaign_sectors_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaign_sectors
    ADD CONSTRAINT home_survey_campaign_sectors_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: home_survey_campaigns home_survey_campaigns_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_campaigns
    ADD CONSTRAINT home_survey_campaigns_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: home_survey_invites home_survey_invites_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_invites
    ADD CONSTRAINT home_survey_invites_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.home_survey_campaigns(id) ON DELETE RESTRICT;


--
-- Name: home_survey_invites home_survey_invites_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_invites
    ADD CONSTRAINT home_survey_invites_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: home_survey_questions home_survey_questions_campaign_id_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_campaign_id_sector_id_fkey FOREIGN KEY (campaign_id, sector_id) REFERENCES public.home_survey_campaign_sectors(campaign_id, sector_id) ON DELETE RESTRICT;


--
-- Name: home_survey_questions home_survey_questions_campaign_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_campaign_version_fk FOREIGN KEY (campaign_id, sector_id, form_version_id) REFERENCES public.home_survey_campaign_sectors(campaign_id, sector_id, form_version_id) ON DELETE RESTRICT;


--
-- Name: home_survey_questions home_survey_questions_form_version_id_question_id_question_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_questions
    ADD CONSTRAINT home_survey_questions_form_version_id_question_id_question_fkey FOREIGN KEY (form_version_id, question_id, question_version_id) REFERENCES public.submission_form_questions(form_version_id, question_id, question_version_id) ON DELETE RESTRICT;


--
-- Name: home_survey_responses home_survey_responses_invite_campaign_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_responses
    ADD CONSTRAINT home_survey_responses_invite_campaign_fk FOREIGN KEY (invite_id, campaign_id) REFERENCES public.home_survey_invites(id, campaign_id) ON DELETE RESTRICT;


--
-- Name: home_survey_responses home_survey_responses_invite_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.home_survey_responses
    ADD CONSTRAINT home_survey_responses_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.home_survey_invites(id) ON DELETE RESTRICT;


--
-- Name: hourly_answer_summaries hourly_answer_summaries_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_answer_summaries
    ADD CONSTRAINT hourly_answer_summaries_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: hourly_answer_summaries hourly_answer_summaries_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_answer_summaries
    ADD CONSTRAINT hourly_answer_summaries_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: hourly_answer_summaries hourly_answer_summaries_shift_range_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_answer_summaries
    ADD CONSTRAINT hourly_answer_summaries_shift_range_id_fkey FOREIGN KEY (shift_range_id) REFERENCES public.sector_shift_ranges(id) ON DELETE RESTRICT;


--
-- Name: hourly_answer_summaries hourly_answer_summary_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_answer_summaries
    ADD CONSTRAINT hourly_answer_summary_version_fk FOREIGN KEY (question_version_id, question_id) REFERENCES public.question_versions(id, question_id) ON DELETE RESTRICT;


--
-- Name: hourly_ombudsman_summaries hourly_ombudsman_summaries_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_ombudsman_summaries
    ADD CONSTRAINT hourly_ombudsman_summaries_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: hourly_ombudsman_summaries hourly_ombudsman_summaries_shift_range_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_ombudsman_summaries
    ADD CONSTRAINT hourly_ombudsman_summaries_shift_range_id_fkey FOREIGN KEY (shift_range_id) REFERENCES public.sector_shift_ranges(id) ON DELETE RESTRICT;


--
-- Name: hourly_session_summaries hourly_session_summaries_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_session_summaries
    ADD CONSTRAINT hourly_session_summaries_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: hourly_session_summaries hourly_session_summaries_shift_range_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hourly_session_summaries
    ADD CONSTRAINT hourly_session_summaries_shift_range_id_fkey FOREIGN KEY (shift_range_id) REFERENCES public.sector_shift_ranges(id) ON DELETE RESTRICT;


--
-- Name: ombudsman_notes ombudsman_notes_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_notes
    ADD CONSTRAINT ombudsman_notes_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: ombudsman_notes ombudsman_notes_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_notes
    ADD CONSTRAINT ombudsman_notes_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.ombudsman_tickets(id) ON DELETE RESTRICT;


--
-- Name: ombudsman_notification_state ombudsman_notification_state_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_notification_state
    ADD CONSTRAINT ombudsman_notification_state_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: ombudsman_tickets ombudsman_ticket_shift_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_tickets
    ADD CONSTRAINT ombudsman_ticket_shift_fk FOREIGN KEY (shift_range_id, shift_sheet_version_id, sector_id) REFERENCES public.sector_shift_ranges(id, shift_sheet_version_id, sector_id) ON DELETE RESTRICT;


--
-- Name: ombudsman_tickets ombudsman_ticket_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_tickets
    ADD CONSTRAINT ombudsman_ticket_version_fk FOREIGN KEY (shift_sheet_version_id) REFERENCES public.shift_sheet_versions(id) ON DELETE RESTRICT;


--
-- Name: ombudsman_tickets ombudsman_tickets_accepted_policy_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_tickets
    ADD CONSTRAINT ombudsman_tickets_accepted_policy_version_id_fkey FOREIGN KEY (accepted_policy_version_id) REFERENCES public.content_page_versions(id) ON DELETE RESTRICT;


--
-- Name: ombudsman_tickets ombudsman_tickets_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ombudsman_tickets
    ADD CONSTRAINT ombudsman_tickets_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: question_sector_assignments question_sector_assignments_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_sector_assignments
    ADD CONSTRAINT question_sector_assignments_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: question_sector_assignments question_sector_assignments_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_sector_assignments
    ADD CONSTRAINT question_sector_assignments_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: question_sector_assignments question_sector_assignments_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_sector_assignments
    ADD CONSTRAINT question_sector_assignments_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: question_versions question_versions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: question_versions question_versions_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.question_versions
    ADD CONSTRAINT question_versions_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: questions questions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.questions
    ADD CONSTRAINT questions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: questions questions_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.questions
    ADD CONSTRAINT questions_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: report_jobs report_jobs_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.report_jobs
    ADD CONSTRAINT report_jobs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: role_permissions role_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE RESTRICT;


--
-- Name: role_permissions role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE RESTRICT;


--
-- Name: sector_current_forms sector_current_forms_form_version_id_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_current_forms
    ADD CONSTRAINT sector_current_forms_form_version_id_sector_id_fkey FOREIGN KEY (form_version_id, sector_id) REFERENCES public.submission_form_versions(id, sector_id) ON DELETE RESTRICT;


--
-- Name: sector_current_forms sector_current_forms_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_current_forms
    ADD CONSTRAINT sector_current_forms_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: sector_nps_assignments sector_nps_assignments_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_nps_assignments
    ADD CONSTRAINT sector_nps_assignments_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: sector_nps_assignments sector_nps_assignments_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_nps_assignments
    ADD CONSTRAINT sector_nps_assignments_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: sector_nps_assignments sector_nps_assignments_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_nps_assignments
    ADD CONSTRAINT sector_nps_assignments_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: sector_shift_days sector_shift_days_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_days
    ADD CONSTRAINT sector_shift_days_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: sector_shift_days sector_shift_days_shift_sheet_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_days
    ADD CONSTRAINT sector_shift_days_shift_sheet_version_id_fkey FOREIGN KEY (shift_sheet_version_id) REFERENCES public.shift_sheet_versions(id) ON DELETE RESTRICT;


--
-- Name: sector_shift_ranges sector_shift_ranges_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_ranges
    ADD CONSTRAINT sector_shift_ranges_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: sector_shift_ranges sector_shift_ranges_shift_sheet_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sector_shift_ranges
    ADD CONSTRAINT sector_shift_ranges_shift_sheet_version_id_fkey FOREIGN KEY (shift_sheet_version_id) REFERENCES public.shift_sheet_versions(id) ON DELETE RESTRICT;


--
-- Name: sectors sectors_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sectors
    ADD CONSTRAINT sectors_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: shift_sheet_versions shift_sheet_versions_uploaded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shift_sheet_versions
    ADD CONSTRAINT shift_sheet_versions_uploaded_by_user_id_fkey FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: shift_upload_attempts shift_upload_attempts_resulting_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shift_upload_attempts
    ADD CONSTRAINT shift_upload_attempts_resulting_version_id_fkey FOREIGN KEY (resulting_version_id) REFERENCES public.shift_sheet_versions(id) ON DELETE RESTRICT;


--
-- Name: shift_upload_attempts shift_upload_attempts_uploaded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shift_upload_attempts
    ADD CONSTRAINT shift_upload_attempts_uploaded_by_user_id_fkey FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: submission_answers submission_answers_session_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_answers
    ADD CONSTRAINT submission_answers_session_question_id_fkey FOREIGN KEY (session_question_id) REFERENCES public.submission_session_questions(id) ON DELETE RESTRICT;


--
-- Name: submission_form_answers submission_form_answers_form_version_id_question_id_questi_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_answers
    ADD CONSTRAINT submission_form_answers_form_version_id_question_id_questi_fkey FOREIGN KEY (form_version_id, question_id, question_version_id) REFERENCES public.submission_form_questions(form_version_id, question_id, question_version_id) ON DELETE RESTRICT;


--
-- Name: submission_form_answers submission_form_answers_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_answers
    ADD CONSTRAINT submission_form_answers_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.submission_sessions(id) ON DELETE RESTRICT;


--
-- Name: submission_form_answers submission_form_answers_session_id_form_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_answers
    ADD CONSTRAINT submission_form_answers_session_id_form_version_id_fkey FOREIGN KEY (session_id, form_version_id) REFERENCES public.submission_sessions(id, form_version_id) ON DELETE RESTRICT;


--
-- Name: submission_form_draft_questions submission_form_draft_questio_source_question_version_id_q_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_draft_questions
    ADD CONSTRAINT submission_form_draft_questio_source_question_version_id_q_fkey FOREIGN KEY (source_question_version_id, question_id) REFERENCES public.question_versions(id, question_id) ON DELETE RESTRICT;


--
-- Name: submission_form_draft_questions submission_form_draft_questions_draft_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_draft_questions
    ADD CONSTRAINT submission_form_draft_questions_draft_id_fkey FOREIGN KEY (draft_id) REFERENCES public.submission_form_drafts(id) ON DELETE CASCADE;


--
-- Name: submission_form_draft_questions submission_form_draft_questions_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_draft_questions
    ADD CONSTRAINT submission_form_draft_questions_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: submission_form_drafts submission_form_drafts_base_form_version_id_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_drafts
    ADD CONSTRAINT submission_form_drafts_base_form_version_id_sector_id_fkey FOREIGN KEY (base_form_version_id, sector_id) REFERENCES public.submission_form_versions(id, sector_id) ON DELETE RESTRICT;


--
-- Name: submission_form_drafts submission_form_drafts_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_drafts
    ADD CONSTRAINT submission_form_drafts_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: submission_form_drafts submission_form_drafts_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_drafts
    ADD CONSTRAINT submission_form_drafts_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: submission_form_questions submission_form_questions_form_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_questions
    ADD CONSTRAINT submission_form_questions_form_version_id_fkey FOREIGN KEY (form_version_id) REFERENCES public.submission_form_versions(id) ON DELETE RESTRICT;


--
-- Name: submission_form_questions submission_form_questions_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_questions
    ADD CONSTRAINT submission_form_questions_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: submission_form_questions submission_form_questions_question_version_id_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_questions
    ADD CONSTRAINT submission_form_questions_question_version_id_question_id_fkey FOREIGN KEY (question_version_id, question_id) REFERENCES public.question_versions(id, question_id) ON DELETE RESTRICT;


--
-- Name: submission_form_versions submission_form_versions_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_form_versions
    ADD CONSTRAINT submission_form_versions_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: submission_sessions submission_session_form_sector_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_session_form_sector_fk FOREIGN KEY (form_version_id, sector_id) REFERENCES public.submission_form_versions(id, sector_id) ON DELETE RESTRICT;


--
-- Name: submission_session_questions submission_session_question_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_session_questions
    ADD CONSTRAINT submission_session_question_version_fk FOREIGN KEY (question_version_id, question_id) REFERENCES public.question_versions(id, question_id) ON DELETE RESTRICT;


--
-- Name: submission_session_questions submission_session_questions_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_session_questions
    ADD CONSTRAINT submission_session_questions_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.questions(id) ON DELETE RESTRICT;


--
-- Name: submission_session_questions submission_session_questions_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_session_questions
    ADD CONSTRAINT submission_session_questions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.submission_sessions(id) ON DELETE RESTRICT;


--
-- Name: submission_sessions submission_session_shift_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_session_shift_fk FOREIGN KEY (shift_range_id, shift_sheet_version_id, sector_id) REFERENCES public.sector_shift_ranges(id, shift_sheet_version_id, sector_id) ON DELETE RESTRICT;


--
-- Name: submission_sessions submission_session_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_session_version_fk FOREIGN KEY (shift_sheet_version_id) REFERENCES public.shift_sheet_versions(id) ON DELETE RESTRICT;


--
-- Name: submission_sessions submission_sessions_form_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_sessions_form_version_id_fkey FOREIGN KEY (form_version_id) REFERENCES public.submission_form_versions(id) ON DELETE RESTRICT;


--
-- Name: submission_sessions submission_sessions_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.submission_sessions
    ADD CONSTRAINT submission_sessions_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: user_sector_assignments user_sector_assignments_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sector_assignments
    ADD CONSTRAINT user_sector_assignments_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: user_sector_assignments user_sector_assignments_sector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sector_assignments
    ADD CONSTRAINT user_sector_assignments_sector_id_fkey FOREIGN KEY (sector_id) REFERENCES public.sectors(id) ON DELETE RESTRICT;


--
-- Name: user_sector_assignments user_sector_assignments_unassigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sector_assignments
    ADD CONSTRAINT user_sector_assignments_unassigned_by_user_id_fkey FOREIGN KEY (unassigned_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: user_sector_assignments user_sector_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sector_assignments
    ADD CONSTRAINT user_sector_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: users users_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE RESTRICT;


--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_refresh_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_refresh_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: content_page_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_page_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: content_pages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_pages ENABLE ROW LEVEL SECURITY;

--
-- Name: dashboard_dirty_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dashboard_dirty_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: dashboard_summary_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dashboard_summary_state ENABLE ROW LEVEL SECURITY;

--
-- Name: employee_shift_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.employee_shift_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: employees; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs fhdod_api_audit_logs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_audit_logs_insert ON public.audit_logs FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: audit_logs fhdod_api_audit_logs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_audit_logs_select ON public.audit_logs FOR SELECT TO fhdod_api USING (true);


--
-- Name: auth_refresh_tokens fhdod_api_auth_refresh_tokens_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_auth_refresh_tokens_insert ON public.auth_refresh_tokens FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: auth_refresh_tokens fhdod_api_auth_refresh_tokens_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_auth_refresh_tokens_select ON public.auth_refresh_tokens FOR SELECT TO fhdod_api USING (true);


--
-- Name: auth_refresh_tokens fhdod_api_auth_refresh_tokens_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_auth_refresh_tokens_update ON public.auth_refresh_tokens FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: auth_sessions fhdod_api_auth_sessions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_auth_sessions_insert ON public.auth_sessions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: auth_sessions fhdod_api_auth_sessions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_auth_sessions_select ON public.auth_sessions FOR SELECT TO fhdod_api USING (true);


--
-- Name: auth_sessions fhdod_api_auth_sessions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_auth_sessions_update ON public.auth_sessions FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: content_page_versions fhdod_api_content_page_versions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_content_page_versions_insert ON public.content_page_versions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: content_page_versions fhdod_api_content_page_versions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_content_page_versions_select ON public.content_page_versions FOR SELECT TO fhdod_api USING (true);


--
-- Name: content_page_versions fhdod_api_content_page_versions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_content_page_versions_update ON public.content_page_versions FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: content_pages fhdod_api_content_pages_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_content_pages_select ON public.content_pages FOR SELECT TO fhdod_api USING (true);


--
-- Name: content_pages fhdod_api_content_pages_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_content_pages_update ON public.content_pages FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: sector_current_forms fhdod_api_current_forms_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_current_forms_insert ON public.sector_current_forms FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: sector_current_forms fhdod_api_current_forms_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_current_forms_select ON public.sector_current_forms FOR SELECT TO fhdod_api USING (true);


--
-- Name: sector_current_forms fhdod_api_current_forms_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_current_forms_update ON public.sector_current_forms FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: dashboard_dirty_groups fhdod_api_dashboard_dirty_groups_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_dashboard_dirty_groups_insert ON public.dashboard_dirty_groups FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: employee_shift_assignments fhdod_api_employee_shift_assignments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_employee_shift_assignments_insert ON public.employee_shift_assignments FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: employee_shift_assignments fhdod_api_employee_shift_assignments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_employee_shift_assignments_select ON public.employee_shift_assignments FOR SELECT TO fhdod_api USING (true);


--
-- Name: employees fhdod_api_employees_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_employees_select ON public.employees FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_form_answers fhdod_api_form_answers_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_answers_insert ON public.submission_form_answers FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_form_answers fhdod_api_form_answers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_answers_select ON public.submission_form_answers FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_form_answers fhdod_api_form_answers_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_answers_update ON public.submission_form_answers FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: submission_form_draft_questions fhdod_api_form_draft_questions_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_draft_questions_delete ON public.submission_form_draft_questions FOR DELETE TO fhdod_api USING (true);


--
-- Name: submission_form_draft_questions fhdod_api_form_draft_questions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_draft_questions_insert ON public.submission_form_draft_questions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_form_draft_questions fhdod_api_form_draft_questions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_draft_questions_select ON public.submission_form_draft_questions FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_form_drafts fhdod_api_form_drafts_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_drafts_delete ON public.submission_form_drafts FOR DELETE TO fhdod_api USING (true);


--
-- Name: submission_form_drafts fhdod_api_form_drafts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_drafts_insert ON public.submission_form_drafts FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_form_drafts fhdod_api_form_drafts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_drafts_select ON public.submission_form_drafts FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_form_drafts fhdod_api_form_drafts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_drafts_update ON public.submission_form_drafts FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: submission_form_questions fhdod_api_form_questions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_questions_insert ON public.submission_form_questions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_form_questions fhdod_api_form_questions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_questions_select ON public.submission_form_questions FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_form_versions fhdod_api_form_versions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_versions_insert ON public.submission_form_versions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_form_versions fhdod_api_form_versions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_form_versions_select ON public.submission_form_versions FOR SELECT TO fhdod_api USING (true);


--
-- Name: home_survey_answers fhdod_api_home_answers_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_answers_insert ON public.home_survey_answers FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: home_survey_answers fhdod_api_home_answers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_answers_select ON public.home_survey_answers FOR SELECT TO fhdod_api USING (true);


--
-- Name: home_survey_campaigns fhdod_api_home_campaigns_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_campaigns_insert ON public.home_survey_campaigns FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: home_survey_campaigns fhdod_api_home_campaigns_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_campaigns_select ON public.home_survey_campaigns FOR SELECT TO fhdod_api USING (true);


--
-- Name: home_survey_invites fhdod_api_home_invites_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_invites_insert ON public.home_survey_invites FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: home_survey_invites fhdod_api_home_invites_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_invites_select ON public.home_survey_invites FOR SELECT TO fhdod_api USING (true);


--
-- Name: home_survey_invites fhdod_api_home_invites_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_invites_update ON public.home_survey_invites FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: home_survey_questions fhdod_api_home_questions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_questions_insert ON public.home_survey_questions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: home_survey_questions fhdod_api_home_questions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_questions_select ON public.home_survey_questions FOR SELECT TO fhdod_api USING (true);


--
-- Name: home_survey_responses fhdod_api_home_responses_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_responses_insert ON public.home_survey_responses FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: home_survey_responses fhdod_api_home_responses_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_responses_select ON public.home_survey_responses FOR SELECT TO fhdod_api USING (true);


--
-- Name: home_survey_campaign_sectors fhdod_api_home_sectors_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_sectors_insert ON public.home_survey_campaign_sectors FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: home_survey_campaign_sectors fhdod_api_home_sectors_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_home_sectors_select ON public.home_survey_campaign_sectors FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_answers fhdod_api_legacy_answers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_legacy_answers_select ON public.submission_answers FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_session_questions fhdod_api_legacy_questions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_legacy_questions_select ON public.submission_session_questions FOR SELECT TO fhdod_api USING (true);


--
-- Name: ombudsman_notification_state fhdod_api_ombudsman_notification_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_ombudsman_notification_insert ON public.ombudsman_notification_state FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: ombudsman_notification_state fhdod_api_ombudsman_notification_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_ombudsman_notification_select ON public.ombudsman_notification_state FOR SELECT TO fhdod_api USING (true);


--
-- Name: ombudsman_notification_state fhdod_api_ombudsman_notification_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_ombudsman_notification_update ON public.ombudsman_notification_state FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: ombudsman_tickets fhdod_api_ombudsman_tickets_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_ombudsman_tickets_insert ON public.ombudsman_tickets FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: ombudsman_tickets fhdod_api_ombudsman_tickets_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_ombudsman_tickets_select ON public.ombudsman_tickets FOR SELECT TO fhdod_api USING (true);


--
-- Name: ombudsman_tickets fhdod_api_ombudsman_tickets_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_ombudsman_tickets_update ON public.ombudsman_tickets FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: question_sector_assignments fhdod_api_question_sector_assignments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_question_sector_assignments_insert ON public.question_sector_assignments FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: question_sector_assignments fhdod_api_question_sector_assignments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_question_sector_assignments_select ON public.question_sector_assignments FOR SELECT TO fhdod_api USING (true);


--
-- Name: question_sector_assignments fhdod_api_question_sector_assignments_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_question_sector_assignments_update ON public.question_sector_assignments FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: question_versions fhdod_api_question_versions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_question_versions_insert ON public.question_versions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: question_versions fhdod_api_question_versions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_question_versions_select ON public.question_versions FOR SELECT TO fhdod_api USING (true);


--
-- Name: question_versions fhdod_api_question_versions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_question_versions_update ON public.question_versions FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: questions fhdod_api_questions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_questions_insert ON public.questions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: questions fhdod_api_questions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_questions_select ON public.questions FOR SELECT TO fhdod_api USING (true);


--
-- Name: questions fhdod_api_questions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_questions_update ON public.questions FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: report_jobs fhdod_api_report_jobs_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_report_jobs_delete ON public.report_jobs FOR DELETE TO fhdod_api USING ((expires_at <= (now() - '24:00:00'::interval)));


--
-- Name: report_jobs fhdod_api_report_jobs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_report_jobs_insert ON public.report_jobs FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: report_jobs fhdod_api_report_jobs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_report_jobs_select ON public.report_jobs FOR SELECT TO fhdod_api USING (true);


--
-- Name: report_jobs fhdod_api_report_jobs_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_report_jobs_update ON public.report_jobs FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: roles fhdod_api_roles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_roles_select ON public.roles FOR SELECT TO fhdod_api USING (true);


--
-- Name: sector_nps_assignments fhdod_api_sector_nps_assignments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_nps_assignments_insert ON public.sector_nps_assignments FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: sector_nps_assignments fhdod_api_sector_nps_assignments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_nps_assignments_select ON public.sector_nps_assignments FOR SELECT TO fhdod_api USING (true);


--
-- Name: sector_nps_assignments fhdod_api_sector_nps_assignments_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_nps_assignments_update ON public.sector_nps_assignments FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: sector_shift_days fhdod_api_sector_shift_days_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_shift_days_insert ON public.sector_shift_days FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: sector_shift_days fhdod_api_sector_shift_days_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_shift_days_select ON public.sector_shift_days FOR SELECT TO fhdod_api USING (true);


--
-- Name: sector_shift_ranges fhdod_api_sector_shift_ranges_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_shift_ranges_insert ON public.sector_shift_ranges FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: sector_shift_ranges fhdod_api_sector_shift_ranges_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sector_shift_ranges_select ON public.sector_shift_ranges FOR SELECT TO fhdod_api USING (true);


--
-- Name: sectors fhdod_api_sectors_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sectors_insert ON public.sectors FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: sectors fhdod_api_sectors_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sectors_select ON public.sectors FOR SELECT TO fhdod_api USING (true);


--
-- Name: sectors fhdod_api_sectors_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_sectors_update ON public.sectors FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: shift_sheet_versions fhdod_api_shift_sheet_versions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_shift_sheet_versions_insert ON public.shift_sheet_versions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: shift_sheet_versions fhdod_api_shift_sheet_versions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_shift_sheet_versions_select ON public.shift_sheet_versions FOR SELECT TO fhdod_api USING (true);


--
-- Name: shift_sheet_versions fhdod_api_shift_sheet_versions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_shift_sheet_versions_update ON public.shift_sheet_versions FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: shift_upload_attempts fhdod_api_shift_upload_attempts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_shift_upload_attempts_insert ON public.shift_upload_attempts FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_answers fhdod_api_submission_answers_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_answers_insert ON public.submission_answers FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_answers fhdod_api_submission_answers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_answers_select ON public.submission_answers FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_answers fhdod_api_submission_answers_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_answers_update ON public.submission_answers FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: submission_session_questions fhdod_api_submission_session_questions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_session_questions_insert ON public.submission_session_questions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_session_questions fhdod_api_submission_session_questions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_session_questions_select ON public.submission_session_questions FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_sessions fhdod_api_submission_sessions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_sessions_insert ON public.submission_sessions FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: submission_sessions fhdod_api_submission_sessions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_sessions_select ON public.submission_sessions FOR SELECT TO fhdod_api USING (true);


--
-- Name: submission_sessions fhdod_api_submission_sessions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_submission_sessions_update ON public.submission_sessions FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: tv_wall_configuration fhdod_api_tv_wall_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_tv_wall_select ON public.tv_wall_configuration FOR SELECT TO fhdod_api USING ((id = 1));


--
-- Name: tv_wall_configuration fhdod_api_tv_wall_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_tv_wall_update ON public.tv_wall_configuration FOR UPDATE TO fhdod_api USING ((id = 1)) WITH CHECK ((id = 1));


--
-- Name: user_sector_assignments fhdod_api_user_sector_assignments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_user_sector_assignments_insert ON public.user_sector_assignments FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: user_sector_assignments fhdod_api_user_sector_assignments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_user_sector_assignments_select ON public.user_sector_assignments FOR SELECT TO fhdod_api USING (true);


--
-- Name: user_sector_assignments fhdod_api_user_sector_assignments_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_user_sector_assignments_update ON public.user_sector_assignments FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: users fhdod_api_users_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_users_insert ON public.users FOR INSERT TO fhdod_api WITH CHECK (true);


--
-- Name: users fhdod_api_users_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_users_select ON public.users FOR SELECT TO fhdod_api USING (true);


--
-- Name: users fhdod_api_users_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY fhdod_api_users_update ON public.users FOR UPDATE TO fhdod_api USING (true) WITH CHECK (true);


--
-- Name: home_survey_answers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_answers ENABLE ROW LEVEL SECURITY;

--
-- Name: home_survey_campaign_sectors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_campaign_sectors ENABLE ROW LEVEL SECURITY;

--
-- Name: home_survey_campaigns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_campaigns ENABLE ROW LEVEL SECURITY;

--
-- Name: home_survey_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: home_survey_questions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_questions ENABLE ROW LEVEL SECURITY;

--
-- Name: home_survey_responses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.home_survey_responses ENABLE ROW LEVEL SECURITY;

--
-- Name: hourly_answer_summaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hourly_answer_summaries ENABLE ROW LEVEL SECURITY;

--
-- Name: hourly_ombudsman_summaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hourly_ombudsman_summaries ENABLE ROW LEVEL SECURITY;

--
-- Name: hourly_session_summaries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hourly_session_summaries ENABLE ROW LEVEL SECURITY;

--
-- Name: ombudsman_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ombudsman_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: ombudsman_notification_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ombudsman_notification_state ENABLE ROW LEVEL SECURITY;

--
-- Name: ombudsman_tickets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ombudsman_tickets ENABLE ROW LEVEL SECURITY;

--
-- Name: permissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;

--
-- Name: question_sector_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.question_sector_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: question_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.question_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: questions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;

--
-- Name: report_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.report_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: role_permissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

--
-- Name: roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;

--
-- Name: sector_current_forms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sector_current_forms ENABLE ROW LEVEL SECURITY;

--
-- Name: sector_nps_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sector_nps_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: sector_shift_days; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sector_shift_days ENABLE ROW LEVEL SECURITY;

--
-- Name: sector_shift_ranges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sector_shift_ranges ENABLE ROW LEVEL SECURITY;

--
-- Name: sectors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sectors ENABLE ROW LEVEL SECURITY;

--
-- Name: shift_sheet_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shift_sheet_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: shift_upload_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shift_upload_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_answers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_answers ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_form_answers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_answers ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_form_draft_questions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_draft_questions ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_form_drafts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_drafts ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_form_questions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_questions ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_form_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_form_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_session_questions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_session_questions ENABLE ROW LEVEL SECURITY;

--
-- Name: submission_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.submission_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: tv_wall_configuration; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tv_wall_configuration ENABLE ROW LEVEL SECURITY;

--
-- Name: user_sector_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_sector_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

REVOKE USAGE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fhdod_api;


--
-- Name: TABLE audit_logs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.audit_logs TO fhdod_api;


--
-- Name: SEQUENCE audit_logs_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.audit_logs_id_seq TO fhdod_api;


--
-- Name: TABLE auth_refresh_tokens; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.auth_refresh_tokens TO fhdod_api;


--
-- Name: TABLE auth_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.auth_sessions TO fhdod_api;


--
-- Name: TABLE content_page_versions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.content_page_versions TO fhdod_api;


--
-- Name: SEQUENCE content_page_versions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.content_page_versions_id_seq TO fhdod_api;


--
-- Name: TABLE content_pages; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.content_pages TO fhdod_api;


--
-- Name: SEQUENCE content_pages_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.content_pages_id_seq TO fhdod_api;


--
-- Name: TABLE dashboard_dirty_groups; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.dashboard_dirty_groups TO fhdod_api;


--
-- Name: SEQUENCE dashboard_dirty_groups_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.dashboard_dirty_groups_id_seq TO fhdod_api;


--
-- Name: TABLE dashboard_summary_state; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.dashboard_summary_state TO fhdod_api;


--
-- Name: TABLE employee_shift_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.employee_shift_assignments TO fhdod_api;


--
-- Name: SEQUENCE employee_shift_assignments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.employee_shift_assignments_id_seq TO fhdod_api;


--
-- Name: TABLE employees; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.employees TO fhdod_api;


--
-- Name: SEQUENCE employees_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.employees_id_seq TO fhdod_api;


--
-- Name: TABLE home_survey_answers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.home_survey_answers TO fhdod_api;


--
-- Name: TABLE home_survey_campaign_sectors; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.home_survey_campaign_sectors TO fhdod_api;


--
-- Name: TABLE home_survey_campaigns; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.home_survey_campaigns TO fhdod_api;


--
-- Name: TABLE home_survey_invites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.home_survey_invites TO fhdod_api;


--
-- Name: TABLE home_survey_questions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.home_survey_questions TO fhdod_api;


--
-- Name: SEQUENCE home_survey_questions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.home_survey_questions_id_seq TO fhdod_api;


--
-- Name: TABLE home_survey_responses; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.home_survey_responses TO fhdod_api;


--
-- Name: TABLE hourly_answer_summaries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.hourly_answer_summaries TO fhdod_api;


--
-- Name: TABLE hourly_ombudsman_summaries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.hourly_ombudsman_summaries TO fhdod_api;


--
-- Name: TABLE hourly_session_summaries; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.hourly_session_summaries TO fhdod_api;


--
-- Name: TABLE ombudsman_notes; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.ombudsman_notes TO fhdod_api;


--
-- Name: SEQUENCE ombudsman_notes_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.ombudsman_notes_id_seq TO fhdod_api;


--
-- Name: TABLE ombudsman_notification_state; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.ombudsman_notification_state TO fhdod_api;


--
-- Name: TABLE ombudsman_tickets; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.ombudsman_tickets TO fhdod_api;


--
-- Name: SEQUENCE ombudsman_tickets_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.ombudsman_tickets_id_seq TO fhdod_api;


--
-- Name: TABLE permissions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.permissions TO fhdod_api;


--
-- Name: SEQUENCE permissions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.permissions_id_seq TO fhdod_api;


--
-- Name: TABLE question_sector_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.question_sector_assignments TO fhdod_api;


--
-- Name: SEQUENCE question_sector_assignments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.question_sector_assignments_id_seq TO fhdod_api;


--
-- Name: TABLE question_versions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.question_versions TO fhdod_api;


--
-- Name: SEQUENCE question_versions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.question_versions_id_seq TO fhdod_api;


--
-- Name: TABLE questions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.questions TO fhdod_api;


--
-- Name: SEQUENCE questions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.questions_id_seq TO fhdod_api;


--
-- Name: TABLE report_jobs; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.report_jobs TO fhdod_api;


--
-- Name: TABLE role_permissions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.role_permissions TO fhdod_api;


--
-- Name: TABLE roles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.roles TO fhdod_api;


--
-- Name: SEQUENCE roles_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.roles_id_seq TO fhdod_api;


--
-- Name: TABLE sector_current_forms; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.sector_current_forms TO fhdod_api;


--
-- Name: TABLE sector_nps_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.sector_nps_assignments TO fhdod_api;


--
-- Name: SEQUENCE sector_nps_assignments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.sector_nps_assignments_id_seq TO fhdod_api;


--
-- Name: TABLE sector_shift_days; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.sector_shift_days TO fhdod_api;


--
-- Name: TABLE sector_shift_ranges; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.sector_shift_ranges TO fhdod_api;


--
-- Name: SEQUENCE sector_shift_ranges_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.sector_shift_ranges_id_seq TO fhdod_api;


--
-- Name: TABLE sectors; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.sectors TO fhdod_api;


--
-- Name: SEQUENCE sectors_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.sectors_id_seq TO fhdod_api;


--
-- Name: TABLE shift_sheet_versions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.shift_sheet_versions TO fhdod_api;


--
-- Name: SEQUENCE shift_sheet_versions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.shift_sheet_versions_id_seq TO fhdod_api;


--
-- Name: TABLE shift_upload_attempts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.shift_upload_attempts TO fhdod_api;


--
-- Name: SEQUENCE shift_upload_attempts_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.shift_upload_attempts_id_seq TO fhdod_api;


--
-- Name: TABLE submission_answers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.submission_answers TO fhdod_api;


--
-- Name: SEQUENCE submission_answers_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.submission_answers_id_seq TO fhdod_api;


--
-- Name: TABLE submission_form_answers; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.submission_form_answers TO fhdod_api;


--
-- Name: TABLE submission_form_draft_questions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.submission_form_draft_questions TO fhdod_api;


--
-- Name: SEQUENCE submission_form_draft_questions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.submission_form_draft_questions_id_seq TO fhdod_api;


--
-- Name: TABLE submission_form_drafts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.submission_form_drafts TO fhdod_api;


--
-- Name: SEQUENCE submission_form_drafts_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.submission_form_drafts_id_seq TO fhdod_api;


--
-- Name: TABLE submission_form_questions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.submission_form_questions TO fhdod_api;


--
-- Name: TABLE submission_form_versions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.submission_form_versions TO fhdod_api;


--
-- Name: SEQUENCE submission_form_versions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.submission_form_versions_id_seq TO fhdod_api;


--
-- Name: TABLE submission_session_questions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT ON TABLE public.submission_session_questions TO fhdod_api;


--
-- Name: SEQUENCE submission_session_questions_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.submission_session_questions_id_seq TO fhdod_api;


--
-- Name: TABLE submission_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.submission_sessions TO fhdod_api;


--
-- Name: TABLE tv_wall_configuration; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.tv_wall_configuration TO fhdod_api;


--
-- Name: COLUMN tv_wall_configuration.settings; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(settings) ON TABLE public.tv_wall_configuration TO fhdod_api;


--
-- Name: TABLE user_sector_assignments; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.user_sector_assignments TO fhdod_api;


--
-- Name: SEQUENCE user_sector_assignments_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.user_sector_assignments_id_seq TO fhdod_api;


--
-- Name: TABLE users; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,INSERT,UPDATE ON TABLE public.users TO fhdod_api;


--
-- Name: SEQUENCE users_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,USAGE ON SEQUENCE public.users_id_seq TO fhdod_api;


--
-- PostgreSQL database dump complete
--

\unrestrict qv2TxYxo1laM3pAAX3QS3K1WaAjIW0gwbUSxfxk3VXpol6wl0CfJdUB2gLuaTsx

