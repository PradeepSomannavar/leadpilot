import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const PASTAS = ["app", "lib", "components", "hooks", "workers"];

function arquivos(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : arquivos(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("embed entre crm_leads e crm_stages nomeia a FK", () => {
  it("nenhum arquivo embute a outra tabela sem a dica da FK", () => {
    const culpados: string[] = [];
    for (const f of PASTAS.flatMap((d) => arquivos(path.join(RAIZ, d)))) {
      const src = fs.readFileSync(f, "utf8");
      const rel = path.relative(RAIZ, f);
      if (/from\(\s*["']crm_leads["']\s*\)/.test(src) && /(?<!references )\bcrm_stages\s*\(/.test(src)) {
        culpados.push(`${rel}: crm_stages( sem !crm_leads_stage_id_fkey`);
      }
      if (/from\(\s*["']crm_stages["']\s*\)/.test(src) && /(?<!references )\bcrm_leads\s*\(/.test(src)) {
        culpados.push(`${rel}: crm_leads( sem !crm_leads_stage_id_fkey`);
      }
    }
    expect(culpados).toEqual([]);
  });
});
