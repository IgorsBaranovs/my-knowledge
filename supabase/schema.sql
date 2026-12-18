create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  legacy_id text,
  category text not null check (category in ('recipes', 'movies', 'other')),
  title text not null check (char_length(title) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 500),
  source_text text not null default '',
  detail_sections jsonb not null default '[]'::jsonb,
  tags text[] not null default '{}',
  source_url text,
  image_path text,
  created_at timestamptz not null default now()
);

alter table public.items add column if not exists legacy_id text;
alter table public.items enable row level security;

grant select, insert, update, delete on table public.items to authenticated;

drop policy if exists "Users can view their own items" on public.items;
create policy "Users can view their own items"
  on public.items for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own items" on public.items;
create policy "Users can add their own items"
  on public.items for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own items" on public.items;
create policy "Users can update their own items"
  on public.items for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own items" on public.items;
create policy "Users can delete their own items"
  on public.items for delete to authenticated
  using ((select auth.uid()) = user_id);

create index if not exists items_user_created_idx
  on public.items (user_id, created_at desc);
create unique index if not exists items_user_legacy_id_idx
  on public.items (user_id, legacy_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-images', 'item-images', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can view their own item images" on storage.objects;
create policy "Users can view their own item images"
  on storage.objects for select to authenticated
  using (bucket_id = 'item-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can upload their own item images" on storage.objects;
create policy "Users can upload their own item images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'item-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can delete their own item images" on storage.objects;
create policy "Users can delete their own item images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'item-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
