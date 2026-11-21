import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const TSX = "node_modules/tsx/dist/cli.mjs";

/** Os três que `carregarDeps()` importa, na ordem em que ela os pede. */
const MODULOS = [
  "@/lib/event-log/drain-loop",
  "@/lib/agent-engine/edge/crm/drain",
  "@/lib/event-log/register-handlers",
] as const;

const MODULO_TARDIO = "@/lib/lgpd/pdf-renderer";

function importaSobTsx(modulo: string): { ok: boolean; saida: string } {
  const script = `import(${JSON.stringify(modulo)}).then(()=>process.exit(0)).catch(e=>{console.error(String(e&&e.message||e));process.exit(1)})`;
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

describe("o laço rápido do event_log carrega as dependências sob tsx", () => {
  it("CONTROLE: o tsx está no disco — sem isto, os casos abaixo passariam por não medir nada", () => {
    expect(existsSync(TSX)).toBe(true);
  });

  for (const modulo of MODULOS) {
    it(`${modulo} resolve sob tsx`, () => {
      const r = importaSobTsx(modulo);
      expect(r.ok, `não resolveu sob tsx:\n${r.saida}`).toBe(true);
    });
  }

  it(`${MODULO_TARDIO} resolve sob tsx (o import tardio do worker de LGPD)`, () => {
    const r = importaSobTsx(MODULO_TARDIO);
    expect(r.ok, `não resolveu sob tsx:\n${r.saida}`).toBe(true);
  });
});
