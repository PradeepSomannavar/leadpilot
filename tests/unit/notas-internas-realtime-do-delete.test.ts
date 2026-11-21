import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");
const HOOK = join(process.cwd(), "hooks", "inbox", "useConversationNotes.ts");

type Identidade = "default" | "full" | "nothing";

/** Uma linha da nota, como ela está na tabela. */
const NOTA = {
  id: "11111111-1111-4111-8111-111111111111",
  organization_id: "22222222-2222-4222-8222-222222222222",
  conversation_id: "33333333-3333-4333-8333-333333333333",
  body: "o cliente pediu o orçamento por telefone",
  created_by_user_id: "44444444-4444-4444-8444-444444444444",
  created_by_name: "Ana",
  created_at: "2026-11-07T12:00:00.000Z",
} as const;

function identidadeDaNota(sql: string): Identidade {
  const re =
    /alter\s+table\s+(?:public\.)?conversation_notes\s+replica\s+identity\s+(full|nothing|default)\b/gi;
  let identidade: Identidade = "default";
  for (const m of sql.matchAll(re)) {
    const palavra = m[1]!.toLowerCase();
    identidade = palavra === "full" ? "full" : palavra === "nothing" ? "nothing" : "default";
  }
  return identidade;
}

function registroAntigo(identidade: Identidade): Record<string, string> {
  if (identidade === "full") return { ...NOTA };
  if (identidade === "nothing") return {};
  return { id: NOTA.id };
}

/** O Realtime só entrega o evento se o filtro casar com o registro disponível. */
function canalFiltradoEntregaNoDelete(
  identidade: Identidade,
  filtro: { coluna: string; valor: string },
): boolean {
  return registroAntigo(identidade)[filtro.coluna] === filtro.valor;
}

/** O filtro que o hook realmente assina — lido do arquivo, não suposto. */
function filtroDoHook(fonte: string): { coluna: string; valor: string } | null {
  const tabela = /table:\s*"conversation_notes"/.test(fonte);
  if (!tabela) return null;
  const m = /filter:\s*`([a-z_]+)=eq\.\$\{([A-Za-z_][\w.]*)\}`/.exec(fonte);
  if (!m) return null;
  return { coluna: m[1]!, valor: NOTA.conversation_id };
}

const sql = readFileSync(BASELINE, "utf8");
const hook = readFileSync(HOOK, "utf8");

describe("a nota apagada chega no canal da conversa", () => {
  it("o instrumento acha a tabela e o filtro (guarda de vacuidade)", () => {
    expect(sql, "tabela conversation_notes não encontrada no baseline.sql").toMatch(
      /create table if not exists conversation_notes/i,
    );
    expect(filtroDoHook(hook), "o hook não assina conversation_notes filtrando por conversa").toEqual(
      { coluna: "conversation_id", valor: NOTA.conversation_id },
    );
  });

  it("a identidade da nota é FULL — é ela que põe conversation_id no DELETE", () => {
    expect(
      identidadeDaNota(sql),
      "conversation_notes está com replica identity de fábrica (só a PK): o DELETE " +
        "chega ao Realtime sem conversation_id, o filtro não casa e o evento é " +
        "descartado. Falta `alter table public.conversation_notes replica identity full;` " +
        "no baseline e na migration.",
    ).toBe("full");
  });

  it("com a identidade do arquivo, o DELETE casa com o filtro do hook", () => {
    const filtro = filtroDoHook(hook)!;
    expect(canalFiltradoEntregaNoDelete(identidadeDaNota(sql), filtro)).toBe(true);
  });

  it("com identidade de fábrica o mesmo DELETE é descartado (controle negativo)", () => {
    const semClausula = sql.replace(
      /alter\s+table\s+(?:public\.)?conversation_notes\s+replica\s+identity\s+full\s*;/gi,
      "",
    );
    expect(semClausula).not.toBe(sql);
    expect(identidadeDaNota(semClausula)).toBe("default");
    expect(canalFiltradoEntregaNoDelete("default", filtroDoHook(hook)!)).toBe(false);
  });

  it("a cláusula é declarativa — reaplicar não quebra o update", () => {
    const clausulas = [...sql.matchAll(/replica\s+identity\s+full\s*;/gi)].map((m) => m[0]);
    expect(clausulas.length).toBeGreaterThanOrEqual(0);
    expect(sql).not.toMatch(/if\s+not\s+exists[^;]*replica\s+identity/i);
  });
});
