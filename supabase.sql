-- Painel Dra. Bruna — cole tudo no Supabase: SQL Editor → New query → Run
-- 1) Quem pode entrar (troque pelos e-mails reais)
create table if not exists public.membros (email text primary key);
insert into public.membros (email) values
  ('SEU-EMAIL@exemplo.com'),
  ('EMAIL-DA-DRA-BRUNA@exemplo.com')
on conflict do nothing;

create or replace function public.is_membro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.membros where lower(email) = lower(auth.jwt() ->> 'email'));
$$;

-- 2) Tabelas do painel
create table if not exists public.clients  (id uuid primary key, data jsonb not null default '{}', updated_at timestamptz default now());
create table if not exists public.events   (id uuid primary key, data jsonb not null default '{}', updated_at timestamptz default now());
create table if not exists public.settings (key text primary key, data jsonb not null default '{}', updated_at timestamptz default now());
create table if not exists public.posts    (id text primary key, data jsonb not null default '{}', updated_at timestamptz default now());
create table if not exists public.prefs    (user_id uuid primary key references auth.users on delete cascade, data jsonb not null default '{}');

-- 3) Segurança: só membros leem e escrevem; cada pessoa só vê as próprias preferências
alter table public.membros  enable row level security;
alter table public.clients  enable row level security;
alter table public.events   enable row level security;
alter table public.settings enable row level security;
alter table public.posts    enable row level security;
alter table public.prefs    enable row level security;

drop policy if exists membros_all on public.clients;
create policy membros_all on public.clients  for all to authenticated using (public.is_membro()) with check (public.is_membro());
drop policy if exists membros_all on public.events;
create policy membros_all on public.events   for all to authenticated using (public.is_membro()) with check (public.is_membro());
drop policy if exists membros_all on public.settings;
create policy membros_all on public.settings for all to authenticated using (public.is_membro()) with check (public.is_membro());
drop policy if exists membros_all on public.posts;
create policy membros_all on public.posts    for all to authenticated using (public.is_membro()) with check (public.is_membro());
drop policy if exists proprio on public.prefs;
create policy proprio on public.prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 4) Atualização ao vivo entre os aparelhos
do $$ begin
  begin alter publication supabase_realtime add table public.clients;  exception when others then null; end;
  begin alter publication supabase_realtime add table public.events;   exception when others then null; end;
  begin alter publication supabase_realtime add table public.settings; exception when others then null; end;
  begin alter publication supabase_realtime add table public.posts;    exception when others then null; end;
end $$;

-- 5) Permissões das tabelas para usuários logados (o RLS acima decide quem vê o quê)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.clients, public.events, public.settings, public.posts, public.prefs to authenticated;
grant select on public.membros to authenticated;
