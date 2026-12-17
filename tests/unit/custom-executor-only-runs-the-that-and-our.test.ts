import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const STORES = "infra/custom-executor/only-the-that-and-our.sh";
const REPO = "melgarafael/DeskcommCRM";

function stores(event: string, payload: unknown, repo = REPO, actor = "melgarafael"): number {
  const dir = mkdtempSync(join(tmpdir(), "guarda-"));
  const path = join(dir, "evento.json");
  writeFileSync(path, typeof payload === "string" ? payload : JSON.stringify(payload));
  try {
    execFileSync("bash", [STORES], {
      env: { ...process.env, GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: event, GITHUB_EVENT_PATH: path, GITHUB_ACTOR: actor },
      stdio: "pipe",
    });
    return 0;
  } catch (e) {
    return (e as { status: number }).status;
  }
}

const prOf = (origin: string | null) => ({ pull_request: { head: { repo: origin ? { full_name: origin } : null } } });

describe("machine guard", () => {
  it.each([
    ["push", {}],
    ["workflow_dispatch", {}],
    ["schedule", {}],
    ["merge_group", {}],
    ["pull_request", prOf(REPO)],
  ])("accepts %s from within the repository", (event, payload) => {
    expect(stores(event, payload)).toBe(0);
  });

  it.each([
    ["pull_request de fork", "pull_request", prOf("alguem/DeskcommCRM")],
    ["pull_request com o fork apagado", "pull_request", prOf(null)],
    ["pull_request com payload ilegível", "pull_request", "{isto não é json"],
    ["pull_request_target", "pull_request_target", prOf(REPO)],
    ["issue_comment", "issue_comment", {}],
    ["workflow_run", "workflow_run", {}],
    ["evento vazio", "", {}],
  ])("recusa %s", (name, event, payload) => {
    expect(stores(event, payload)).not.toBe(0);
  });

  it.each(["dependabot[bot]", "github-actions[bot]", "renovate[bot]"])(
    "refuses bot %s even with branch PR from this repository and with push",
    (bot) => {
      expect(stores("pull_request", prOf(REPO), REPO, bot)).not.toBe(0);
      expect(stores("push", {}, REPO, bot)).not.toBe(0);
    },
  );

  it("control: the same PR, people, passes", () => {
    expect(stores("pull_request", prOf(REPO), REPO, "webtecnica")).toBe(0);
  });

  it("refuses another repository even with accepted event", () => {
    expect(stores("push", {}, "alguem/OutroRepo")).not.toBe(0);
  });

  it("the image installs the guard as the runner's input hook", () => {
    const dockerfile = readFileSync("infra/custom-executor/Dockerfile", "utf-8");
    expect(dockerfile).toContain("ACTIONS_RUNNER_HOOK_JOB_STARTED=/opt/deskcomm/so-o-que-e-nosso.sh");
    expect(dockerfile).toMatch(/COPY only-the-that-and-our\.sh .*\/opt\/deskcomm\//);
  });
});

// --- routing ----------------------------------------------------------------

const ALL =
  "${{ vars.EXECUTOR_PROPRIO == 'ligado' && (github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository) && 'deskcomm-proprio' || 'ubuntu-latest' }}";
const VPS =
  "${{ vars.RUNNER_PROPRIO == 'ligado' && !endsWith(github.actor, '[bot]') && (github.event_name == 'push' || github.event.pull_request.head.repo.full_name == github.repository) && fromJSON('[\"self-hosted\",\"deskcomm-vps\"]') || 'ubuntu-latest' }}";
const ONLY_PR =
  "${{ matrix.arch == 'arm64' && 'ubuntu-24.04-arm' || (vars.EXECUTOR_PROPRIO == 'ligado' && github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository && 'deskcomm-proprio' || 'ubuntu-latest') }}";

const EXPECTED: Record<string, string> = {
  "ci.yml::verify-parte": ALL,
  "e2e.yml::e2e-parte": ALL,
  "perf.yml::build-and-size": ALL,
  "publish-image.yml::imagem-do-app-sobe": ONLY_PR,
  "publish-image.yml::imagens-de-fundo-sobem": ONLY_PR,
};



function runsOnByJob(): Map<string, string> {
  const map = new Map<string, string>();
  for (const file of readdirSync(".github/workflows").filter((a) => /\.ya?ml$/.test(a))) {
    let job = "";
    let inJobs = false;
    for (const row of readFileSync(`.github/workflows/${file}`, "utf-8").split("\n")) {
      if (/^jobs:\s*$/.test(row)) inJobs = true;
      const j = inJobs && row.match(/^ {2}([a-zA-Z0-9_-]+):\s*$/);
      if (j) job = j[1]!;
      const r = row.match(/^ {4}runs-on: (.*)$/);
      if (r && job) map.set(`${file}::${job}`, r[1]!.trim());
    }
  }
  return map;
}

describe("workflow routing", () => {
  const map = runsOnByJob();

  it("positive control: the cutout sees the jobs", () => {
    expect(map.size).toBeGreaterThanOrEqual(12);
    expect([...map.values()]).toContain("ubuntu-latest");
  });

  it("exactly the heavy jobs can go to the machine, each with the declared expression", () => {
    const inMachine = Object.fromEntries([...map].filter(([, v]) => v.includes("deskcomm-proprio")));
    expect(inMachine).toEqual(EXPECTED);
  });

  it("only the bank matrix goes to the VPS runners, with the declared expression", () => {
    const inVps = Object.fromEntries([...map].filter(([, v]) => v.includes("deskcomm-vps")));
    expect(inVps).toEqual({ "ci.yml::invariants-majors": VPS });
  });

  it("the job on the VPS uses a job HOME and cleans up its containers even on failure", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf-8");
    const job = ci.slice(ci.indexOf("\n  invariants-majors:\n"), ci.indexOf("\n  invariants:\n"));
    expect(job.length, "não achei o job invariants-majors").toBeGreaterThan(100);
    expect(job).toMatch(/if: runner\.environment == 'self-hosted'\n\s+run: \|[\s\S]*?casa="\$RUNNER_TEMP\/home"[\s\S]*?"HOME=\$casa" >> "\$GITHUB_ENV"/);
    expect(job).toMatch(
      /if: always\(\) && runner\.environment == 'self-hosted'\n\s+run: \|\n\s+ids="\$\(docker ps -aq --filter "label=deskcomm\.worktree=\$GITHUB_WORKSPACE"\)"/,
    );

    for (const script of ["scripts/test-db.sh", "scripts/test-update-with-data.sh"]) {
      expect(readFileSync(script, "utf-8"), script).toMatch(/--label "deskcomm\.worktree=\$(ROOT|DONO_WORKTREE)"/);
    }
  });

  it("the output hook cleans by the SAME label that the scripts write", () => {
    const gancho = readFileSync("infra/custom-executor/clears-after.sh", "utf-8");
    expect(gancho).toContain('--filter "label=deskcomm.worktree=${GITHUB_WORKSPACE}"');


    expect(gancho).not.toMatch(/label=[^"]*GITHUB_RUN_ID/);
  });

  it("publishes each architecture in native GitHub runner", () => {
    expect(map.get("publish-image.yml::build-and-push")).toBe(
      "${{ matrix.arch == 'arm64' && 'ubuntu-24.04-arm' || 'ubuntu-latest' }}",
    );
  });

  it("no workflow with pull_request_target sends job to the machine", () => {
    for (const file of readdirSync(".github/workflows")) {
      const text = readFileSync(`.github/workflows/${file}`, "utf-8");
      if (!/^\s+pull_request_target:/m.test(text)) continue;
      expect(text, file).not.toContain("deskcomm-proprio");
      expect(text, file).not.toContain("deskcomm-vps");
    }
  });
});
