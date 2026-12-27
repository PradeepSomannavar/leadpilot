/**
 * Um PostgREST de mentira, em memória, com o pedaço do query builder do
 * `@supabase/supabase-js` que o OAuth por contato usa — para os testes de …
 */
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Filter = (l: Row) => boolean;

export interface InMemoryDatabase {
  tabelas: Record<string, Row[]>;
  cliente: unknown;
}

const EMBEDS: Record<string, { tabela: string; chave: string }> = {
  contacts: { tabela: "contacts", chave: "contact_id" },
  ai_agent_mcp_servers: { tabela: "ai_agent_mcp_servers", chave: "servidor_id" },
};

export function inMemoryDatabase(initial: Record<string, Row[]> = {}): InMemoryDatabase {
  const tables: Record<string, Row[]> = {};
  for (const [t, rows] of Object.entries(initial)) tables[t] = rows.map((l) => ({ ...l }));

  function from(table: string) {
    tables[table] ??= [];
    const filters: Filter[] = [];
    let operation: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let columns = "*";
    let returnValue = false;
    let payload: Row | Row[] | null = null;
    let conflict: string[] = [];
    let limit: number | null = null;
    let count = false;

    function embed(l: Row): Row {
      const out = { ...l };
      for (const [name, e] of Object.entries(EMBEDS)) {
        if (columns.includes(`${name}(`)) {
          out[name] = (tables[e.tabela] ?? []).find((x) => x.id === l[e.chave]) ?? null;
        }
      }
      return out;
    }

    function execute(): { data: unknown; error: null; count?: number } {
      const rows = tables[table]!;
      const target = () => rows.filter((l) => filters.every((f) => f(l)));
      switch (operation) {
        case "select": {
          let r = target().map(embed);
          if (limit !== null) r = r.slice(0, limit);
          return { data: r, error: null };
        }
        case "insert": {
          const newValues = (Array.isArray(payload) ? payload : [payload!]).map((p) => ({
            id: randomUUID(),
            created_at: new Date().toISOString(),
            ...p,
          }));
          rows.push(...newValues);
          return { data: returnValue ? newValues : null, error: null };
        }
        case "upsert": {
          const p = payload as Row;
          const existing = rows.find((l) => conflict.every((c) => l[c] === p[c]));
          if (existing) Object.assign(existing, p);
          else rows.push({ id: randomUUID(), ...p });
          return { data: null, error: null };
        }
        case "update": {
          const r = target();
          for (const l of r) Object.assign(l, payload);
          return { data: returnValue ? r.map(embed) : null, error: null };
        }
        case "delete": {
          const r = target();
          tables[table] = rows.filter((l) => !r.includes(l));
          return { data: returnValue ? r : null, error: null, ...(count ? { count: r.length } : {}) };
        }
      }
    }

    const b: Record<string, unknown> = {
      select(c = "*", _o?: unknown) {
        if (operation === "select") columns = c;
        else {
          returnValue = true;
          columns = c;
        }
        return b;
      },
      insert(p: Row | Row[]) {
        operation = "insert";
        payload = p;
        return b;
      },
      update(p: Row) {
        operation = "update";
        payload = p;
        return b;
      },
      upsert(p: Row, o?: { onConflict?: string }) {
        operation = "upsert";
        payload = p;
        conflict = (o?.onConflict ?? "id").split(",");
        return b;
      },
      delete(o?: { count?: string }) {
        operation = "delete";
        count = Boolean(o?.count);
        return b;
      },
      eq(c: string, v: unknown) {
        filters.push((l) => l[c] === v);
        return b;
      },
      in(c: string, v: readonly unknown[]) {
        filters.push((l) => v.includes(l[c]));
        return b;
      },
      is(c: string, v: unknown) {
        filters.push((l) => (l[c] ?? null) === v);
        return b;
      },
      gt(c: string, v: string) {
        filters.push((l) => typeof l[c] === "string" && (l[c] as string) > v);
        return b;
      },
      lt(c: string, v: string) {
        filters.push((l) => typeof l[c] === "string" && (l[c] as string) < v);
        return b;
      },
      lte(c: string, v: string) {
        filters.push((l) => typeof l[c] === "string" && (l[c] as string) <= v);
        return b;
      },
      order() {
        return b;
      },
      limit(n: number) {
        limit = n;
        return b;
      },
      async maybeSingle() {
        const r = execute();
        const d = r.data as Row[] | null;
        return { data: Array.isArray(d) ? (d[0] ?? null) : d, error: null };
      },
      then(ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) {
        return Promise.resolve(execute()).then(ok, error);
      },
    };
    return b;
  }

  return { tabelas: tables, cliente: { from } };
}
