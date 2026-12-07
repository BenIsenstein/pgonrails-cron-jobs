# pgonrails-cron-jobs

This is a set of cron jobs which help keep PG On Rails up-to-date with the official Supabase self-hosting example. It is a top priority to maintain complete feature parity between PG On Rails and the official self-hosting method.

Jobs:
- Update Docker image versions via PR
- Notify me when work has been committed in `/docker` in the offical repo
- Sync `CONFIG.md` from Supabase directly into PG On Rails `main`
- Report drift from the newest self-hosted release (compose, env vars, gateway, functions worker, images) as a GitHub issue

Learn more about PG On Rails [here.](https://github.com/BenIsenstein/pgonrails)

*"PG On Rails | Self-hosted Supabase. Amazing developer experience. Build and self-host on Railway and beyond."*
