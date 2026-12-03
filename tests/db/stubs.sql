-- Supabase 環境の最小スタブ（ローカル PostgreSQL でスキーマを検証するため）
create role anon nologin;
create role authenticated nologin;
create schema storage;
create table storage.buckets (id text primary key, name text not null, public boolean default false);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text);
alter table storage.objects enable row level security;
grant usage on schema public, storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;
