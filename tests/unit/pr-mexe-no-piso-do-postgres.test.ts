import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

const SCRIPT = "scripts/pr-mexe-no-piso-do-postgres.sh";

function responde(paths: string[]): string {
  return execFileSync("bash", [SCRIPT], { input: paths.join("\n") + "\n", encoding: "utf-8" }).trim();
}

describe("pr-move-on-the-postgres-floor", () => {
  it.each([
    ["supabase/baseline.sql"],
    ["supabase/migrations/20260918000000_0300_x.sql"],
    ["supabase/migrations/MANIFEST.md"],
    ["supabase/config.toml"],
    ["scripts/test-db.sh"],
    ["scripts/test-update-com-dados.sh"],
    ["tests/invariants/isolamento-rls.test.ts"],
    ["hostgator-setup-kit/install.sh"],
    ["hostgator-setup-kit/update.sh"],
    [".github/workflows/ci.yml"],
    ["scripts/pr-mexe-no-piso-do-postgres.sh"],
  ])("%s → runs both majors", (path) => {
    expect(responde(["docs/leia.md", path])).toBe("sim");
  });

  it("empty entrance rotates both - not knowing what changed never becomes 'just the one above'", () => {
    expect(responde([])).toBe("sim");
  });

  it("Product PR, unit testing, documentation and other workflow runs only at the top", () => {
    expect(
      responde([
        "app/(app)/leads/page.tsx",
        "components/ui/button.tsx",
        "lib/agent-engine/agent/inbound-turn.ts",
        "lib/database.types.ts",
        "tests/unit/x.test.ts",
        "tests/e2e/leads.spec.ts",
        "docs/runbooks/deploy.md",
        ".changes/fragmento.md",
        ".github/workflows/e2e.yml",
        "package.json",
      ]),
    ).toBe("nao");
  });
});
