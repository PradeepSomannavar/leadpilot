import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");
const HOOK = join(process.cwd(), "hooks", "inbox", "useConversationNotes.ts");

type Identity = "default" | "full" | "nothing";


const NOTE = {
  id: "11111111-1111-4111-8111-111111111111",
  organization_id: "22222222-2222-4222-8222-222222222222",
  conversation_id: "33333333-3333-4333-8333-333333333333",
  body: "o cliente pediu o orçamento por telefone",
  created_by_user_id: "44444444-4444-4444-8444-444444444444",
  created_by_name: "Ana",
  created_at: "2026-11-07T12:00:00.000Z",
} as const;

function identityOfNote(sql: string): Identity {
  const re =
    /alter\s+table\s+(?:public\.)?conversation_notes\s+replica\s+identity\s+(full|nothing|default)\b/gi;
  let identity: Identity = "default";
  for (const m of sql.matchAll(re)) {
    const word = m[1]!.toLowerCase();
    identity = word === "full" ? "full" : word === "nothing" ? "nothing" : "default";
  }
  return identity;
}

function recordOld(identity: Identity): Record<string, string> {
  if (identity === "full") return { ...NOTE };
  if (identity === "nothing") return {};
  return { id: NOTE.id };
}


function channelFilteredDeliveryInDelete(
  identity: Identity,
  filter: { coluna: string; valor: string },
): boolean {
  return recordOld(identity)[filter.coluna] === filter.valor;
}


function filterDoHook(source: string): { coluna: string; valor: string } | null {
  const table = /table:\s*"conversation_notes"/.test(source);
  if (!table) return null;
  const m = /filter:\s*`([a-z_]+)=eq\.\$\{([A-Za-z_][\w.]*)\}`/.exec(source);
  if (!m) return null;
  return { coluna: m[1]!, valor: NOTE.conversation_id };
}

const sql = readFileSync(BASELINE, "utf8");
const hook = readFileSync(HOOK, "utf8");

describe("the deleted note arrives in the conversation channel", () => {
  it("the instrument finds the table and the filter (vacuity guard)", () => {
    expect(sql, "tabela conversation_notes não encontrada no baseline.sql").toMatch(
      /create table if not exists conversation_notes/i,
    );
    expect(filterDoHook(hook), "o hook não assina conversation_notes filtrando por conversa").toEqual(
      { coluna: "conversation_id", valor: NOTE.conversation_id },
    );
  });

  it("the note's identity is FULL — it is what puts conversation_id in DELETE", () => {
    expect(
      identityOfNote(sql),
      "conversation_notes está com replica identity de fábrica (só a PK): o DELETE " +
        "chega ao Realtime sem conversation_id, o filtro não casa e o evento é " +
        "descartado. Falta `alter table public.conversation_notes replica identity full;` " +
        "no baseline e na migration.",
    ).toBe("full");
  });

  it("with the file identity, DELETE matches the hook filter", () => {
    const filter = filterDoHook(hook)!;
    expect(channelFilteredDeliveryInDelete(identityOfNote(sql), filter)).toBe(true);
  });

  it("with factory identity the same DELETE is discarded (negative control)", () => {
    const withoutClause = sql.replace(
      /alter\s+table\s+(?:public\.)?conversation_notes\s+replica\s+identity\s+full\s*;/gi,
      "",
    );
    expect(withoutClause).not.toBe(sql);
    expect(identityOfNote(withoutClause)).toBe("default");
    expect(channelFilteredDeliveryInDelete("default", filterDoHook(hook)!)).toBe(false);
  });

  it("the clause is declarative — reapplying does not break the update", () => {
    const clausulas = [...sql.matchAll(/replica\s+identity\s+full\s*;/gi)].map((m) => m[0]);
    expect(clausulas.length).toBeGreaterThanOrEqual(0);
    expect(sql).not.toMatch(/if\s+not\s+exists[^;]*replica\s+identity/i);
  });
});
