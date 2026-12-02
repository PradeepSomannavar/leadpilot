import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";



const SCRIPT = "scripts/pr-alcanca-o-e2e.sh";

function responde(paths: string[]): string {
  return execFileSync("bash", [SCRIPT], { input: paths.join("\n") + "\n", encoding: "utf-8" }).trim();
}

describe("pr-alcanca-o-e2e", () => {
  it.each([
    ["app/(app)/leads/page.tsx"],
    ["components/ui/button.tsx"],
    ["lib/qualquer.ts"],
    ["hooks/use-x.ts"],
    ["supabase/baseline.sql"],
    ["supabase/migrations/20260918000000_0300_x.sql"],
    ["tests/e2e/leads.spec.ts"],
    ["tests/e2e/helpers/login.ts"],
    ["tests/setup/vitest.setup.ts"],
    ["tests/fixtures/x.json"],
    ["scripts/seed-e2e-credentials.ts"],
    ["scripts/gerar-env-e2e.sh"],
    ["package.json"],
    ["pnpm-lock.yaml"],
    ["playwright.config.ts"],
    ["next.config.ts"],
    ["middleware.ts"],
    [".github/workflows/e2e.yml"],
    [".github/actions/preparar-node/action.yml"],
    ["lib/agent-engine/playbooks/platform.md"],
    ["hostgator-setup-kit/install.sh"],
  ])("%s → roda", (path) => {
    expect(responde(["docs/leia.md", path])).toBe("sim");
  });

  it("empty input spins — not knowing what changed never becomes a 'jump'", () => {
    expect(responde([])).toBe("sim");
  });

  it("PR only for documentation, testing of another suite, fragment, foreign workflow and executor skips", () => {
    expect(
      responde([
        "docs/runbooks/deploy.md",
        "tasks/todo.md",
        ".changes/fragmento.md",
        "tests/unit/x.test.ts",
        "tests/invariants/y.test.ts",
        "tests/cercas/selecao.ts",
        "tests/shell/z.test.sh",
        "lib/api/wrappers.test.ts",
        "components/x/y.test.tsx",
        ".github/workflows/ci.yml",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "CLAUDE.md",
        "infra/executor-proprio/vaga.sh",
      ]),
    ).toBe("nao");
  });
});
