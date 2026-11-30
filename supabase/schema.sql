-- OUR CINEMA · Initial database schema
-- Run this file in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 32),
  role text not null default 'member' check (role in ('owner','admin','member')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.films (
  id uuid primary key default gen_random_uuid(),
  tmdb_id bigint unique,
  title text not null,
  original_title text,
  year integer,
  poster_path text,
  overview text,
  director text,
  country text,
  runtime integer,
  added_by uuid not null references public.members(user_id),
  status text not null default 'to_watch' check (status in ('to_watch','watching','watched')),
  created_at timestamptz not null default now()
);

create table if not exists public.ratings (
  id uuid primary key default gen_random_uuid(),
  film_id uuid not null references public.films(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  score numeric(3,1) not null check (score >= 0 and score <= 10),
  review text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(film_id,user_id)
);

create table if not exists public.watch_records (
  id uuid primary key default gen_random_uuid(),
  film_id uuid not null references public.films(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  watched_at date not null default current_date,
  is_group_screening boolean not null default false,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  created_by uuid not null references public.members(user_id),
  multiple_choice boolean not null default false,
  anonymous boolean not null default false,
  closes_at timestamptz,
  is_open boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.vote_options (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references public.votes(id) on delete cascade,
  film_id uuid not null references public.films(id) on delete cascade,
  unique(vote_id,film_id)
);

create table if not exists public.vote_responses (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references public.votes(id) on delete cascade,
  option_id uuid not null references public.vote_options(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(vote_id,option_id,user_id)
);

create table if not exists public.screenings (
  id uuid primary key default gen_random_uuid(),
  film_id uuid not null references public.films(id) on delete cascade,
  title text,
  starts_at timestamptz not null,
  location text,
  notes text,
  created_by uuid not null references public.members(user_id),
  created_at timestamptz not null default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  film_id uuid references public.films(id) on delete cascade,
  screening_id uuid references public.screenings(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  parent_id uuid references public.comments(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 5000),
  contains_spoilers boolean not null default false,
  created_at timestamptz not null default now(),
  check (film_id is not null or screening_id is not null)
);

create table if not exists public.club_settings (
  id boolean primary key default true check (id),
  club_name text not null default 'OUR CINEMA',
  updated_at timestamptz not null default now()
);
insert into public.club_settings(id) values(true) on conflict do nothing;

-- RLS: browser clients may read club data only after their anonymous auth identity
-- has been admitted into members. Member writes are restricted to their own identity.
alter table public.members enable row level security;
alter table public.films enable row level security;
alter table public.ratings enable row level security;
alter table public.watch_records enable row level security;
alter table public.votes enable row level security;
alter table public.vote_options enable row level security;
alter table public.vote_responses enable row level security;
alter table public.screenings enable row level security;
alter table public.comments enable row level security;
alter table public.club_settings enable row level security;

create or replace function public.is_active_member()
returns boolean language sql stable security definer set search_path = public
as $$ select exists(select 1 from public.members where user_id = auth.uid() and active = true); $$;

create policy "members can read members" on public.members for select to authenticated using (public.is_active_member());
create policy "members can read films" on public.films for select to authenticated using (public.is_active_member());
create policy "members can add films" on public.films for insert to authenticated with check (public.is_active_member() and added_by = auth.uid());
create policy "members can update films they added" on public.films for update to authenticated using (public.is_active_member() and added_by = auth.uid()) with check (added_by = auth.uid());
create policy "members can read ratings" on public.ratings for select to authenticated using (public.is_active_member());
create policy "members can manage own ratings" on public.ratings for all to authenticated using (public.is_active_member() and user_id = auth.uid()) with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read own watch records" on public.watch_records for select to authenticated using (public.is_active_member());
create policy "members can manage own watch records" on public.watch_records for all to authenticated using (public.is_active_member() and user_id = auth.uid()) with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read votes" on public.votes for select to authenticated using (public.is_active_member());
create policy "members can create votes" on public.votes for insert to authenticated with check (public.is_active_member() and created_by = auth.uid());
create policy "members can read vote options" on public.vote_options for select to authenticated using (public.is_active_member());
create policy "members can read vote responses" on public.vote_responses for select to authenticated using (public.is_active_member());
create policy "members can cast own vote" on public.vote_responses for insert to authenticated with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read screenings" on public.screenings for select to authenticated using (public.is_active_member());
create policy "members can create screenings" on public.screenings for insert to authenticated with check (public.is_active_member() and created_by = auth.uid());
create policy "members can read comments" on public.comments for select to authenticated using (public.is_active_member());
create policy "members can create comments" on public.comments for insert to authenticated with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read club settings" on public.club_settings for select to authenticated using (public.is_active_member());

-- Do not grant anon access. Supabase service role is used only by server routes.
grant select on public.members, public.films, public.ratings, public.watch_records, public.votes, public.vote_options, public.vote_responses, public.screenings, public.comments, public.club_settings to authenticated;
grant insert, update on public.films to authenticated;
grant insert, update, delete on public.ratings, public.watch_records to authenticated;
grant insert on public.votes, public.vote_responses, public.screenings, public.comments to authenticated;

-- Initial owner is assigned by the setup API after the first successful entry.

-- ============================================================
-- 后期新增的表（评论、点赞、收藏、通知、成员会话）
-- 这些表在代码里已经使用，但早期 schema 里没有建表语句，
-- 这里补齐，并把常用查询列加上索引。
-- ============================================================

create table if not exists public.member_sessions (
  auth_uid uuid primary key references auth.users(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 32),
  role text not null default 'member' check (role in ('owner','admin','member')),
  active boolean not null default true,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.members(user_id) on delete cascade,
  film_id uuid not null references public.films(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(user_id, film_id)
);

create table if not exists public.rating_likes (
  id uuid primary key default gen_random_uuid(),
  rating_id uuid not null references public.ratings(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  created_at timestamptz not null default now(),
  unique(rating_id, user_id)
);

create table if not exists public.rating_comments (
  id uuid primary key default gen_random_uuid(),
  rating_id uuid not null references public.ratings(id) on delete cascade,
  user_id uuid not null references public.members(user_id) on delete cascade,
  parent_id uuid references public.rating_comments(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 5000),
  is_deleted boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.members(user_id) on delete cascade,
  actor_user_id uuid not null references public.members(user_id) on delete cascade,
  type text not null check (type in ('like','comment','reply')),
  rating_id uuid references public.ratings(id) on delete cascade,
  comment_id uuid references public.rating_comments(id) on delete cascade,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- 索引：这几张表在「个人主页 / 详情页 / 通知」里都是高频查询
create index if not exists idx_favorites_user_film on public.favorites(user_id, film_id);
create index if not exists idx_favorites_film on public.favorites(film_id);
create index if not exists idx_rating_likes_rating on public.rating_likes(rating_id, created_at desc);
create index if not exists idx_rating_likes_user on public.rating_likes(user_id);
create index if not exists idx_rating_comments_rating on public.rating_comments(rating_id, created_at);
create index if not exists idx_rating_comments_parent on public.rating_comments(parent_id);
create index if not exists idx_notifications_recipient on public.notifications(recipient_user_id, is_read, created_at desc);
create index if not exists idx_ratings_film on public.ratings(film_id, updated_at desc);
create index if not exists idx_ratings_user on public.ratings(user_id, updated_at desc);
create index if not exists idx_films_added_by on public.films(added_by, created_at desc);

alter table public.member_sessions enable row level security;
alter table public.favorites enable row level security;
alter table public.rating_likes enable row level security;
alter table public.rating_comments enable row level security;
alter table public.notifications enable row level security;

create policy "members can read own session" on public.member_sessions for select to authenticated using (public.is_active_member());
create policy "members can read own favorites" on public.favorites for select to authenticated using (public.is_active_member() and user_id = auth.uid());
create policy "members can manage own favorites" on public.favorites for all to authenticated using (public.is_active_member() and user_id = auth.uid()) with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read rating likes" on public.rating_likes for select to authenticated using (public.is_active_member());
create policy "members can manage own rating likes" on public.rating_likes for all to authenticated using (public.is_active_member() and user_id = auth.uid()) with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read rating comments" on public.rating_comments for select to authenticated using (public.is_active_member());
create policy "members can manage own rating comments" on public.rating_comments for all to authenticated using (public.is_active_member() and user_id = auth.uid()) with check (public.is_active_member() and user_id = auth.uid());
create policy "members can read own notifications" on public.notifications for select to authenticated using (public.is_active_member() and recipient_user_id = auth.uid());
create policy "members can update own notifications" on public.notifications for update to authenticated using (public.is_active_member() and recipient_user_id = auth.uid()) with check (public.is_active_member() and recipient_user_id = auth.uid());

grant select on public.member_sessions, public.favorites, public.rating_likes, public.rating_comments, public.notifications to authenticated;
grant insert, delete on public.favorites, public.rating_likes to authenticated;
grant insert on public.rating_comments, public.notifications to authenticated;
grant update on public.rating_comments, public.notifications to authenticated;
