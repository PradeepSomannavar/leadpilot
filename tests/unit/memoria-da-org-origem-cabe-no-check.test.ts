import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, win32 } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function separatorPosix(relativo: string): string {
  return relativo.replaceAll("\\", "/");
}


function valuesCheckInBaseline(): string[] {
  const sql = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
  const definitions = [
    ...sql.matchAll(
      /add\s+constraint\s+org_memory_entries_source_check\s+check\s*\(\s*source\s+in\s*\(([^)]*)\)\s*\)/gi,
    ),
  ];
  const last = definitions.at(-1);
  if (!last) {
    throw new Error(
      "não achei `add constraint org_memory_entries_source_check check (source in (...))` no " +
        "baseline.sql — se a forma mudou, ensine esta sonda; lista vazia aprovaria por vacuidade.",
    );
  }
  return [...last[1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
}

function filesOfCode(dir: string): string[] {
  const output: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) output.push(...filesOfCode(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) output.push(path);
  }
  return output;
}


function origensGravadas(): Array<{ arquivo: string; valor: string }> {
  const achados: Array<{ arquivo: string; valor: string }> = [];
  for (const root of ["lib", "app", "workers", "scripts"]) {
    for (const file of filesOfCode(join(ROOT, root))) {
      const source = readFileSync(file, "utf8");
      for (const m of source.matchAll(
        /\.from\(\s*["']org_memory_entries["']\s*\)\s*\.(?:insert|upsert)\(\s*\{([\s\S]*?)\}\s*\)/g,
      )) {
        for (const s of m[1]!.matchAll(/\bsource:\s*["']([^"']+)["']/g)) {
          achados.push({ arquivo: separatorPosix(file.slice(ROOT.length + 1)), valor: s[1]! });
        }
      }
    }
  }
  return achados;
}

describe("org_memory_entries.source — what the code writes fits in CHECK", () => {
  it("PLATFORM CONTROL: Path clipping is the same on Windows and Linux", () => {
    const rootWindows = "C:\\deskcomm";
    const pathWindows = win32.join(rootWindows, "lib", "mcp", "tools", "evolucao.ts");
    const pathLinux = join("/srv/deskcomm", "lib", "mcp", "tools", "evolucao.ts");

    expect(separatorPosix(pathWindows.slice(rootWindows.length + 1))).toBe(
      "lib/mcp/tools/evolucao.ts",
    );
    expect(separatorPosix(pathLinux.slice("/srv/deskcomm".length + 1))).toBe(
      "lib/mcp/tools/evolucao.ts",
    );

    expect(
      pathWindows.slice(rootWindows.length + 1),
      "controle negativo: se isto casasse, a normalização seria inútil e o defeito voltaria",
    ).not.toBe("lib/mcp/tools/evolucao.ts");
  });

  it("the MCP tool writes 'agent' and the baseline CHECK accepts", () => {
    const gravadas = origensGravadas();


    expect(gravadas).toEqual(
      expect.arrayContaining([
        { arquivo: "lib/mcp/tools/evolucao.ts", valor: "agent" },
        { arquivo: "lib/ai/apply-proposal.ts", valor: "flywheel" },
        { arquivo: "app/api/v1/ai/memory/entries/route.ts", valor: "manual" },
      ]),
    );

    const accepted = new Set(valuesCheckInBaseline());
    const refused = gravadas.filter((g) => !accepted.has(g.valor));
    expect(
      refused,
      "estes INSERTs falhariam com 23514 — amplie o CHECK com migration + apêndice do baseline",
    ).toEqual([]);
  });

  it("the screen type speaks the same vocabulary as CHECK", () => {
    const source = readFileSync(join(ROOT, "hooks", "ai", "useOrgMemory.ts"), "utf8");
    const decl = /type\s+OrigemDaMemoria\s*=([^;]*);/.exec(source);
    expect(decl, "não achei `type OrigemDaMemoria = ...;` em hooks/ai/useOrgMemory.ts").not.toBeNull();
    const doType = [...decl![1]!.matchAll(/["']([^"']+)["']/g)].map((m) => m[1]!).sort();
    expect(doType).toEqual(valuesCheckInBaseline());
  });
});
