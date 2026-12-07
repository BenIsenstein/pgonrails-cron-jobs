import { $ } from "bun";

const GH_TOKEN = process.env.GH_TOKEN;
const DRY_RUN = process.env.DRY_RUN === "true";
const PGONRAILS_REF = process.env.PGONRAILS_REF ?? "main";
const REPO = "BenIsenstein/pgonrails";
const LABEL = "upstream-drift";
const SUPABASE_URL = "https://github.com/supabase/supabase.git";
// GitHub rejects issue bodies over 65536 characters.
const MAX_BODY = 60000;

async function main() {
    if (!GH_TOKEN) {
        throw new Error("GH_TOKEN is required.");
    }

    await $`rm -rf pgonrails supabase.git`;
    await $`git clone --depth 1 --branch ${PGONRAILS_REF} ${`https://BenIsenstein:${GH_TOKEN}@github.com/${REPO}.git`} pgonrails`;

    const synced: { release: string } = await Bun.file("pgonrails/upstream/synced.json").json();
    if (process.env.SYNCED_RELEASE) {
        // Compare from another baseline (testing, or re-reporting an older range)
        synced.release = process.env.SYNCED_RELEASE;
        await Bun.write("pgonrails/upstream/synced.json", JSON.stringify(synced));
    }
    const baseline = `self-hosted/v${synced.release}`;

    // Newest self-hosted release tag upstream
    const tags = (await $`git ls-remote --tags --refs ${SUPABASE_URL} "refs/tags/self-hosted/v*"`.text())
        .split("\n")
        .map((line) => line.split("refs/tags/")[1])
        .filter(Boolean)
        .sort((a, b) => Bun.semver.order(a.replace("self-hosted/v", ""), b.replace("self-hosted/v", "")));
    const target = tags.at(-1)!;

    console.log(`pgonrails is synced with ${baseline}; newest upstream release is ${target}.`);

    // Only the two releases being compared, without file contents until they're read
    // (a named remote lets git fetch file contents lazily as drift.mjs reads them)
    await $`git init -q --bare supabase.git`;
    await $`git --git-dir=supabase.git remote add origin ${SUPABASE_URL}`;
    await $`git --git-dir=supabase.git fetch -q --filter=blob:none --depth 1 origin ${`refs/tags/${target}:refs/tags/${target}`} ${`refs/tags/${baseline}:refs/tags/${baseline}`}`;

    await $`bun install --cwd pgonrails/upstream`.quiet();
    const result = await $`bun pgonrails/upstream/drift.mjs --repo supabase.git --target ${target}`.nothrow().quiet();
    if (result.exitCode > 1) {
        throw new Error(`drift.mjs failed:\n${result.stderr.toString()}`);
    }
    const report = result.stdout.toString();
    const drifted = result.exitCode === 1;

    const open = await github(`/repos/${REPO}/issues?labels=${LABEL}&state=open&per_page=10`);
    const existing = open[0];

    if (!drifted) {
        console.log("No drift.");
        if (existing) {
            await act(`Closing #${existing.number}`, () =>
                github(`/repos/${REPO}/issues/${existing.number}`, "PATCH", { state: "closed", state_reason: "completed" })
            );
        }
        return;
    }

    const title = `Upstream drift: self-hosted ${target.replace("self-hosted/", "")} (synced ${synced.release})`;
    const body =
        (report.length > MAX_BODY ? `${report.slice(0, MAX_BODY)}\n\n…truncated. Run \`node upstream/drift.mjs\` for the full report.` : report) +
        `\n\n---\nFiled by pgonrails-cron-jobs/upstream-drift.`;

    if (existing && existing.title === title && existing.body === body) {
        console.log(`#${existing.number} is already up to date.`);
        return;
    }

    if (existing) {
        await act(`Updating #${existing.number}`, () => github(`/repos/${REPO}/issues/${existing.number}`, "PATCH", { title, body }));
    } else {
        await ensureLabel();
        await act("Opening a drift issue", () => github(`/repos/${REPO}/issues`, "POST", { title, body, labels: [LABEL] }));
    }

    if (DRY_RUN) {
        console.log(`\n${title}\n\n${body}`);
    }
}

async function act(description: string, fn: () => Promise<unknown>) {
    console.log(`${DRY_RUN ? "[dry run] " : ""}${description}...`);
    if (!DRY_RUN) {
        await fn();
    }
}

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
