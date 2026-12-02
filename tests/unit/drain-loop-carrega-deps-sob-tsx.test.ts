import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const TSX = "node_modules/tsx/dist/cli.mjs";


const MODULES = [
  "@/lib/event-log/drain-loop",
  "@/lib/agent-engine/edge/crm/drain",
  "@/lib/event-log/register-handlers",
] as const;

const MODULE_TARDIO = "@/lib/lgpd/pdf-renderer";

function mattersUnderTsx(mod: string): { ok: boolean; saida: string } {
  const script = `import(${JSON.stringify(mod)}).then(()=>process.exit(0)).catch(e=>{console.error(String(e&&e.message||e));process.exit(1)})`;
  try {
    execFileSync("node", [TSX, "--eval", script], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60_000,
      env: { ...process.env, NODE_NO_WARNINGS: "1" },
    });
    return { ok: true, saida: "" };
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string };
    return { ok: false, saida: String(err.stderr ?? err.stdout ?? e) };
  }
}

describe("event_log fast loop loads dependencies under tsx", () => {
  it("CONTROL: tsx is on disk — without this, the cases below would not measure anything", () => {
    expect(existsSync(TSX)).toBe(true);
  });

  for (const mod of MODULES) {
    it(`${mod} resolves under tsx`, () => {
      const r = mattersUnderTsx(mod);
      expect(r.ok, `não resolveu sob tsx:\n${r.saida}`).toBe(true);
    });
  }

  it(`${MODULE_TARDIO} resolve sob tsx (o import tardio do worker de LGPD)`, () => {
    const r = mattersUnderTsx(MODULE_TARDIO);
    expect(r.ok, `não resolveu sob tsx:\n${r.saida}`).toBe(true);
  });
});
