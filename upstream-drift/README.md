# pgonrails-cron-upstream-drift

A Bun script that keeps [PG On Rails](https://github.com/BenIsenstein/pgonrails) in sync with self-hosted Supabase (`supabase/supabase` `docker/`) commit by commit, and starts an unattended sync in a Railway Sandbox when upstream moves. Schedule: hourly.

Each run:
1. Reads the synced upstream commit from `upstream/synced.json`, on `automation/upstream-sync` if that branch exists (an open sync PR may be ahead of `main`), else on `main`.
2. Finds the newest upstream commit that touched `docker/` and fetches only that range (blobless, shallow).
3. Runs `upstream/drift.mjs` from the pgonrails clone (exit 0 clean, 1 drift, 2 error).
4. On drift, opens or updates the GitHub issue labeled `upstream-drift`. When clean on `main`, closes it; when clean only on the automation branch, leaves it for the PR to close.
5. On drift, manages one sandbox sync at a time, tracked by hidden markers in the issue's comments (sandboxes can't be named):
   - a run younger than 3h without `/root/run.status` is left alone;
   - an older one is reported (log tail) on the issue and destroyed;
   - a target that already had a run isn't relaunched;
   - otherwise it boots the `pgonrails-upstream-sync` checkpoint, refreshes and re-saves it (`refreshedSandbox()` from pgonrails' `upstream/sandbox/sandbox.mjs`), and starts `upstream/sandbox/run.sh <target>` detached. The run opens or updates the `automation/upstream-sync` PR and comments its result on the issue.

This replaces the old `update-images` (image bumps are part of every sync) and `notify-docker-dir` (the issue is the notification) jobs.

Required environment variables:
- `GH_TOKEN`: pgonrails clone, issues, upstream commit lookups

For sandbox syncs (launches are skipped without them):
- `RAILWAY_TOKEN` (or `RAILWAY_CRON_PROJECT_TOKEN`): project token for this environment
- `GH_PGONRAILS_TOKEN`: fine-grained pgonrails token passed into the sandbox (contents, PRs, issues)
- `OPENCODE_API_KEY`: OpenCode Go key for the sandbox
- `UPSTREAM_SYNC_MODEL` (optional): defaults to `opencode-go/deepseek-v4.1-flash`

Optional:
- `DRY_RUN=true`: print actions instead of taking them
- `PGONRAILS_REF`: read `synced.json` from this branch
- `SYNCED_COMMIT`: compare from this upstream commit instead of `synced.json`
- `TARGET_COMMIT`: compare to this upstream commit instead of the newest `docker/` commit
