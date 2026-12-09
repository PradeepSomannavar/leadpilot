import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

function answered(output: string): boolean {
  return output.includes("OK") || output.includes("ERRO:");
}

const MODULES_PURE = [
  "@/lib/leads/timeline-query",
  "@/lib/escalation/texto-do-aviso",
] as const;


function mattersWithEnvironmentLimpo(module: string): { ok: boolean; respondeu: boolean; erro: string } {
  const script = `import(${JSON.stringify(module)}).then(()=>{console.log("OK")},(e)=>{console.log("ERRO:"+String(e && e.message).split("\\n")[0]);});`;
  const limpo = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
  } as unknown as NodeJS.ProcessEnv;
  try {
    const output = execFileSync(process.execPath, [TSX_CLI, "--eval", script], {
      cwd: ROOT,
      env: limpo,
      encoding: "utf8",
      timeout: 120_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: output.includes("OK"), respondeu: answered(output), erro: output.trim() };
  } catch (e) {
    const bruto = typeof e === "object" && e !== null && "stdout" in e ? String((e as { stdout?: unknown }).stdout ?? "") : "";
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, respondeu: answered(bruto), erro: `${bruto} ${msg}`.trim().slice(0, 400) };
  }
}

describe("pure function module matters without environment", () => {
  it("the device can detect the defect (positive control)", { timeout: 60_000 }, () => {
    const control = mattersWithEnvironmentLimpo("@/lib/env");
    expect(
      control.respondeu,
      `o processo filho não chegou a responder — o aparato não rodou, então ` +
        `nada foi medido. Saída: ${control.erro}`,
    ).toBe(true);
    expect(control.ok, `esperava @/lib/env FALHAR sem env, veio: ${control.erro}`).toBe(false);
  });

  it.each(MODULES_PURE)("%s matters with empty environment", { timeout: 60_000 }, (module) => {
    const r = mattersWithEnvironmentLimpo(module);
    expect(
      r.ok,
      `${module} não pôde ser importado sem variáveis de ambiente — ` +
        `algum import do TOPO puxa @/lib/env. Mova-o para dentro da função que o usa ` +
        `(import tardio). Saída: ${r.erro}`,
    ).toBe(true);
  });
});

describe("the monitored person does not regress along the static path", () => {
  it("timeline-query does not have top import that validates env", () => {
    const src = readFileSync(join(ROOT, "lib/leads/timeline-query.ts"), "utf8");
    const top = src.slice(0, src.indexOf("\nexport "));
    const proibidos = ["@/lib/supabase/admin", "@/lib/audit", "@/lib/env"];
    const achados = proibidos.filter((m) =>
      new RegExp(`^import\\s+(?!type\\b)[^;]*from\\s+["']${m}["']`, "m").test(top),
    );
    expect(
      achados,
      `import de VALOR no topo de timeline-query.ts: ${achados.join(", ")}. ` +
        `Esses módulos validam env ao carregar e quebram quem importa só a função pura.`,
    ).toEqual([]);
  });
});

describe("the watchlist doesn't lie", () => {
  it("every watched module exists on disk", () => {


    const missing = MODULES_PURE.filter((m) => {
      const rel = m.replace("@/", "") + ".ts";
      const dir = join(ROOT, rel.slice(0, rel.lastIndexOf("/")));
      const file = rel.slice(rel.lastIndexOf("/") + 1);
      try {
        return !readdirSync(dir).includes(file);
      } catch {
        return true;
      }
    });
    expect(missing, `módulo vigiado não existe: ${missing.join(", ")}`).toEqual([]);
    expect(MODULES_PURE.length).toBeGreaterThan(0);
  });
});
