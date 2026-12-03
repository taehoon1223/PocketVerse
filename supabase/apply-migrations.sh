#!/bin/sh
set -eu

# Apply each version with its history entry in the same transaction.
export LC_ALL=C
for migration in /pocketverse/migrations/*.sql; do
    file=${migration##*/}
    version=${file%%_*}
    psql -X -q -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -v version="$version" -v migration="$migration" <<'SQL'
begin;
set local client_min_messages = warning;
select pg_advisory_xact_lock(16132259) as lock \gset
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
    version text primary key,
    statements text[],
    name text
);
select not exists (
    select from supabase_migrations.schema_migrations where version = :'version'
) as pending \gset
\if :pending
\echo Applying migration :migration
\i :migration
insert into supabase_migrations.schema_migrations(version) values (:'version');
\endif
commit;
SQL
done
