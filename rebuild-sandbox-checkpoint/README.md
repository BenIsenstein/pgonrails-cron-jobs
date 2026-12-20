# pgonrails-cron-rebuild-sandbox-checkpoint

Monthly Bun job that rebuilds the `pgonrails-upstream-sync` Railway Sandbox checkpoint from Railway's current base image, so the sandbox picks up new OpenCode, Docker and `gh` releases. It runs [`upstream/sandbox/build-checkpoint.mjs`](https://github.com/BenIsenstein/pgonrails/blob/main/upstream/sandbox/build-checkpoint.mjs) from pgonrails, which builds a candidate checkpoint, verifies it, and only then swaps it in. On failure it files (or comments on) a `sandbox-checkpoint` issue in pgonrails; the old checkpoint stays in use.

Schedule: monthly (e.g. `0 6 1 * *`).

Environment variables:
- `GH_TOKEN`: pgonrails clone and issues
- `GH_PGONRAILS_TOKEN`: fine-grained token passed into the sandbox
- `RAILWAY_TOKEN` (or `RAILWAY_CRON_PROJECT_TOKEN`): project token for this environment
