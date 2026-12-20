import { $ } from "bun";
import { resolve } from "node:path";

// Required: GH_TOKEN (pgonrails issues + clone). For sandbox launches (skipped without them):
// RAILWAY_TOKEN or RAILWAY_CRON_PROJECT_TOKEN, GH_PGONRAILS_TOKEN, OPENCODE_API_KEY.
const GH_TOKEN = process.env.GH_TOKEN;
const DRY_RUN = process.env.DRY_RUN === "true";
const REPO = "BenIsenstein/pgonrails";
const BRANCH = "automation/upstream-sync";
const LABEL = "upstream-drift";
const SUPABASE = "supabase/supabase";
const SUPABASE_URL = `https://github.com/${SUPABASE}.git`;
// GitHub rejects issue bodies over 65536 characters.
const MAX_BODY = 60000;
// A sandbox run older than this is presumed hung: report its log and destroy it.
const MAX_RUN_MS = 3 * 60 * 60 * 1000;
const MARKER = "upstream-sync-sandbox";

type Synced = { release: string; commit?: string };
type Run = { id: string; target: string; started: string };

async function main() {
    if (!GH_TOKEN) throw new Error("GH_TOKEN is required.");

    // Baseline: the open automation branch if there is one (its sync may be ahead of main).
    const branchExists = (await $`git ls-remote --heads ${`https://github.com/${REPO}.git`} ${BRANCH}`.text()).trim() !== "";
    const ref = process.env.PGONRAILS_REF ?? (branchExists ? BRANCH : "main");
    await $`rm -rf pgonrails supabase.git`;
    await $`git clone -q --depth 1 --branch ${ref} ${`https://x-access-token:${GH_TOKEN}@github.com/${REPO}.git`} pgonrails`;
    const synced: Synced = await Bun.file("pgonrails/upstream/synced.json").json();
    const baseline = process.env.SYNCED_COMMIT ?? synced.commit;
    if (!baseline) throw new Error(`upstream/synced.json on ${ref} has no commit.`);

    // Target: the newest upstream commit that touched docker/.
    const [latest] = await github(`/repos/${SUPABASE}/commits?sha=master&path=docker&per_page=1`);
    const target: string = process.env.TARGET_COMMIT ?? latest.sha;
    console.log(`pgonrails (${ref}) is synced with ${short(baseline)}; newest upstream docker/ commit is ${short(target)}.`);

    // Only the range drift.mjs reads: history since the baseline's date, no file contents
    // until read (the named remote lets git fetch them lazily), plus release tags in range.
    const base = await github(`/repos/${SUPABASE}/commits/${baseline}`);
    const since = new Date(new Date(base.commit.committer.date).getTime() - 86400_000).toISOString();
    await $`git init -q --bare supabase.git`;
    await $`git --git-dir=supabase.git remote add origin ${SUPABASE_URL}`;
    await $`git --git-dir=supabase.git fetch -q --filter=blob:none --shallow-since=${since} origin +refs/heads/master:refs/heads/master ${target} ${baseline} ${"+refs/tags/self-hosted/*:refs/tags/self-hosted/*"}`.nothrow();
    for (const sha of [baseline, target]) {
        if ((await $`git --git-dir=supabase.git cat-file -e ${`${sha}^{commit}`}`.nothrow().quiet()).exitCode !== 0) {
            throw new Error(`could not fetch upstream commit ${sha}`);
        }
    }

    await $`bun install --cwd pgonrails/upstream`.quiet();
    if (process.env.SYNCED_COMMIT) {
        await Bun.write("pgonrails/upstream/synced.json", JSON.stringify({ ...synced, commit: baseline }));
    }
    const result = await $`bun pgonrails/upstream/drift.mjs --repo supabase.git --target ${target}`.nothrow().quiet();
    if (result.exitCode > 1) throw new Error(`drift.mjs failed:\n${result.stderr.toString()}`);
    const report = result.stdout.toString();
    if (!report.trim()) throw new Error(`drift.mjs printed no report (exit ${result.exitCode}):\n${result.stderr.toString()}`);
    const drifted = result.exitCode === 1;

    const open = await github(`/repos/${REPO}/issues?labels=${LABEL}&state=open&per_page=10`);
    let issue = open[0];

    if (!drifted) {
        if (ref === BRANCH) {
            // Synced on the automation branch; the PR's "Closes #n" closes the issue on merge.
            console.log(`No drift on ${BRANCH}; waiting for its PR to merge.`);
        } else {
            console.log("No drift.");
            if (issue) {
                await act(`Closing #${issue.number}`, () =>
                    github(`/repos/${REPO}/issues/${issue.number}`, "PATCH", { state: "closed", state_reason: "completed" })
                );
            }
        }
        return;
    }

    const title = `Upstream drift: ${short(target)} (synced ${short(baseline)}, ${synced.release})`;
    const body =
        (report.length > MAX_BODY ? `${report.slice(0, MAX_BODY)}\n\n…truncated. Run \`node upstream/drift.mjs\` for the full report.` : report) +
        `\n\n---\nFiled by pgonrails-cron-jobs/upstream-drift (baseline from \`${ref}\`).`;

    if (!issue) {
        await ensureLabel();
        issue = await act("Opening a drift issue", () => github(`/repos/${REPO}/issues`, "POST", { title, body, labels: [LABEL] }));
    } else if (issue.title !== title || issue.body !== body) {
        await act(`Updating #${issue.number}`, () => github(`/repos/${REPO}/issues/${issue.number}`, "PATCH", { title, body }));
    } else {
        console.log(`#${issue.number} is already up to date.`);
    }
    if (DRY_RUN) console.log(`\n${title}\n\n${body}`);

    await sync(issue?.number, target);
}

// Launch at most one sandbox sync at a time, never twice for the same target. Runs are
// recorded as hidden markers in issue comments (sandboxes can't be named).
async function sync(issueNumber: number | undefined, target: string) {
    const token = process.env.RAILWAY_TOKEN ?? process.env.RAILWAY_CRON_PROJECT_TOKEN;
    if (!issueNumber || !token || !process.env.GH_PGONRAILS_TOKEN || !process.env.OPENCODE_API_KEY) {
        console.log("Sandbox launch skipped: missing issue or sandbox credentials.");
        return;
    }
    const sandbox = await import(resolve("pgonrails/upstream/sandbox/sandbox.mjs"));
    const auth = sandbox.railwayAuth(token);

    const last = await lastRun(issueNumber);
    if (last) {
        const info = (await sandbox.Sandbox.list(auth)).find((s: { id: string }) => s.id === last.id);
        const alive = info && info.status !== "DESTROYED" && info.status !== "FAILED";
        if (alive) {
            const sbx = await sandbox.Sandbox.connect(last.id, auth);
            const finished = (await sbx.exec("cat /root/run.status 2>/dev/null")).stdout.trim() !== "";
            if (!finished) {
                const age = Date.now() - Date.parse(last.started);
                if (age < MAX_RUN_MS) {
                    console.log(`Sandbox ${last.id} is still syncing ${short(last.target)} (${Math.round(age / 60000)} min).`);
                    return;
                }
                const log = (await sbx.exec("tail -c 50000 /root/run.log")).stdout;
                await act(`Reaping hung sandbox ${last.id}`, async () => {
                    await comment(
                        issueNumber,
                        `Sandbox sync to \`${short(last.target)}\` **timed out** after ${Math.round(age / 60000)} min; destroyed it.\n\n<details><summary>Run log (tail)</summary>\n\n\`\`\`\n${log}\n\`\`\`\n</details>`
                    );
                    await sbx.destroy();
                });
            }
        }
        if (last.target === target) {
            console.log(`Already ran a sync for ${short(target)}; not relaunching (fix by hand, or wait for a newer commit).`);
            return;
        }
    }

    await act(`Launching a sandbox sync to ${short(target)}`, async () => {
        const sbx = await sandbox.refreshedSandbox({
            auth,
            env: {
                OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
                ...(process.env.UPSTREAM_SYNC_MODEL ? { UPSTREAM_SYNC_MODEL: process.env.UPSTREAM_SYNC_MODEL } : {}),
            },
        });
        const session = await sbx.exec(`bash /root/pgonrails/upstream/sandbox/run.sh ${target}`).detach();
        const run: Run = { id: sbx.id, target, started: new Date().toISOString() };
        await comment(issueNumber, `Started a sandbox sync to \`${short(target)}\` (sandbox \`${sbx.id}\`, session \`${session}\`).\n\n<!-- ${MARKER}: ${JSON.stringify(run)} -->`);
    });
}

async function lastRun(issueNumber: number): Promise<Run | undefined> {
    const comments = await github(`/repos/${REPO}/issues/${issueNumber}/comments?per_page=100`);
    const re = new RegExp(`<!-- ${MARKER}: (\\{.*\\}) -->`);
    for (const c of comments.reverse()) {
        const m = c.body?.match(re);
        if (m) return JSON.parse(m[1]);
    }
}

const short = (sha: string) => sha.slice(0, 10);

async function act<T>(description: string, fn: () => Promise<T>): Promise<T | undefined> {
    console.log(`${DRY_RUN ? "[dry run] " : ""}${description}...`);
    if (!DRY_RUN) return fn();
}

const comment = (n: number, body: string) => github(`/repos/${REPO}/issues/${n}/comments`, "POST", { body });

async function ensureLabel() {
    const res = await fetch(`https://api.github.com/repos/${REPO}/labels/${LABEL}`, { headers: headers() });
    if (res.status === 404) {
        await act(`Creating label "${LABEL}"`, () =>
            github(`/repos/${REPO}/labels`, "POST", {
                name: LABEL,
                color: "d4c5f9",
                description: "PG On Rails differs from upstream self-hosted Supabase",
            })
        );
    }
}

function headers() {
    return {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${GH_TOKEN}`,
        "X-GitHub-Api-Version": "2022-11-28",
    };
}

async function github(path: string, method = "GET", body?: unknown) {
    const res = await fetch(`https://api.github.com${path}`, {
        method,
        headers: headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
        throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
    }
    return res.json();
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
