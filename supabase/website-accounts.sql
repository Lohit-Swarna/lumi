-- Lumi website accounts (lohit-swarna.github.io/lumi). Run once in the Supabase SQL editor.
-- Sign-in itself is Supabase Auth (Google and GitHub); this adds one table for the person's profile and
-- their "email me when there's a release" choice, plus a way for people to delete their own account.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text,
  avatar_url text,
  provider text,
  notify_release boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- Each person can see and change only their own row. Nobody can read anyone else's.
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
drop policy if exists "create own profile" on public.profiles;
create policy "create own profile" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- "Delete account" on the website: removes the sign-in and, through the cascade, the profile.
create or replace function public.delete_my_account()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users where id = auth.uid();
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Who asked for a release email (run this yourself in the SQL editor; it is not reachable from the site):
--   select u.email, p.name from public.profiles p join auth.users u on u.id = p.id where p.notify_release;
