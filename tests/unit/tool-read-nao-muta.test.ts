import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";

const ROOT = process.cwd();
const DIR = path.join(ROOT, "lib/mcp/tools");


const NOT_ARE_DOMINIO = new Set([
  "index.ts", "catalog.ts", "catalog-servido.ts", "packages.ts",
  "selection-by-package.ts", "types.ts", "audit.ts", "recusa-para-o-modelo.ts", "tipos.ts",
]);

const MUTATES = /\.(insert|update|delete|upsert)\s*\(/;

interface Definition {
  name: string;
  category: string;
  corpo: string;
  arquivo: string;
}

function definitionsOfTool(): Definition[] {
  const achadas: Definition[] = [];
  for (const file of readdirSync(DIR)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    if (NOT_ARE_DOMINIO.has(file)) continue;
    const txt = readFileSync(path.join(DIR, file), "utf8");

    for (const block of txt.split(/(?=export const \w+: McpToolDefinition)/)) {
      const name = /name:\s*"([^"]+)"/.exec(block);
      const cat = /category:\s*"(\w+)"/.exec(block);
      if (!name || !cat) continue;
      achadas.push({ name: name[1]!, category: cat[1]!, corpo: block, arquivo: file });
    }
  }
  return achadas;
}

describe("tool declared read does not write to the database", () => {
  const definitions = definitionsOfTool();

  it("CONTROL: the scan sees all tools in the catalog", () => {
    expect(definitions.length).toBe(TOOL_CATALOG.length);
  });

  it("CONTROL: the detector recognizes mutation when it exists", () => {


    expect(MUTATES.test('await ctx.supabase.from("x").insert({ a: 1 })')).toBe(true);
    expect(MUTATES.test('await ctx.supabase.from("x").update({ a: 1 })')).toBe(true);
    expect(MUTATES.test('await ctx.supabase.from("x").delete()')).toBe(true);
    expect(MUTATES.test('await ctx.supabase.from("x").select("a")')).toBe(false);
  });

  it("no `read` tool has insert/update/delete in the handler body", () => {
    const suspeitas = definitions
      .filter((d) => d.category === "read" && MUTATES.test(d.corpo))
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
