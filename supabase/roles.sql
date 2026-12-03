-- Adapted from Supabase self-hosting docker/volumes/db/roles.sql.
\getenv pgpass POSTGRES_PASSWORD
ALTER USER supabase_auth_admin WITH PASSWORD :'pgpass';
ALTER USER supabase_storage_admin WITH PASSWORD :'pgpass';
