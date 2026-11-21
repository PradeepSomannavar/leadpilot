import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = path.resolve(__dirname, "../..");
const DIR_E2E = path.join(RAIZ, "tests/e2e");

const DIVIDA_CONGELADA: ReadonlyArray<string> = [];

const RAIZ_DO_TENANT = "organizations";

/** Tabelas com `organization_id` — a fonte é o tipo gerado, não a memória. */
function tabelasTenantAware(): Set<string> {
  const src = fs.readFileSync(path.join(RAIZ, "lib/database.types.ts"), "utf8");
  const achadas = new Set<string>([RAIZ_DO_TENANT]);
  // `      <tabela>: {\n        Row: {\n ... }` — a indentação do arquivo gerado
  // é estável, e o `Row` é sempre o primeiro bloco da tabela.
  for (const m of src.matchAll(/^ {6}(\w+): \{\n {8}Row: \{\n([\s\S]*?)\n {8}\}/gm)) {
    if (/^ {10}organization_id[?]?:/m.test(m[2]!)) achadas.add(m[1]!);
  }
  return achadas;
}

function arquivosDeE2E(): string[] {
  const saida: string[] = [];
  const andar = (dir: string): void => {
    for (const nome of fs.readdirSync(dir)) {
      const p = path.join(dir, nome);
      if (fs.statSync(p).isDirectory()) andar(p);
      else if (p.endsWith(".ts")) saida.push(p);
    }
  };
  andar(DIR_E2E);
  return saida.sort();
}

const RE_CADEIA = /\.from\(\s*"([a-z_]+)"\s*\)([^;]*?);/g;
const RE_FILTRO = /\.(eq|in|match|or|filter|neq|gt|gte|lt|lte|like|ilike|contains|is)\(/;

interface Achado {
  arquivo: string;
  linha: number;
  tabela: string;
  acao: string;
}

function cadeiasSemQuem(tenantAware: Set<string>): Achado[] {
  const achados: Achado[] = [];
  for (const arquivo of arquivosDeE2E()) {
    const src = fs.readFileSync(arquivo, "utf8");
    for (const m of src.matchAll(RE_CADEIA)) {
      const tabela = m[1]!;
      const corpo = m[2]!;
      if (!tenantAware.has(tabela)) continue;
      // Insert/upsert declaram o dono no PRÓPRIO corpo — não há alvo a resolver.
      if (corpo.includes(".insert(") || corpo.includes(".upsert(")) continue;
      if (RE_FILTRO.test(corpo)) continue;
      achados.push({
        arquivo: path.relative(RAIZ, arquivo),
        linha: src.slice(0, m.index).split("\n").length,
        acao: corpo.includes(".delete(")
          ? "DELETE"
          : corpo.includes(".update(")
            ? "UPDATE"
            : "SELECT",
        tabela,
      });
    }
  }
  return achados;
}

describe("a suíte de e2e não escolhe 'a primeira'", () => {
  it("o INSTRUMENTO enxerga: `organizations` é tenant-aware e `ai_models` não é", () => {
    // Sem este controle, um regex que deixasse de casar devolveria conjunto
    // vazio — e conjunto vazio lê exatamente como "nenhuma tabela violou".
    const t = tabelasTenantAware();
    expect(t.size, "nenhuma tabela tenant-aware encontrada: o parser quebrou").toBeGreaterThan(30);
    expect(t.has("organizations")).toBe(true);
    expect(t.has("ai_agents")).toBe(true);
    expect(t.has("contacts")).toBe(true);
    expect(t.has("ai_models"), "catálogo global não pode entrar na régua").toBe(false);
  });

  it("o INSTRUMENTO enxerga a cadeia: uma spec sem filtro seria acusada", () => {
    // Controle positivo em memória, com a forma EXATA das duas instâncias reais
    // — a que usava `.limit(1).single()` e a que não usava recorte nenhum.
    const falsa = `
      const a = await svc.from("organizations").select("id").limit(1).single();
      const b = await svc.from("ai_agents").select("id, name");
      const c = await svc.from("contacts").select("id").eq("organization_id", org);
      const d = await svc.from("contacts").insert({ organization_id: org });
    `;
    const tenant = tabelasTenantAware();
    const pegos: string[] = [];
    for (const m of falsa.matchAll(RE_CADEIA)) {
      const [tabela, corpo] = [m[1]!, m[2]!];
      if (!tenant.has(tabela)) continue;
      if (corpo.includes(".insert(") || corpo.includes(".upsert(")) continue;
      if (RE_FILTRO.test(corpo)) continue;
      pegos.push(tabela);
    }
    expect(pegos).toEqual(["organizations", "ai_agents"]);
  });

  it("nenhuma cadeia de e2e toca tabela tenant-aware sem dizer QUEM", () => {
    const achados = cadeiasSemQuem(tabelasTenantAware());
    const vivos = achados.filter((a) => !DIVIDA_CONGELADA.includes(`${a.arquivo}:${a.tabela}`));
    const relato = vivos.map((a) => `  ${a.acao} ${a.arquivo}:${a.linha} → ${a.tabela}`).join("\n");
    expect(
      vivos,
      "cadeia que resolve alvo tenant-aware sem filtro. `.limit(1).single()` NÃO falha " +
        "com duas linhas (medido: PostgREST v14.10 devolve error:null e a primeira) — " +
        "então o efeito é ler ou APAGAR a linha de outra organização em silêncio.\n" +
        relato,
    ).toHaveLength(0);
  });

  it("a dívida congelada só encolhe", () => {
    // Sem este caso, a saída fácil de um vermelho é acrescentar uma linha na
    // allowlist — que é exatamente como uma classe fechada volta a abrir.
    expect(DIVIDA_CONGELADA.length).toBeLessThanOrEqual(0);
  });
});
