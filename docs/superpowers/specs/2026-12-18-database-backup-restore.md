# Database backup and restore (Supabase Free plan)

Date: 2026-12-18 · Status: approved by the product owner (no paid plan while FuelOS is being built) · Author: Cowork

## Why

The Supabase Free plan takes no automatic backups (daily backups start on Pro). Supabase recommends Free projects
export their data regularly with `supabase db dump` and keep the copy off-site. FuelOS does that every night with the
GitHub Actions workflow `.github/workflows/db-backup.yml`, at no cost.

## What a backup is

- One encrypted file per night, `fuelos-db-YYYY-MM-DD.tar.gz.gpg`, kept 30 days as a workflow artifact
  (GitHub → Actions → "Database backup" → a run → Artifacts).
- Inside: `roles.sql`, `schema.sql`, `data.sql` from `supabase db dump`.
- Not inside: files in Supabase Storage (APKs, ad images). Auth users are in the database, so they are included.
- Encrypted with `BACKUP_PASSPHRASE`. Lose the passphrase and the backups cannot be opened — keep it in a password
  manager.

## One-time setup (owner)

1. Supabase → project → **Connect** → **Session pooler** → copy the connection string and put the database password in it.
2. GitHub → repository → Settings → Secrets and variables → Actions → New repository secret:
   `SUPABASE_DB_URL` = that string; `BACKUP_PASSPHRASE` = a long passphrase of your choice.
3. Actions → "Database backup" → **Run workflow** once, and check that the run is green and has an artifact.

## Restore drill (do it once now, then every few months)

Restore into a **new, empty** Supabase project — never into the live one for a drill.

1. Create a new free Supabase project (the free plan allows two active projects). Copy its Session pooler string.
2. Download the artifact zip from GitHub and unzip it, then decrypt and unpack:
   ```bash
   gpg -d fuelos-db-YYYY-MM-DD.tar.gz.gpg > backup.tar.gz
   mkdir backup && tar -xzf backup.tar.gz -C backup && cd backup
   ```
3. Load it (needs `psql`; the Supabase guide "Backup and Restore using the CLI" has the same command):
   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file roles.sql --file schema.sql \
     --command 'SET session_replication_role = replica' \
     --file data.sql \
     --dbname "<NEW PROJECT SESSION POOLER STRING>"
   ```
4. Check: in the new project's Table Editor, `stations`, `sales` and `customers` have the same row counts as live.
5. Delete the drill project afterwards (free projects count against the two-project limit).

In a real disaster, the same steps restore into a fresh project; then point the four Vercel apps at it
(`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) and redeploy the Edge Functions and secrets.
