import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { CONVERSATION_QUEUE_STATUSES } from "@/lib/schemas";

const ROOT = join(__dirname, "..", "..");

function source(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}


const SITIOS_OF_QUEUE = [
  "lib/routing/queue.ts",
  "app/api/v1/conversations/counts/route.ts",
  "components/inbox/InboxLayout.tsx",
  "lib/mcp/tools/conversations.ts",
] as const;

describe("the queue has only one definition", () => {
  it("the constant is the waiting vocabulary — neither terminal nor owner", () => {
    expect([...CONVERSATION_QUEUE_STATUSES]).toEqual(["open", "pending"]);


    for (const outLocal of ["claimed", "ai_handling", "closed", "archived", "resolved"]) {
      expect(CONVERSATION_QUEUE_STATUSES as readonly string[]).not.toContain(outLocal);
    }
  });

  it.each(SITIOS_OF_QUEUE)("%s consumes commandsFromFila", (path) => {
      expect(source(path)).toContain("queueControls");
  });

  it.each(SITIOS_OF_QUEUE)("%s does not decide the queue by loose literal", (path) => {
    const src = source(path);
    const withoutComments = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    const suspeitos = [
      /\.eq\(\s*["']status["']\s*,\s*["']open["']\s*\)/,
      /status\s*===\s*["']open["']/,
      /\.in\(\s*["']status["']\s*,\s*\[\s*["']open["']\s*,\s*["']pending["']\s*\]/,
    ];
    for (const re of suspeitos) {
      expect(withoutComments, `${path}: predicado de fila fora da constante`).not.toMatch(re);
    }
  });

  it("the ROTATION trigger agrees with the constant — another question, stated", () => {
    const baseline = source("supabase/baseline.sql");
    const ancora = baseline.lastIndexOf("create trigger trg_conversation_routing_requested");
    expect(ancora, "trg_conversation_routing_requested não tem `create trigger` no baseline").toBeGreaterThan(-1);
    const trigger = baseline.slice(ancora);
    const when = trigger.slice(0, trigger.indexOf("execute function"));

    const doTrigger = [...when.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(doTrigger).toEqual([...CONVERSATION_QUEUE_STATUSES].sort());
  });
});

describe("whoever is in charge does not decide for `ai_handling`", () => {
  const ALLOWLIST: readonly string[] = [];

  const PATTERNS: Array<[nome: string, re: RegExp]> = [
    ["comparação direta", /status\s*===\s*["']ai_handling["']/],
    ["filtro no banco", /\.eq\(\s*["']status["']\s*,\s*["']ai_handling["']/],
    ["filtro em objeto", /status:\s*["']ai_handling["']/],
  ];

  function filesOfProduction(): string[] {
    const out: string[] = [];
    const runs = (dir: string) => {
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== "node_modules") runs(rel);
        } else if (/\.tsx?$/.test(e.name) && !e.name.includes(".test.")) {
          out.push(rel);
        }
      }
    };
    for (const root of ["app", "components", "lib", "hooks", "workers"]) runs(root);
    return out;
  }

  it("no production file decides command by `ai_handling`", () => {
    const culpados: string[] = [];
    for (const path of filesOfProduction()) {
      if (ALLOWLIST.includes(path)) continue;


      const src = source(path)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      for (const [name, re] of PATTERNS) {
        if (re.test(src)) culpados.push(`${path} (${name})`);
      }
    }
    expect(culpados, "quem manda voltou a ser decidido por status").toEqual([]);
  });

  it("control: the fence SEES the pattern it prohibits", () => {


    const falseValue = `const x = { status: "ai_handling" };`;
    expect(PATTERNS.some(([, re]) => re.test(falseValue))).toBe(true);
    expect(PATTERNS.some(([, re]) => re.test(`if (c.status === "ai_handling") {}`))).toBe(true);
    expect(filesOfProduction().length).toBeGreaterThan(200);
  });
});
