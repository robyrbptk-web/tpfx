-- TPFX Sales Workspace: skema awal untuk backend Supabase.
-- Menggantikan Google Sheets (Apps Script) dengan Postgres + Storage.
-- Semua akses hanya lewat Edge Function `rpc` yang memakai service role,
-- sehingga RLS diaktifkan tanpa policy (menutup akses anon/authenticated).

-- ============================================================
-- AKUN & SESI
-- ============================================================

create table if not exists public.users (
  username    text primary key,
  password    text not null default '',
  nama        text not null default '',
  aktif       text not null default 'Y',
  role        text not null default 'BDO',
  photo_url   text not null default '',
  team        text not null default 'TPFX',
  bio         text not null default '',
  wa          text not null default '',
  created_at  timestamptz not null default now()
);

create table if not exists public.sessions (
  token       text primary key,
  username    text not null,
  expires_at  bigint not null,
  created_at  timestamptz not null default now()
);

create index if not exists sessions_username_idx on public.sessions (username);
create index if not exists sessions_expires_idx on public.sessions (expires_at);

-- State aplikasi per akun (dulu sheet `Data`, dipecah per 40.000 karakter).
create table if not exists public.user_state (
  username   text primary key,
  json       text not null default '{}',
  updated_at timestamptz not null default now()
);

-- Properti global pengganti PropertiesService (mis. target override, TEAM_ROOT_USERS).
create table if not exists public.props (
  key   text primary key,
  value text not null default ''
);

-- ============================================================
-- DATABASE CALON NASABAH
-- ============================================================

create table if not exists public.contacts (
  id          text primary key,
  group_name  text not null default '',
  name        text not null default '',
  seq         text not null default '',
  job         text not null default '',
  phone       text not null default '',
  assigned_to text not null default '',
  created_by  text not null default '',
  created_at  bigint not null default 0,
  status      text not null default 'new',
  status_at   bigint not null default 0,
  team        text not null default 'TPFX'
);

create index if not exists contacts_phone_idx on public.contacts (phone);
-- Satu nomor hanya boleh ada sekali per tim (mencegah duplikat saat impor bersamaan).
create unique index if not exists contacts_phone_team_key on public.contacts (phone, team);
create index if not exists contacts_assigned_idx on public.contacts (assigned_to);
create index if not exists contacts_team_idx on public.contacts (team);

-- ============================================================
-- FEED / POSTINGAN
-- ============================================================

create table if not exists public.posts (
  id          text primary key,
  username    text not null,
  nama        text not null default '',
  body        text not null default '',
  ts          bigint not null default 0,
  image_url   text not null default ''
);

create index if not exists posts_username_idx on public.posts (username);
create index if not exists posts_ts_idx on public.posts (ts desc);

create table if not exists public.post_likes (
  post_id  text not null,
  username text not null,
  ts       bigint not null default 0,
  primary key (post_id, username)
);

create table if not exists public.post_pins (
  post_id  text not null,
  username text not null,
  ts       bigint not null default 0,
  primary key (post_id, username)
);

create table if not exists public.post_comments (
  id       text primary key,
  post_id  text not null,
  username text not null,
  body     text not null default '',
  ts       bigint not null default 0
);

create index if not exists post_comments_post_idx on public.post_comments (post_id);

-- ============================================================
-- CHAT
-- ============================================================

-- seq dipakai sebagai kursor chat (dulu nomor baris sheet).
create table if not exists public.messages (
  seq        bigserial primary key,
  id         text not null unique,
  from_user  text not null,
  to_target  text not null,
  body       text not null default '',
  ts         bigint not null default 0,
  kind       text not null default '',
  file_id    text not null default '',
  file_name  text not null default '',
  mime_type  text not null default '',
  file_size  bigint not null default 0
);

create index if not exists messages_from_idx on public.messages (from_user, seq);
create index if not exists messages_to_idx on public.messages (to_target, seq);

create table if not exists public.chat_summary (
  key_name  text primary key,
  type      text not null default '',
  target    text not null default '',
  body      text not null default '',
  ts        bigint not null default 0,
  from_user text not null default '',
  row_no    bigint not null default 0
);

create table if not exists public.chat_groups (
  id           text primary key,
  name         text not null default '',
  owner        text not null default '',
  members_json text not null default '[]',
  ts           bigint not null default 0,
  team         text not null default 'TPFX'
);

-- ============================================================
-- LOKASI KERJA
-- ============================================================

create table if not exists public.locations (
  username text primary key,
  nama     text not null default '',
  lat      double precision,
  lng      double precision,
  accuracy double precision,
  address  text not null default '',
  ts       bigint not null default 0
);

-- ============================================================
-- STORY
-- ============================================================

create table if not exists public.stories (
  id        text primary key,
  username  text not null,
  nama      text not null default '',
  kind      text not null default 'image',
  body      text not null default '',
  file_id   text not null default '',
  file_name text not null default '',
  mime_type text not null default '',
  size      bigint not null default 0,
  ts        bigint not null default 0,
  expires   bigint not null default 0,
  viewers   jsonb not null default '{}'::jsonb
);

create index if not exists stories_username_idx on public.stories (username);
create index if not exists stories_expires_idx on public.stories (expires);

-- ============================================================
-- WEB PUSH & SIGNALING PANGGILAN
-- ============================================================

create table if not exists public.push_subs (
  endpoint text primary key,
  p256dh   text not null default '',
  auth     text not null default '',
  username text not null default '',
  origin   text not null default '',
  ua       text not null default '',
  ts       bigint not null default 0
);

create index if not exists push_subs_username_idx on public.push_subs (username);

create table if not exists public.signals (
  seq       bigserial primary key,
  room      text not null default '',
  from_user text not null default '',
  to_user   text not null default '',
  type      text not null default '',
  payload   text not null default '{}',
  ts        bigint not null default 0
);

create index if not exists signals_room_idx on public.signals (room, seq);

-- ============================================================
-- KEAMANAN: RLS tanpa policy (hanya service role yang boleh akses)
-- ============================================================

alter table public.users         enable row level security;
alter table public.sessions      enable row level security;
alter table public.user_state    enable row level security;
alter table public.props         enable row level security;
alter table public.contacts      enable row level security;
alter table public.posts         enable row level security;
alter table public.post_likes    enable row level security;
alter table public.post_pins     enable row level security;
alter table public.post_comments enable row level security;
alter table public.messages      enable row level security;
alter table public.chat_summary  enable row level security;
alter table public.chat_groups   enable row level security;
alter table public.locations     enable row level security;
alter table public.stories       enable row level security;
alter table public.push_subs     enable row level security;
alter table public.signals       enable row level security;

-- ============================================================
-- STORAGE: bucket publik untuk lampiran chat, bukti aktivitas, story
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit)
values
  ('chat-files', 'chat-files', true, 8388608),
  ('activity',   'activity',   true, 8388608),
  ('stories',    'stories',    true, 8388608)
on conflict (id) do nothing;
