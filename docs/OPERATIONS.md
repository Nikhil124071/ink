# Operations

## First-time production setup (owner + Claude)

1. Supabase: create the project (region Mumbai). Copy the **Transaction pooler** connection string.
2. Vercel: import the repo; add the variables from `.env.example` (secrets only in Vercel).
3. Run migrations once: `DATABASE_URL=... npm run db:migrate` (safe to repeat).
4. Add users (role and studios) — until the admin screen exists, run in the Supabase SQL editor:
   `insert into users(email, name, role, studio_codes) values ('name@yourdomain', 'Name', 'studio_manager', '{BLR}');`
5. Scheduler for Chat monitoring (Supabase, free): enable `pg_cron` and `pg_net`, then
   ```sql
   select cron.schedule('chat-sync', '*/5 * * * *', $$
     select net.http_get('https://<your-app>/api/jobs/chat-sync', headers => jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'))
   $$);
   ```
   (Vercel's free plan only allows daily cron jobs; GitHub Actions schedules use paid minutes on private repos.)

## Deploys and rollback

- Every push to `main` runs CI (tests + build) and Vercel deploys it. Pull requests get preview URLs.
- Roll back: Vercel → Deployments → previous deployment → **Promote to production**. Database migrations are additive; a migration that removes or rewrites data needs owner approval and a backup first.

## Backups and restore

| Plan | What you get |
| --- | --- |
| Supabase Free | no managed backups — use the nightly export below |
| Supabase Pro (~$25/month) | daily backups kept 7 days, restore from the dashboard; point-in-time recovery is an add-on |

Nightly export (any plan): `pg_dump "$DATABASE_URL" --format=custom --file=aliens-$(date +%F).dump`, stored in the owner's Google Drive, never in the repository.

Restore drill (do once a month, into a scratch project, never production):
`pg_restore --clean --no-owner --dbname "$SCRATCH_DATABASE_URL" aliens-YYYY-MM-DD.dump`, then run `npm test` against it and compare row counts.

## Access

- Revoke a person: `update users set active = false where email = ...` — takes effect on their next request.
- Rotate a secret: create the new key, update Vercel, redeploy, delete the old key.
- Audit: `select * from audit_log order by at desc` (no message text or contact details are logged).

## Old ADI (Apps Script)

Keep it running unchanged until each capability is migrated and verified in V2 (see the requirements register). To recover its source code, read-only: open `/admin/recover-backend` in the app and follow the four steps; it saves one JSON file to the owner's Drive.
