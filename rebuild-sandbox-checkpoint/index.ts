import { $ } from "bun";

// Monthly: rebuild the pgonrails-upstream-sync sandbox checkpoint from Railway's current base
// image (OpenCode, Docker, gh updates) with pgonrails' upstream/sandbox/build-checkpoint.mjs,
// which verifies the new checkpoint before swapping it in. On failure, files an issue.
//
// Env: GH_TOKEN (pgonrails issues + clone), GH_PGONRAILS_TOKEN, and RAILWAY_TOKEN or
// RAILWAY_CRON_PROJECT_TOKEN (project token for this environment).
const GH_TOKEN = process.env.GH_TOKEN;
const REPO = "BenIsenstein/pgonrails";
const LABEL = "sandbox-checkpoint";

async function main() {
    if (!GH_TOKEN) throw new Error("GH_TOKEN is required.");
    await $`rm -rf pgonrails`;
    await $`git clone -q --depth 1 ${`https://x-access-token:${GH_TOKEN}@github.com/${REPO}.git`} pgonrails`;
    await $`bun install --cwd pgonrails/upstream`.quiet();

    const env = { ...process.env, RAILWAY_CRON_PROJECT_TOKEN: process.env.RAILWAY_CRON_PROJECT_TOKEN ?? process.env.RAILWAY_TOKEN };
    const result = await $`bun pgonrails/upstream/sandbox/build-checkpoint.mjs`.env(env).nothrow();
    if (result.exitCode === 0) return;

    const tail = `${result.stdout}\n${result.stderr}`.slice(-50000);
    const body = `The monthly sandbox checkpoint rebuild failed (exit ${result.exitCode}); the previous \`pgonrails-upstream-sync\` checkpoint is still in use.\n\n<details><summary>Output (tail)</summary>\n\n\`\`\`\n${tail}\n\`\`\`\n</details>\n\n---\nFiled by pgonrails-cron-jobs/rebuild-sandbox-checkpoint.`;
    const [open] = await github(`/repos/${REPO}/issues?labels=${LABEL}&state=open&per_page=1`);
    if (open) {
        await github(`/repos/${REPO}/issues/${open.number}/comments`, "POST", { body });
    } else {
        await github(`/repos/${REPO}/issues`, "POST", { title: "Sandbox checkpoint rebuild failed", body, labels: [LABEL] });
    }
    process.exit(1);
}

async function github(path: string, method = "GET", body?: unknown) {
    const res = await fetch(`https://api.github.com${path}`, {
        method,
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${GH_TOKEN}`,
            "X-GitHub-Api-Version": "2022-11-28",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
