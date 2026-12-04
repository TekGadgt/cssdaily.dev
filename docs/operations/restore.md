# Restoring challenge data

Challenge data lives in Cloudflare D1 (`cssdaily`), and target images in R2 (`cssdaily-assets`, served at `assets.cssdaily.dev`). Pick the lightest option that fixes the problem.

## Before restoring D1: save the current account deletions

Both D1 options below rewind `account_deletions` along with everything else, so a restore can bring back accounts that were deleted after the point it restores to. Before restoring anything, save the deletions as they are **now**, while the live table still has them:

```bash
npx wrangler d1 execute cssdaily --remote --json \
  --command "SELECT user_id, deleted_at FROM account_deletions" > deletions.json
jq -r '.[0].results[] | "INSERT OR IGNORE INTO account_deletions (user_id, deleted_at) VALUES (\u0027\(.user_id)\u0027, \(.deleted_at));"' \
  deletions.json > deletions.sql
```

User ids are Better Auth's random alphanumeric ids, so the quoting is safe. The files hold only those ids and timestamps, but delete them once the restore is done.

If the live table can't be read (the incident damaged it), use the newest copy you can find: Time Travel to just before the incident, or the latest export.

## After restoring D1: re-apply the deletions

Run this after either restore, **before** redeploying. It merges the saved deletions back in, then deletes those users again. Their sessions and accounts go too, via `ON DELETE CASCADE`. Skip the first command if `deletions.sql` is empty.

```bash
npx wrangler d1 execute cssdaily --remote --file deletions.sql
npx wrangler d1 execute cssdaily --remote --command "DELETE FROM \"user\" WHERE id IN (SELECT user_id FROM account_deletions)"
```

## 1. Recent mistake in D1: Time Travel

D1 keeps point-in-time history: 7 days on the Workers Free plan, 30 on Paid.

1. Save the current account deletions (above).
2. Restore:
   ```bash
   npx wrangler d1 time-travel info cssdaily --remote               # current bookmark
   npx wrangler d1 time-travel restore cssdaily --remote --timestamp=<RFC3339 or unix>
   ```
3. Re-apply the deletions (above).
4. Redeploy so the site rebuilds from the restored data: `gh workflow run deploy.yml --ref main`.

## 2. Older than Time Travel: weekly export

The private bucket `cssdaily-backups` holds:

- `d1/<YYYY-MM-DD>.sql`: full D1 exports (the newest 12 are kept);
- `manifests/<YYYY-MM-DD>.json`: row count, the export's MD5, and the MD5 of every image;
- `targets/<mode>/<file>`: every target image ever published (never pruned).

Each backup run has already loaded its export into a throwaway local database and checked the row count, so a stored export is known to restore.

1. Save the current account deletions (above).
2. Download the export, using the **backup** bucket's credentials. The R2 dashboard (bucket → object → Download) is simplest.
3. Check it: compare `md5 -q <file>` with `d1.md5` in that date's manifest.
4. Optionally rehearse locally: `npx wrangler d1 execute cssdaily --local --persist-to .restore-test --file <file>`. Then delete `.restore-test`.
5. Restore into production. This **replaces** all of the data, so be sure first. The export recreates every table, so drop them all first; children go before `user` because D1 enforces foreign keys:
   ```bash
   npx wrangler d1 execute cssdaily --remote --command "DROP TABLE IF EXISTS session; DROP TABLE IF EXISTS account; DROP TABLE IF EXISTS verification; DROP TABLE IF EXISTS \"user\"; DROP TABLE IF EXISTS account_deletions; DROP TABLE IF EXISTS plays; DROP TABLE IF EXISTS challenges; DROP TABLE IF EXISTS d1_migrations"
   npx wrangler d1 execute cssdaily --remote --file <file>
   ```
6. Re-apply the deletions (above).
7. Redeploy: `gh workflow run deploy.yml --ref main`.

## 3. A target image is missing or wrong in `cssdaily-assets`

Copy it back from `cssdaily-backups/targets/<mode>/<file>`. Its MD5 must match that image's entry in the latest manifest. Published images are content-addressed and never change, so the backup copy is exactly what the site expects.

## 4. Abandoning D1/R2 entirely (Phase 2 rollback)

`npm run data:pull -- --require-d1 --layout repo --with-images` writes everything back to the old repo layout: `src/data/{challenges,tailwind-challenges}/` and `public/targets/`, with images checksum-verified. For the full procedure, see Task 9 of `docs/superpowers/plans/2026-11-11-challenge-data-to-d1-and-r2.md`.
