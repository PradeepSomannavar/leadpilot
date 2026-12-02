import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { insertInboxItem } from "@/lib/agent-engine/db/repository";
import { avisarEventoMorto } from "@/lib/event-log/drain";
import { logger } from "@/lib/logger";

const ORG = "ed000000-0000-4000-8000-000000000880";
const OTHER_ORG = "ed000000-0000-4000-8000-000000000881";
const EVENT = {
  id: "ev-880",
  organization_id: ORG,
  event_type: "media.derive_requested",
  attempts: 4,
};

interface IndexUnique {
  nome: string;
  colunas: string[];

  condicoes: [string, string][];
}

interface Row {
  organization_id: string | null;
  kind: string;
  title: string;
  status: string;
  severity?: string;
  body?: string | null;
  ref_kind?: string | null;
  ref_id?: string | null;
  [key: string]: unknown;
}

interface RowSent {
  organization_id: string | null;
  kind: string;
  severity?: string;
  title: string;
  body?: string | null;
  ref_kind?: string | null;
  ref_id?: string | null;
  status?: string;
}



let CACHED_SQL: string | null = null;

function sqlOfDatabase(): string {
  if (CACHED_SQL !== null) return CACHED_SQL;
  const supabase = join(process.cwd(), "supabase");
  const chain = readdirSync(join(supabase, "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(join(supabase, "migrations", f), "utf8"))
    .join("\n");
  const baseline = readFileSync(join(supabase, "baseline.sql"), "utf8");
  CACHED_SQL = `${chain}\n${baseline}`;
  return CACHED_SQL;
}

let CACHED_INDEXES: IndexUnique[] | null = null;

function readConditions(text: string | undefined): [string, string][] | null {
  if (text === undefined) return [];
  const parts = text.split(/\s+and\s+/i);
  const pairs: [string, string][] = [];
  for (const part of parts) {
    const m = /^\s*([a-z_]+)\s*=\s*'([^']*)'\s*$/i.exec(part);
    if (!m || m[1] === undefined || m[2] === undefined) return null;
    pairs.push([m[1], m[2]]);
  }
  return pairs;
}

function indexesUniqueOfNotice(): IndexUnique[] {
  if (CACHED_INDEXES !== null) return CACHED_INDEXES;
  const re =
    /create\s+unique\s+index\s+(?:if\s+not\s+exists\s+)?([a-z0-9_]+)\s+on\s+(?:public\.)?agent_inbox_items\s*\(([^)]*)\)\s*(?:where\s+([^;]+))?/gi;
  const byName = new Map<string, IndexUnique>();
  for (const m of sqlOfDatabase().matchAll(re)) {
    const name = m[1];
    const columns = (m[2] ?? "")
      .split(",")
      .map((c) => c.trim().replace(/^public\./, ""))
      .filter((c) => c.length > 0);
    const conditions = readConditions(m[3]);
    if (name === undefined || columns.length === 0 || conditions === null) continue;
    byName.set(name, { nome: name, colunas: columns, condicoes: conditions });
  }
  CACHED_INDEXES = [...byName.values()];
  return CACHED_INDEXES;
}


function indexThatBar(indexes: IndexUnique[], rows: Row[], newValue: Row): string | null {
  for (const index of indexes) {
    if (!index.condicoes.every(([c, v]) => newValue[c] === v)) continue;
    const key = index.colunas.map((c) => newValue[c] ?? null);
    if (key.some((k) => k === null)) continue;
    const igual = rows.find(
      (l) =>
        index.condicoes.every(([c, v]) => l[c] === v) &&
        index.colunas.every((c, i) => (l[c] ?? null) === key[i]),
    );
    if (igual !== undefined) return index.nome;
  }
  return null;
}

function colisao(name: string): Error {
  return Object.assign(
    new Error(`duplicate key value violates unique constraint "${name}"`),
    { code: "23505" },
  );
}



interface ChainOfReading {
  eq(column: string, value: unknown): ChainOfReading;
  neq(column: string, value: unknown): ChainOfReading;
  limit(n: number): ChainOfReading;
  maybeSingle(): Promise<{ data: Row | null; error: null }>;
}

function chain(rows: Row[]): ChainOfReading {
  const filters: [string, unknown, boolean][] = [];
  const q: ChainOfReading = {
    eq: (column, value) => {
      filters.push([column, value, false]);
      return q;
    },
    neq: (column, value) => {
      filters.push([column, value, true]);
      return q;
    },
    limit: () => q,
    maybeSingle: () =>
      Promise.resolve({
        data:
          rows.find((l) =>
            filters.every(([c, v, denied]) => (denied ? l[c] !== v : l[c] === v)),
          ) ?? null,
        error: null,
      }),
  };
  return q;
}

function adminWithIndexesOfRepository(rows: Row[] = []) {
  const indexes = indexesUniqueOfNotice();
  const admin = {
    from(table: string) {
      if (table !== "agent_inbox_items") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: () => chain(rows),

        insert: async (received: RowSent) => {
          const newValue: Row = {
            organization_id: received.organization_id,
            kind: received.kind,
            severity: received.severity ?? "warn",
            title: received.title,
            body: received.body ?? null,
            ref_kind: received.ref_kind ?? null,
            ref_id: received.ref_id ?? null,
            status: received.status ?? "open",
          };
          const conflitante = indexThatBar(indexes, rows, newValue);
          if (conflitante !== null) return { error: { code: "23505", message: `duplicate key value violates unique constraint "${conflitante}"` }, data: null };
          rows.push(newValue);
          return { error: null, data: [newValue] };
        },
      };
    },
  };
  return { admin: admin as unknown as SupabaseClient, linhas: rows, indices: indexes };
}

function poolWithIndexesOfRepository(rows: Row[] = []) {
  const indexes = indexesUniqueOfNotice();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (!sql.includes("insert into agent_inbox_items")) return { rows: [] };
    const [org, kind, severity, title, body, refKind, refId, usesRef, usesTitulo] = params;
    const newValue: Row = {
      organization_id: (org as string | null) ?? null,
      kind: kind as string,
      severity: severity as string,
      title: title as string,
      body: (body as string | null) ?? null,
      ref_kind: (refKind as string | null) ?? null,
      ref_id: (refId as string | null) ?? null,
      status: "open",
    };
    const sameValue = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
    const alreadyThere = rows.some(
      (l) =>
        sameValue(l.organization_id, newValue.organization_id) &&
        l.kind === newValue.kind &&
        l.status === "open" &&
        (usesRef !== true || (sameValue(l.ref_kind, newValue.ref_kind) && sameValue(l.ref_id, newValue.ref_id))) &&
        (usesTitulo !== true || l.title === newValue.title),
    );
    if (alreadyThere) return { rows: [] };

    await Promise.resolve();
    const conflitante = indexThatBar(indexes, rows, newValue);
    if (conflitante !== null) throw colisao(conflitante);
    rows.push(newValue);
    return { rows: [newValue] };
  });
  return { pool: { query } as unknown as pg.Pool, linhas: rows, indices: indexes, query };
}

const SEMANTICO = "An automatic task stopped trying";

beforeEach(() => {
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});

describe("the guarantee of the dedupe of `event_dead` lives in the bank", () => {
  it("the doctrine triple is in the tree: migration, baseline appendix and line in MANIFEST", () => {
    const indexes = indexesUniqueOfNotice();
    expect(
      indexes.find((i) => i.nome === "agent_inbox_event_dead_aberto_unico"),
      "índice único parcial ausente das migrations/baseline — sem ele a corrida continua aberta (issue #880)",
    ).toEqual({
      nome: "agent_inbox_event_dead_aberto_unico",
      colunas: ["organization_id", "kind", "title"],
      condicoes: [
        ["status", "open"],
        ["kind", "event_dead"],
      ],
    });

    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    expect(baseline, "o apêndice do baseline não carrega o índice — self-host não o teria").toContain(
      "agent_inbox_event_dead_aberto_unico",
    );

    const manifest = readFileSync(
      join(process.cwd(), "supabase", "migrations", "MANIFEST.md"),
      "utf8",
    );
    expect(manifest).toContain("0491_dedupe_de_event_dead_atomico");
  });

  it("the case that holds: two drains together open ONE warning, and no one logs an error", async () => {
    const { admin, linhas: rows } = adminWithIndexesOfRepository();

    await Promise.all([
      avisarEventoMorto(admin, EVENT, "derivação não voltou em 10 min"),
      avisarEventoMorto(admin, EVENT, "derivação não voltou em 10 min"),
    ]);

    expect(rows, "dois drenos leram 'não existe' juntos e os dois inseriram").toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organization_id: ORG,
      kind: "event_dead",
      severity: "critical",
      title: SEMANTICO,
      status: "open",
    });


    expect(logger.error).not.toHaveBeenCalled();
  });

  it("23505 is a normal outcome in `insertInboxItem`: returns `null`, does not launch", async () => {
    const { pool, linhas: rows } = poolWithIndexesOfRepository();

    const [a, b] = await Promise.all([
      insertInboxItem(pool, ORG, { kind: "event_dead", title: SEMANTICO, severity: "critical" }, "kind_e_titulo"),
      insertInboxItem(pool, ORG, { kind: "event_dead", title: SEMANTICO, severity: "critical" }, "kind_e_titulo"),
    ]);

    expect(rows, "os dois passaram pelo `where not exists` e o índice não barrou").toHaveLength(1);
    expect([a, b].filter((r) => r !== null), "quem perdeu a corrida devolve a linha de novo").toHaveLength(1);
    expect([a, b].filter((r) => r === null), "quem perdeu devolve `null`, como o contrato manda").toHaveLength(1);
  });
});

describe("what the new index CANNOT take with it", () => {
  it("Different types continue recording in parallel, each in their own place", async () => {
    const { pool, linhas: rows } = poolWithIndexesOfRepository();

    await Promise.all([
      insertInboxItem(pool, ORG, { kind: "event_dead", title: SEMANTICO, severity: "critical" }, "kind_e_titulo"),
      insertInboxItem(pool, ORG, { kind: "budget_exceeded", title: "Teto de orçamento estourado" }, "kind"),
      insertInboxItem(pool, OTHER_ORG, { kind: "event_dead", title: SEMANTICO, severity: "critical" }, "kind_e_titulo"),
    ]);

    expect(rows.map((l) => `${l.organization_id}/${l.kind}`).sort()).toEqual([
      `${ORG}/budget_exceeded`,
      `${ORG}/event_dead`,
      `${OTHER_ORG}/event_dead`,
    ]);
  });

  it("the two `event_dead` families remain open together in the same organization", async () => {
    const { admin, linhas: rows } = adminWithIndexesOfRepository();

    rows.push({
      organization_id: ORG,
      kind: "event_dead",
      title: "The AI stopped replying to a customer message",
      status: "open",
    });

    await avisarEventoMorto(admin, EVENT, "derivação não voltou em 10 min");

    expect(rows).toHaveLength(2);
    expect(rows.filter((l) => l.status === "open")).toHaveLength(2);
  });

  it("reopen a resolved warning keeps passing — predicate is partial", async () => {
    const { pool, linhas: rows } = poolWithIndexesOfRepository([
      {
        organization_id: ORG,
        kind: "event_dead",
        title: SEMANTICO,
        status: "resolved",
      },
    ]);

    const reopened = await insertInboxItem(
      pool,
      ORG,
      { kind: "event_dead", title: SEMANTICO, severity: "critical" },
      "kind_e_titulo",
    );

    expect(reopened, "a linha resolvida segurou a nova abertura — reabertura quebrada").not.toBeNull();
    expect(rows.map((l) => l.status).sort()).toEqual(["open", "resolved"]);
  });

  it("the stuntman sees the truth indices (instrument control)", () => {
    const { indices: indexes } = adminWithIndexesOfRepository();
    expect(indexes.length, "nenhum índice único de `agent_inbox_items` no SQL — regex quebrada?").toBeGreaterThan(
      0,
    );
    expect(indexes.map((i) => i.nome)).toContain("agent_inbox_routing_unique");
  });
});
