# pgonrails-cron-upstream-drift

A Bun script that keeps track of how [PG On Rails](https://github.com/BenIsenstein/pgonrails) differs from the newest self-hosted Supabase release (`self-hosted/v*` tags in `supabase/supabase`).

The update-images job only bumps image versions. Each upstream release also changes compose patterns, env vars, gateway routing, the functions main worker and tests, and those have to be ported by hand. This job finds them:

1. Shallow-clones pgonrails and reads the last synced release from `upstream/synced.json`.
2. Fetches only that release and the newest one from `supabase/supabase` (depth 1, blobless).
3. Runs `upstream/drift.mjs` from the pgonrails repo.
4. When there is drift, opens (or updates) a GitHub issue labeled `upstream-drift` with the report. When the report is clean, it closes the open drift issue.

Required environment variables:
- `GH_TOKEN`

Optional:
- `DRY_RUN=true`: print the issue instead of creating it
- `PGONRAILS_REF`: branch to check (default `main`)
- `SYNCED_RELEASE`: compare from this release instead of `upstream/synced.json`
