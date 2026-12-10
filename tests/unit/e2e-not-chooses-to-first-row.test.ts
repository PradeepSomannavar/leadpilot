import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const DIR_AND_2_AND = path.join(ROOT, "tests/e2e");

const DEBT_FROZEN: ReadonlyArray<string> = [];

const ROOT_DO_TENANT = "organizations";


function tablesTenantAware(): Set<string> {
  const src = fs.readFileSync(path.join(ROOT, "lib/database.types.ts"), "utf8");
  const achadas = new Set<string>([ROOT_DO_TENANT]);


  for (const m of src.matchAll(/^ {6}(\w+): \{\n {8}Row: \{\n([\s\S]*?)\n {8}\}/gm)) {
    if (/^ {10}organization_id[?]?:/m.test(m[2]!)) achadas.add(m[1]!);
  }
  return achadas;
}

function filesOfAnd2And(): string[] {
  const output: string[] = [];
  const walk = (dir: string): void => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".ts")) output.push(p);
    }
  };
  walk(DIR_AND_2_AND);
  return output.sort();
}

const RE_CHAIN = /\.from\(\s*"([a-z_]+)"\s*\)([^;]*?);/g;
const RE_FILTER = /\.(eq|in|match|or|filter|neq|gt|gte|lt|lte|like|ilike|contains|is)\(/;

interface Find {
  arquivo: string;
  linha: number;
  tabela: string;
  acao: string;
}

function cadeiasWithoutWho(tenantAware: Set<string>): Find[] {
  const achados: Find[] = [];
  for (const file of filesOfAnd2And()) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(RE_CHAIN)) {
      const table = m[1]!;
      const body = m[2]!;
      if (!tenantAware.has(table)) continue;

      if (body.includes(".insert(") || body.includes(".upsert(")) continue;
      if (RE_FILTER.test(body)) continue;
      achados.push({
        arquivo: path.relative(ROOT, file),
        linha: src.slice(0, m.index).split("\n").length,
        acao: body.includes(".delete(")
          ? "DELETE"
          : body.includes(".update(")
            ? "UPDATE"
            : "SELECT",
        tabela: table,
      });
    }
  }
  return achados;
}

describe("the e2e suite does not choose 'the first'", () => {
  it("the INSTRUMENT sees: `organizations` is tenant-aware and `ai_models` is not", () => {


    const t = tablesTenantAware();
    expect(t.size, "nenhuma tabela tenant-aware encontrada: o parser quebrou").toBeGreaterThan(30);
    expect(t.has("organizations")).toBe(true);
    expect(t.has("ai_agents")).toBe(true);
    expect(t.has("contacts")).toBe(true);
    expect(t.has("ai_models"), "catálogo global não pode entrar na régua").toBe(false);
  });

  it("the INSTRUMENT sees the chain: a spec without a filter would be accused", () => {


    const falseValue = `
      const a = await svc.from("organizations").select("id").limit(1).single();
      const b = await svc.from("ai_agents").select("id, name");
      const c = await svc.from("contacts").select("id").eq("organization_id", org);
      const d = await svc.from("contacts").insert({ organization_id: org });
    `;
    const tenant = tablesTenantAware();
    const pegos: string[] = [];
    for (const m of falseValue.matchAll(RE_CHAIN)) {
      const [table, body] = [m[1]!, m[2]!];
      if (!tenant.has(table)) continue;
      if (body.includes(".insert(") || body.includes(".upsert(")) continue;
      if (RE_FILTER.test(body)) continue;
      pegos.push(table);
    }
    expect(pegos).toEqual(["organizations", "ai_agents"]);
  });

  it("no e2e chain touches tenant-aware table without saying WHO", () => {
    const achados = cadeiasWithoutWho(tablesTenantAware());
    const vivos = achados.filter((a) => !DEBT_FROZEN.includes(`${a.arquivo}:${a.tabela}`));
    const report = vivos.map((a) => `  ${a.acao} ${a.arquivo}:${a.linha} → ${a.tabela}`).join("\n");
    expect(
      vivos,
      "cadeia que resolve alvo tenant-aware sem filtro. `.limit(1).single()` NÃO falha " +
        "com duas linhas (medido: PostgREST v14.10 devolve error:null e a primeira) — " +
        "então o efeito é ler ou APAGAR a linha de outra organização em silêncio.\n" +
        report,
    ).toHaveLength(0);
  });

  it("the frozen debt only shrinks", () => {


    expect(DEBT_FROZEN.length).toBeLessThanOrEqual(0);
  });
});
