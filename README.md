# pgonrails-cron-jobs

This is a set of cron jobs which help keep PG On Rails up-to-date with the official Supabase self-hosting example. It is a top priority to maintain complete feature parity between PG On Rails and the official self-hosting method.

Jobs:
- `upstream-drift` (hourly): report drift from the newest upstream `docker/` commit as a GitHub issue, and run an unattended sync in a Railway Sandbox that opens the `automation/upstream-sync` PR (this also covers image bumps and replaces the old `update-images` and `notify-docker-dir` jobs)
- `rebuild-sandbox-checkpoint` (monthly): rebuild the sandbox checkpoint on Railway's current base image
- `sync-config-reference`: sync `CONFIG.md` from Supabase directly into PG On Rails `main`

Learn more about PG On Rails [here.](https://github.com/BenIsenstein/pgonrails)

*"PG On Rails | Self-hosted Supabase. Amazing developer experience. Build and self-host on Railway and beyond."*
