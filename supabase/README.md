# PocketVerse local Supabase

Run `powershell -File scripts/start-supabase.ps1` from the repository root with Docker
Desktop running. The script generates a random DB password and JWT signing secret,
derives the two local API keys, and stores them in the ignored root `.env` on first use.
It starts the Compose project `pocketverse-supabase` and applies pending SQL migrations.

- `scripts/start-supabase.ps1 -Status` shows service status and the API and DB ports.
- `scripts/start-supabase.ps1 -Reset` deletes this project's DB and Storage volumes,
  recreates them, and applies every migration in order. Existing local users,
  Worlds, Assets and uploaded files in these volumes are removed.
- The backend and GPU worker use the URL, DB URL and service-role key in `.env`.
  The backend also uses the JWT secret. In other worktrees, put these settings
  in the corresponding ignored `.env`. For the web, copy the URL and anon key
  to `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `web/.env.local`.
- Verify the listeners with `Get-NetTCPConnection -State Listen -LocalPort 54321,54322`
  and `docker port pocketverse-supabase-gateway-1` / `docker port pocketverse-supabase-db-1`.

## Source and service selection

The Compose service configuration and password initialization are adapted from
[Supabase self-hosting Docker at commit 9052601fafa598dabc3e9f14026ddd249141407b](https://github.com/supabase/supabase/tree/9052601fafa598dabc3e9f14026ddd249141407b/docker),
with the upstream [Apache License 2.0](LICENSE). Compose pins the exact Supabase
container versions and digests. The Postgres image's
`/docker-entrypoint-initdb.d/init-scripts` creates the Auth and Storage schemas
and roles, including the `auth.uid()` function. `roles.sql` supplies the
instance's generated password to the Auth and Storage database logins.
GoTrue uses `GOTRUE_MAILER_AUTOCONFIRM=true` so local email/password signup
returns a session without sending mail.

Postgres stores the application records, Auth issues sessions, and Storage
serves the two private buckets. Kong preserves the `/auth/v1` and `/storage/v1`
routes used by Supabase clients. PostgREST, Studio, Realtime, Edge Functions,
the mail catcher, the analytics stack, Imgproxy and the pooler are omitted.
Storage talks directly to Postgres and the backend connects directly to the
database. There is no `/rest/v1` route. Only Kong and Postgres publish host
ports, both explicitly on IPv4 loopback.

The Supabase CLI Docker modes tested on Windows exposed wildcard listeners.
CLI 2.122.1 ignored the bridge network's loopback publish default on this host.
CLI 3.5.0's experimental Docker runtime used loopback for internal containers
and wildcard listeners for its API and DB host proxies. The local Compose
project replaces CLI startup and reset. SQL migration files keep Supabase
CLI's timestamped naming convention and versions are tracked in
`supabase_migrations.schema_migrations`.
