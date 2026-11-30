-- OUR CINEMA · Safe migration for the EXISTING production Supabase project
-- Reviewed against the current Mumbai database on 2026-11-30.
--
-- SAFETY:
-- - Does NOT drop, recreate, truncate, or rename business tables.
-- - Does NOT delete or rewrite business rows, member UUIDs, auth.users, or auth_links.
-- - Does NOT drop existing indexes or constraints.
-- - Replaces the incorrect auth.uid() = members.user_id identity check.
-- - Removes legacy client-facing business-table policies and revokes direct client
--   table privileges because current business APIs use supabaseAdmin().
--
-- Review this file before running it. Run in Supabase SQL Editor during a quiet period.

BEGIN;

-- ---------------------------------------------------------------------
-- 1. Correct identity mapping
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_member_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT al.member_id
  FROM public.auth_links AS al
  WHERE al.auth_uid = auth.uid()
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.is_active_member()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.auth_links AS al
    JOIN public.members AS m ON m.user_id = al.member_id
    WHERE al.auth_uid = auth.uid()
      AND m.active = true
  );
$function$;

REVOKE ALL ON FUNCTION public.current_member_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_member_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_member() TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. Remove the audited legacy RLS policies
-- These policies compared member UUIDs directly with auth.uid(), which is wrong
-- for this project's auth_links -> members mapping.
-- ---------------------------------------------------------------------

DROP POLICY IF EXISTS "members can read club settings" ON public.club_settings;

DROP POLICY IF EXISTS "members can create comments" ON public.comments;
DROP POLICY IF EXISTS "members can read comments" ON public.comments;

DROP POLICY IF EXISTS "members can add films" ON public.films;
DROP POLICY IF EXISTS "members can read films" ON public.films;
DROP POLICY IF EXISTS "members can update films they added" ON public.films;

DROP POLICY IF EXISTS "members can read members" ON public.members;

DROP POLICY IF EXISTS "members can manage own ratings" ON public.ratings;
DROP POLICY IF EXISTS "members can read ratings" ON public.ratings;

DROP POLICY IF EXISTS "members can create screenings" ON public.screenings;
DROP POLICY IF EXISTS "members can read screenings" ON public.screenings;

DROP POLICY IF EXISTS "members can read vote options" ON public.vote_options;

DROP POLICY IF EXISTS "members can cast own vote" ON public.vote_responses;
DROP POLICY IF EXISTS "members can read vote responses" ON public.vote_responses;

DROP POLICY IF EXISTS "members can create votes" ON public.votes;
DROP POLICY IF EXISTS "members can read votes" ON public.votes;

DROP POLICY IF EXISTS "members can manage own watch records" ON public.watch_records;
DROP POLICY IF EXISTS "members can read own watch records" ON public.watch_records;

-- ---------------------------------------------------------------------
-- 3. Enforce server-mediated business-table access
-- The browser client currently uses Supabase Auth and Storage; business records
-- are read/written by Next.js API routes using the service_role client.
-- ---------------------------------------------------------------------

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;

-- Keep explicit RLS enabled on every audited business table.
ALTER TABLE public.auth_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.club_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.films ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rating_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rating_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recommendations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.screenings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vote_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vote_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.watch_records ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------
-- 4. Preserve and normalize the audited avatars bucket
-- The existing bucket is public, 2 MiB, JPEG/PNG/WebP.
-- Storage policies are replaced with the same owner-folder restrictions.
-- ---------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  true,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Users can upload own avatars" ON storage.objects;
CREATE POLICY "Users can upload own avatars"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'avatars'
  AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Users can update own avatars" ON storage.objects;
CREATE POLICY "Users can update own avatars"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'avatars'
  AND (storage.foldername(name))[1] = (auth.uid())::text
)
WITH CHECK (
  bucket_id = 'avatars'
  AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Users can delete own avatars" ON storage.objects;
CREATE POLICY "Users can delete own avatars"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'avatars'
  AND (storage.foldername(name))[1] = (auth.uid())::text
);

COMMIT;

-- Post-migration verification (run separately after the migration):
--
-- SELECT public.current_member_id(), public.is_active_member();
--
-- SELECT tablename, policyname
-- FROM pg_policies
-- WHERE schemaname = 'public'
-- ORDER BY tablename, policyname;
--
-- SELECT
--   has_table_privilege('anon', 'public.films', 'SELECT') AS anon_can_select_films,
--   has_table_privilege('authenticated', 'public.films', 'SELECT') AS auth_can_select_films,
--   has_table_privilege('service_role', 'public.films', 'SELECT') AS service_can_select_films;
--
-- Expected: false, false, true.
--
-- IMPORTANT: This migration intentionally does not delete duplicate indexes.
-- It also does not alter existing table definitions, constraints, or data.
