import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";

const RAIZ = process.cwd();
const DIR = path.join(RAIZ, "lib/mcp/tools");

/** Infra do catálogo — não declaram tools. */
const NAO_SAO_DOMINIO = new Set([
  "index.ts", "catalog.ts", "catalogo-servido.ts", "pacotes.ts",
  "selecao-por-pacote.ts", "types.ts", "audit.ts", "recusa-para-o-modelo.ts", "tipos.ts",
]);

const MUTA = /\.(insert|update|delete|upsert)\s*\(/;

interface Definicao {
  name: string;
  category: string;
  corpo: string;
  arquivo: string;
}

function definicoesDeTool(): Definicao[] {
  const achadas: Definicao[] = [];
  for (const arquivo of readdirSync(DIR)) {
    if (!arquivo.endsWith(".ts") || arquivo.endsWith(".test.ts")) continue;
    if (NAO_SAO_DOMINIO.has(arquivo)) continue;
    const txt = readFileSync(path.join(DIR, arquivo), "utf8");
    // Cada `export const x: McpToolDefinition` abre um bloco que vai até o próximo.
    for (const bloco of txt.split(/(?=export const \w+: McpToolDefinition)/)) {
      const nome = /name:\s*"([^"]+)"/.exec(bloco);
      const cat = /category:\s*"(\w+)"/.exec(bloco);
      if (!nome || !cat) continue;
      achadas.push({ name: nome[1]!, category: cat[1]!, corpo: bloco, arquivo });
    }
  }
  return achadas;
}

describe("tool declarada read não grava no banco", () => {
  const definicoes = definicoesDeTool();

  it("CONTROLE: a varredura vê todas as tools do catálogo", () => {
    expect(definicoes.length).toBe(TOOL_CATALOG.length);
  });

  it("CONTROLE: o detector reconhece mutação quando ela existe", () => {
    // Exercita o predicado, não só a varredura — os dois instrumentos deste arquivo
    // precisam de controle próprio, senão um deles pode morrer sozinho.
    expect(MUTA.test('await ctx.supabase.from("x").insert({ a: 1 })')).toBe(true);
    expect(MUTA.test('await ctx.supabase.from("x").update({ a: 1 })')).toBe(true);
    expect(MUTA.test('await ctx.supabase.from("x").delete()')).toBe(true);
    expect(MUTA.test('await ctx.supabase.from("x").select("a")')).toBe(false);
  });

  it("nenhuma tool `read` tem insert/update/delete no corpo do handler", () => {
    const suspeitas = definicoes
      .filter((d) => d.category === "read" && MUTA.test(d.corpo))
      .map((d) => `${d.arquivo} → ${d.name}`);

    expect(
      suspeitas,
      "Tool declarada `read` grava no banco. `category` alimenta o MESMO predicado no " +
        "runtime (ehEscrita) e no gate de vacuidade do escopo de funil — uma escrita " +
        "declarada read é invisível para os dois ao mesmo tempo, e o sintoma é o dono " +
        "ligar a capacidade, o modelo gastar a chamada e nada acontecer. Corrija a " +
        "`category` para `write` e classifique em ALVO_DE_FUNIL.",
    ).toEqual([]);
  });
});
