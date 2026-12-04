import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

import { describe, expect, it } from "vitest";

const SCRIPT = "scripts/pr-mexe-na-imagem.sh";

function responde(paths: string[]): string {
  return execFileSync("bash", [SCRIPT], { input: paths.join("\n") + "\n", encoding: "utf-8" }).trim();
}

describe("pr-move-the-image", () => {
  it.each([
    ["Dockerfile"],
    ["Dockerfile.worker"],
    ["Dockerfile.scheduler"],
    [".dockerignore"],
    ["package.json"],
    ["pnpm-lock.yaml"],
    ["patches/algum.patch"],
    ["next.config.ts"],
    ["tsconfig.json"],
    ["lib/qualquer.ts"],
    ["workers/event-log.ts"],
    ["docker/scheduler/entrypoint.sh"],
    ["public/logo.png"],
    ["lib/agent-engine/playbooks/platform.md"],
    ["supabase/baseline.sql"],
    [".github/workflows/publish-image.yml"],
    [".github/algum/script.ts"],
  ])("%s → builds", (path) => {
    expect(responde(["docs/leia.md", path])).toBe("sim");
  });

  it("empty input builds — not knowing what changed never becomes 'jump'", () => {
    expect(responde([])).toBe("sim");
  });

  it("PR only for documentation, testing, fragments and other workflow skips", () => {
    expect(
      responde([
        "docs/runbooks/deploy.md",
        "tests/unit/x.test.ts",
        "tests/e2e/y.spec.ts",
        ".changes/fragmento.md",
        ".github/workflows/ci.yml",
        "CLAUDE.md",
        "playwright.config.ts",
      ]),
    ).toBe("nao");
  });

  const ignored = readFileSync(".dockerignore", "utf-8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  it("every .dockerignore entry skips", { timeout: 60_000 }, () => {
    const amostras = ignored.map((e) => e.replace(/\*/g, "amostra"));
    const program = `for a in "$@"; do
      r1=$(printf '%s\\n' "$a" | bash ${SCRIPT})
      r2=$(printf '%s\\n' "$a/amostra.txt" | bash ${SCRIPT})
      [ "$r1" = sim ] && [ "$r2" = sim ] && echo "$a"
    done; true`;
    const notPulam = execFileSync("bash", ["-c", program, "_", ...amostras], { encoding: "utf-8" })
      .split("\n")
      .filter(Boolean);
    expect(amostras.length).toBeGreaterThan(15);
    expect(notPulam).toEqual([]);
  });

  it("the mirror of .dockerignore in the script has no entry that .dockerignore does not have", () => {
    const source = readFileSync(SCRIPT, "utf-8");
    const block = [...source.matchAll(/^\s*(?:\|\s*)?((?:[.\w*-]+(?:\/\*)?\s*\|\s*)*[.\w*-]+(?:\/\*)?)\s*(?:\\|\) ;;)$/gm)]
      .flatMap((m) => (m[1] ?? "").split("|").map((s) => s.trim()))
      .filter(Boolean);
    const doMirror = block
      .map((p) => p.replace(/\/\*$/, ""))
      .filter((p) => !p.startsWith(".github") && p !== "*.md");
    expect(doMirror.length).toBeGreaterThan(15);
    expect(doMirror.filter((p) => !ignored.includes(p))).toEqual([]);
  });

  const ONLY_OUT_OF_IMAGE = new Set([

    "scripts/seed-e2e-credentials.ts",
    "scripts/smoke-asaas.ts",
  ]);



  it("the installation backup folder is outside the build context", () => {
    expect(readFileSync("hostgator-setup-kit/backup.sh", "utf-8")).toContain("$PROJECT_DIR/backups");
    expect(ignored).toContain("backups");
  });

  it("no file included in the image imports from the folder that .dockerignore excludes", () => {
    const foldersOut = new Set(ignored.filter((e) => !e.includes("*") && !e.includes(".")));
    for (const p of ["docs", "tests", "tasks"]) expect(foldersOut.has(p)).toBe(true);
    const outDoContext = (path: string) => foldersOut.has(path.split("/")[0] ?? "");

    const files = execFileSync("git", ["ls-files", "*.ts", "*.tsx", "*.mts", "*.js", "*.mjs"], {
      encoding: "utf-8",
    })
      .split("\n")
      .filter((f) => f && !f.startsWith(".") && !outDoContext(f) && !f.includes("node_modules/"))


      .filter((f) => !/\.test\.[cm]?[jt]sx?$/.test(f))
      .filter((f) => !ONLY_OUT_OF_IMAGE.has(f));
    expect(files.length).toBeGreaterThan(500);

    const IMPORT = /(?:from\s+|import\s*\(\s*|import\s+|require\(\s*)['"]((?:\.{1,2}\/|@\/)[^'"]+)['"]/g;
    const violations: string[] = [];
    for (const f of files) {
      const source = readFileSync(f, "utf-8");
      for (const m of source.matchAll(IMPORT)) {
        const esp = m[1] ?? "";
        const target = esp.startsWith("@/") ? esp.slice(2) : normalize(join(dirname(f), esp));
        if (outDoContext(target)) violations.push(`${f} → ${esp}`);
      }
    }
    expect(violations).toEqual([]);
  });
});
