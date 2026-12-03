create schema app;
revoke all on schema app from public, anon;
grant usage on schema app to authenticated, service_role;

create table app.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    display_name text not null,
    created_at timestamptz not null default now()
);

create table app.assets (
    id uuid primary key,
    owner_id uuid not null references auth.users (id) on delete cascade,
    name text not null check (char_length(name) between 1 and 80),
    metadata jsonb not null check (jsonb_typeof(metadata) = 'object'),
    quality text not null check (quality in ('low', 'medium', 'high', 'ultra')),
    gaussian_count int not null check (gaussian_count >= 1),
    file_size_bytes bigint not null check (file_size_bytes >= 1),
    created_at timestamptz not null default now()
);

create table app.worlds (
    id uuid primary key,
    owner_id uuid not null references auth.users (id) on delete cascade,
    name text not null check (char_length(name) between 1 and 80),
    environment_id text not null,
    camera jsonb not null,
    settings jsonb not null,
    revision int not null default 1 check (revision >= 1),
    share_token text unique,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table app.world_objects (
    world_id uuid references app.worlds (id) on delete cascade,
    instance_id uuid,
    asset_id uuid not null references app.assets (id) on delete restrict,
    name text not null check (char_length(name) between 1 and 80),
    position float8[3] not null check (array_ndims(position) = 1 and cardinality(position) = 3),
    rotation float8[4] not null check (array_ndims(rotation) = 1 and cardinality(rotation) = 4),
    scale float8[3] not null check (array_ndims(scale) = 1 and cardinality(scale) = 3),
    visible boolean not null,
    locked boolean not null,
    sort_order int not null check (sort_order >= 0),
    primary key (world_id, instance_id),
    unique (world_id, sort_order)
);

create index assets_owner_created on app.assets (owner_id, created_at desc, id);
create index worlds_owner_updated on app.worlds (owner_id, updated_at desc, id);
create index world_objects_asset on app.world_objects (asset_id);

create function app.create_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into app.profiles (id, display_name)
    values (new.id, split_part(new.email, '@', 1));
    return new;
end;
$$;
revoke all on function app.create_profile() from public, anon, authenticated;
create trigger pocketverse_create_profile after insert on auth.users
for each row execute function app.create_profile();

alter table app.profiles enable row level security;
alter table app.assets enable row level security;
alter table app.worlds enable row level security;
alter table app.world_objects enable row level security;

revoke all on all tables in schema app from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema app to service_role;
grant select on app.profiles to authenticated;
grant update (display_name) on app.profiles to authenticated;
grant select, delete on app.assets to authenticated;
grant update (name) on app.assets to authenticated;
grant select, insert, delete on app.worlds to authenticated;
grant update (name, environment_id, camera, settings, revision, share_token, updated_at)
    on app.worlds to authenticated;
grant select, insert, update, delete on app.world_objects to authenticated;

create policy profiles_select on app.profiles for select to authenticated
    using (id = (select auth.uid()));
create policy profiles_update on app.profiles for update to authenticated
    using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy assets_select on app.assets for select to authenticated
    using (owner_id = (select auth.uid()));
create policy assets_update on app.assets for update to authenticated
    using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy assets_delete on app.assets for delete to authenticated
    using (owner_id = (select auth.uid()));
create policy worlds_owner on app.worlds for all to authenticated
    using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy world_objects_owner on app.world_objects for all to authenticated
    using (exists (select 1 from app.worlds where id = world_id and owner_id = (select auth.uid())))
    with check (
        exists (select 1 from app.worlds where id = world_id and owner_id = (select auth.uid()))
        and exists (select 1 from app.assets where id = asset_id and owner_id = (select auth.uid()))
    );

insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', false, 20000000), ('assets', 'assets', false, 64000000);
