import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

describe("test:shell", () => {
  it("runs the installer validators", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["test:shell"]).toContain("bash hostgator-setup-kit/test-validators.sh");
  });

  it("runs all tests/shell/*.test.sh", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const testShell = pkg.scripts["test:shell"] ?? "";
    const outDoScript = readdirSync(join(process.cwd(), "tests/shell"))
      .filter((f) => f.endsWith(".test.sh"))
      .filter((f) => !testShell.includes(`bash tests/shell/${f}`));
    expect(outDoScript).toEqual([]);
  });

  it("the two pieces that the CI runs add up to the entire test:shell, without repeating", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const all = (pkg.scripts["test:shell"] ?? "").split(" && ");

    expect(all.length).toBeGreaterThan(50);

    const ci = readFileSync(join(process.cwd(), ".github/workflows/ci.yml"), "utf8");
    const step = ci.match(
      /- name: Kit self-host \(bash\)\n\s+if: (.*)\n\s+env:\n\s+KIT_PESADO: (\S+)\n\s+run: (.*)\n/,
    );
    expect(step, "o passo `Kit self-host (bash)` do ci.yml não foi encontrado — esta guarda cegou").not.toBeNull();
    const [, condition, pesado, run] = step!;
    expect(condition, "o kit tem de rodar nas partes 13 e 14").toBe("matrix.parte == 13 || matrix.parte == 14");
    expect(run).toBe(
      `bash scripts/test-shell-shard.sh \${{ matrix.parte == 14 && 'so' || 'menos' }} "$KIT_PESADO"`,
    );

    const piece = (modo: string) =>
      execFileSync("bash", ["scripts/test-shell-shard.sh", modo, pesado!], {
        env: { ...process.env, LISTAR: "1" },
        encoding: "utf8",
      })
        .trim()
        .split(" && ");
    expect(piece("so")).toEqual([`bash ${pesado}`]);
    const together = [...piece("so"), ...piece("menos")];
    expect(new Set(together).size, "um pedaço repete elo do outro").toBe(together.length);
    expect([...together].sort()).toEqual([...all].sort());
  });
});
