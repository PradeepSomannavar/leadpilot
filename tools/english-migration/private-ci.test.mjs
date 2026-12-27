import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const source = fs.readFileSync(path.join(root, "scripts/check-kit-isolamento.sh"), "utf8");
const start = source.indexOf('release="${CONFERENCIA_KIT_RELEASE:-}"');
const end = source.indexOf('ANTES_DO_FILTRO="', start);
assert.ok(start >= 0 && end > start);
const selection = source.slice(start, end);
const bash = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";

function runSelection(environment = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "private-ci-release-"));
  const calls = path.join(directory, "calls.txt");
  const script = `
set -euo pipefail
ROOT="$PWD"
KIT="$PWD/unused-kit"
gh() {
  printf '%s\\n' "$*" >> "$CALLS"
  if [ "\${SIMULATE_RELEASE_FAILURE:-0}" = 1 ]; then return 1; fi
  if [ "$1 $2" = "release view" ]; then printf 'v9.0.0\\n'; return 0; fi
  return 1
}
${selection}
printf 'selected=%s\\nsource=%s\\n' "$release" "$origem_das_tags"
`;
  const result = spawnSync(bash, ["-c", script], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      GH_TOKEN: "synthetic-test-token-never-sent",
      CONFERENCIA_KIT_REPO: "",
      CONFERENCIA_KIT_RELEASE: "",
      SIMULATE_RELEASE_FAILURE: "0",
      CALLS: calls,
      ...environment,
    },
  });
  return { ...result, calls: fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : "" };
}

test("explicit release repository is used for both metadata and fetched tags", () => {
  const result = runSelection({ CONFERENCIA_KIT_REPO: "example/release-source" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /selected=v9\.0\.0/);
  assert.match(result.stdout, /source=https:\/\/github\.com\/example\/release-source\.git/);
  assert.equal(result.calls.trim(), "release view -R example/release-source --json tagName -q .tagName");
});

test("explicit pinned release retains the explicit repository without network discovery", () => {
  const result = runSelection({ CONFERENCIA_KIT_REPO: "example/release-source", CONFERENCIA_KIT_RELEASE: "v8.0.0" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /selected=v8\.0\.0/);
  assert.match(result.stdout, /source=https:\/\/github\.com\/example\/release-source\.git/);
  assert.equal(result.calls, "");
});

test("unset repository preserves existing local-repository release discovery", () => {
  const result = runSelection();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /source=origin/);
  assert.equal(result.calls.trim(), "release view --json tagName -q .tagName");
});

test("explicit source discovery failure stays closed without another source", () => {
  const result = runSelection({ CONFERENCIA_KIT_REPO: "example/release-source", SIMULATE_RELEASE_FAILURE: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /nenhuma origem alternativa foi usada/);
  assert.equal(result.calls.trim().split("\n").length, 1);
});

for (const invalid of ["https://github.com/example/repo", "example/repo --help", "../repo", "example/repo/extra"]) {
  test(`rejects invalid release repository ${invalid} before calling gh`, () => {
    const result = runSelection({ CONFERENCIA_KIT_REPO: invalid });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /owner\/repository/);
    assert.equal(result.calls, "");
  });
}

test("preview metadata has read-only PR access and reports unreadable file lists", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(workflow, /verify-parte:\n\s+permissions:\n\s+contents: read\n(?:\s+#[^\n]*\n)*\s+pull-requests: read/);
  assert.match(workflow, /if ! gh api --paginate[^\n]+\/files[^\n]+; then\n\s+echo "::warning::[^\n]+NÃO MEDIDA"\n\s+exit 0\n\s+fi/);
  assert.match(workflow, /CONFERENCIA_KIT_REPO: \$\{\{ vars\.CI_KIT_RELEASE_REPOSITORY \}\}/);
  assert.match(workflow, /timeout-minutes: 15/);
  assert.match(workflow, /run: pnpm test:unit --project produto --shard=\$\{\{ matrix\.parte \}\}\/6/);
});
