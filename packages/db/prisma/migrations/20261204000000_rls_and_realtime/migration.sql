-- ════════════════════════════════════════════════════════════════
-- Row Level Security + Realtime publication
--
-- Why: the web client subscribes to Supabase Realtime `postgres_changes`.
-- Realtime authorizes every change against the subscriber's RLS policies
-- (it evaluates them as the `authenticated` role with the user's JWT), so
-- the tables must have RLS + SELECT policies before they can be published.
--
-- The API is NOT affected: Prisma connects as `postgres` (see
-- packages/db/.env.example), which owns these tables and has BYPASSRLS on
-- Supabase. RLS is enabled but deliberately NOT forced, so the table owner
-- keeps bypassing it. All writes still go exclusively through the API.
--
-- Model:
--   * `User.id` = Supabase `auth.uid()` (text form of the UUID).
--   * Membership = a `ProjectMember` row (projectId, userId). The project
--     owner always has one (created with the project); `Project.ownerId`
--     is accepted too as a belt-and-braces fallback.
--   * anon: no access at all. authenticated: SELECT only, scoped by policy.
--
-- Written to be idempotent (re-runnable) and safe inside Prisma's shadow
-- database, which has the Supabase roles (cluster-wide) but no `auth`
-- schema and no `supabase_realtime` publication:
--   * helpers that touch `auth.uid()` are plpgsql (bodies are not resolved
--     at CREATE time), and policies only reference those helpers;
--   * publication changes are skipped when the publication is absent.
-- ════════════════════════════════════════════════════════════════

-- ── 1. Helper functions ─────────────────────────────────────────

-- Current Supabase user id as text (NULL when unauthenticated).
CREATE OR REPLACE FUNCTION public.request_user_id()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RETURN auth.uid()::text;
END;
$$;

-- Is the current user a member of the given project?
-- SECURITY DEFINER so the lookup on "ProjectMember"/"Project" bypasses
-- their own RLS (no policy recursion, one cheap indexed probe).
CREATE OR REPLACE FUNCTION public.is_project_member(p_project_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid text := auth.uid()::text;
BEGIN
  IF v_uid IS NULL OR p_project_id IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public."ProjectMember" pm
    WHERE pm."projectId" = p_project_id AND pm."userId" = v_uid
  ) OR EXISTS (
    SELECT 1 FROM public."Project" p
    WHERE p."id" = p_project_id AND p."ownerId" = v_uid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_project_member(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_user_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_project_member(text) TO authenticated, service_role;

-- ── 2. Enable RLS + lock down privileges on every app table ─────
-- authenticated gets SELECT (filtered by the policies below — Realtime and
-- PostgREST both need the privilege); nobody but the API writes.

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'User', 'Project', 'ProjectMember', 'Script', 'Act', 'Scene', 'Shot',
    'Person', 'Talent', 'Crew', 'PostCrew', 'ClientPerson', 'ShotPerson',
    'Location', 'Styling', 'Garment', 'Accessory', 'ShotStyling',
    'Prop', 'SceneProp', 'ShotProp', 'Equipment', 'PersonEquipment',
    'ShotEquipment', 'ProductionDay', 'ProductionDayLocation',
    'ScheduleBlock', 'ScheduleBlockShot', 'CrewCall', 'TalentCall',
    'Task', 'TaskAssignee', 'MoodboardBoard', 'MoodboardItem', 'Asset',
    'ChangeEntry', 'ExportJob', 'Comment', 'Notification', 'BudgetItem',
    '_SceneToStyling'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
  END LOOP;
END;
$$;

-- Prisma's bookkeeping table: RLS on, no policies, no client access.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    ALTER TABLE public."_prisma_migrations" ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE public."_prisma_migrations" FROM anon, authenticated;
  END IF;
END;
$$;

-- ── 3. SELECT policies (authenticated only; no write policies) ──

-- 3a. Tables carrying a NOT NULL "projectId" column → plain membership.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'ProjectMember', 'Script', 'Act', 'Scene', 'Shot', 'Person', 'Location',
    'Styling', 'Prop', 'Equipment', 'ProductionDay', 'Task', 'Asset',
    'ChangeEntry', 'Comment', 'BudgetItem'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_member', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_project_member("projectId"))',
      t || '_select_member', t
    );
  END LOOP;
END;
$$;

-- 3b. Project itself.
DROP POLICY IF EXISTS "Project_select_member" ON public."Project";
CREATE POLICY "Project_select_member" ON public."Project"
  FOR SELECT TO authenticated
  USING (public.is_project_member("id"));

-- 3c. User: a user can read their own row.
DROP POLICY IF EXISTS "User_select_self" ON public."User";
CREATE POLICY "User_select_self" ON public."User"
  FOR SELECT TO authenticated
  USING ("id" = (SELECT public.request_user_id()));

-- 3d. Notification: recipient only (NOT every project member).
DROP POLICY IF EXISTS "Notification_select_own" ON public."Notification";
CREATE POLICY "Notification_select_own" ON public."Notification"
  FOR SELECT TO authenticated
  USING ("userId" = (SELECT public.request_user_id()));

-- 3e. ExportJob: the requesting user, while still a project member
-- (rows carry signed download URLs).
DROP POLICY IF EXISTS "ExportJob_select_own" ON public."ExportJob";
CREATE POLICY "ExportJob_select_own" ON public."ExportJob"
  FOR SELECT TO authenticated
  USING ("userId" = (SELECT public.request_user_id()) AND public.is_project_member("projectId"));

-- 3f. Child tables without a projectId → resolve through the parent.
-- (Parent lookups are explicit rather than relying on the parent's RLS.)

-- Person subtypes
DROP POLICY IF EXISTS "Talent_select_member" ON public."Talent";
CREATE POLICY "Talent_select_member" ON public."Talent" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Person" p WHERE p."id" = "Talent"."personId" AND public.is_project_member(p."projectId")));

DROP POLICY IF EXISTS "Crew_select_member" ON public."Crew";
CREATE POLICY "Crew_select_member" ON public."Crew" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Person" p WHERE p."id" = "Crew"."personId" AND public.is_project_member(p."projectId")));

DROP POLICY IF EXISTS "PostCrew_select_member" ON public."PostCrew";
CREATE POLICY "PostCrew_select_member" ON public."PostCrew" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Person" p WHERE p."id" = "PostCrew"."personId" AND public.is_project_member(p."projectId")));

DROP POLICY IF EXISTS "ClientPerson_select_member" ON public."ClientPerson";
CREATE POLICY "ClientPerson_select_member" ON public."ClientPerson" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Person" p WHERE p."id" = "ClientPerson"."personId" AND public.is_project_member(p."projectId")));

-- Shot junctions
DROP POLICY IF EXISTS "ShotPerson_select_member" ON public."ShotPerson";
CREATE POLICY "ShotPerson_select_member" ON public."ShotPerson" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Shot" s WHERE s."id" = "ShotPerson"."shotId" AND public.is_project_member(s."projectId")));

DROP POLICY IF EXISTS "ShotStyling_select_member" ON public."ShotStyling";
CREATE POLICY "ShotStyling_select_member" ON public."ShotStyling" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Shot" s WHERE s."id" = "ShotStyling"."shotId" AND public.is_project_member(s."projectId")));

DROP POLICY IF EXISTS "ShotProp_select_member" ON public."ShotProp";
CREATE POLICY "ShotProp_select_member" ON public."ShotProp" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Shot" s WHERE s."id" = "ShotProp"."shotId" AND public.is_project_member(s."projectId")));

DROP POLICY IF EXISTS "ShotEquipment_select_member" ON public."ShotEquipment";
CREATE POLICY "ShotEquipment_select_member" ON public."ShotEquipment" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Shot" s WHERE s."id" = "ShotEquipment"."shotId" AND public.is_project_member(s."projectId")));

DROP POLICY IF EXISTS "ScheduleBlockShot_select_member" ON public."ScheduleBlockShot";
CREATE POLICY "ScheduleBlockShot_select_member" ON public."ScheduleBlockShot" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Shot" s WHERE s."id" = "ScheduleBlockShot"."shotId" AND public.is_project_member(s."projectId")));

-- Scene junctions
DROP POLICY IF EXISTS "SceneProp_select_member" ON public."SceneProp";
CREATE POLICY "SceneProp_select_member" ON public."SceneProp" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Scene" s WHERE s."id" = "SceneProp"."sceneId" AND public.is_project_member(s."projectId")));

-- Implicit Scene <-> Styling m2m: "A" = Scene.id, "B" = Styling.id
DROP POLICY IF EXISTS "_SceneToStyling_select_member" ON public."_SceneToStyling";
CREATE POLICY "_SceneToStyling_select_member" ON public."_SceneToStyling" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Scene" s WHERE s."id" = "_SceneToStyling"."A" AND public.is_project_member(s."projectId")));

-- Styling items
DROP POLICY IF EXISTS "Garment_select_member" ON public."Garment";
CREATE POLICY "Garment_select_member" ON public."Garment" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Styling" st WHERE st."id" = "Garment"."stylingId" AND public.is_project_member(st."projectId")));

DROP POLICY IF EXISTS "Accessory_select_member" ON public."Accessory";
CREATE POLICY "Accessory_select_member" ON public."Accessory" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Styling" st WHERE st."id" = "Accessory"."stylingId" AND public.is_project_member(st."projectId")));

-- Equipment assignment
DROP POLICY IF EXISTS "PersonEquipment_select_member" ON public."PersonEquipment";
CREATE POLICY "PersonEquipment_select_member" ON public."PersonEquipment" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Equipment" e WHERE e."id" = "PersonEquipment"."equipmentId" AND public.is_project_member(e."projectId")));

-- Production day children
DROP POLICY IF EXISTS "ProductionDayLocation_select_member" ON public."ProductionDayLocation";
CREATE POLICY "ProductionDayLocation_select_member" ON public."ProductionDayLocation" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."ProductionDay" d WHERE d."id" = "ProductionDayLocation"."productionDayId" AND public.is_project_member(d."projectId")));

DROP POLICY IF EXISTS "ScheduleBlock_select_member" ON public."ScheduleBlock";
CREATE POLICY "ScheduleBlock_select_member" ON public."ScheduleBlock" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."ProductionDay" d WHERE d."id" = "ScheduleBlock"."productionDayId" AND public.is_project_member(d."projectId")));

DROP POLICY IF EXISTS "CrewCall_select_member" ON public."CrewCall";
CREATE POLICY "CrewCall_select_member" ON public."CrewCall" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."ProductionDay" d WHERE d."id" = "CrewCall"."productionDayId" AND public.is_project_member(d."projectId")));

DROP POLICY IF EXISTS "TalentCall_select_member" ON public."TalentCall";
CREATE POLICY "TalentCall_select_member" ON public."TalentCall" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."ProductionDay" d WHERE d."id" = "TalentCall"."productionDayId" AND public.is_project_member(d."projectId")));

-- Task assignees
DROP POLICY IF EXISTS "TaskAssignee_select_member" ON public."TaskAssignee";
CREATE POLICY "TaskAssignee_select_member" ON public."TaskAssignee" FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public."Task" tk WHERE tk."id" = "TaskAssignee"."taskId" AND public.is_project_member(tk."projectId")));

-- Moodboards: project board OR scene board (projectId is NULL for the latter)
DROP POLICY IF EXISTS "MoodboardBoard_select_member" ON public."MoodboardBoard";
CREATE POLICY "MoodboardBoard_select_member" ON public."MoodboardBoard" FOR SELECT TO authenticated
  USING (
    public.is_project_member("projectId")
    OR EXISTS (SELECT 1 FROM public."Scene" s WHERE s."id" = "MoodboardBoard"."sceneId" AND public.is_project_member(s."projectId"))
  );

DROP POLICY IF EXISTS "MoodboardItem_select_member" ON public."MoodboardItem";
CREATE POLICY "MoodboardItem_select_member" ON public."MoodboardItem" FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public."MoodboardBoard" b
    LEFT JOIN public."Scene" s ON s."id" = b."sceneId"
    WHERE b."id" = "MoodboardItem"."boardId"
      AND public.is_project_member(COALESCE(b."projectId", s."projectId"))
  ));

-- ── 4. Realtime publication ─────────────────────────────────────
-- Tables the web client listens to via postgres_changes. Idempotent:
-- skips tables already published, and the whole block when the
-- publication does not exist (plain Postgres / Prisma shadow DB).

DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    RAISE NOTICE 'supabase_realtime publication not found — skipping realtime setup';
    RETURN;
  END IF;

  FOREACH t IN ARRAY ARRAY[
    'Notification', 'Task', 'Act', 'Scene', 'Shot', 'ProductionDay',
    'ScheduleBlock', 'Comment', 'BudgetItem', 'ChangeEntry', 'Person',
    'Location', 'Prop', 'Equipment', 'Styling'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END;
$$;
