import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    idioma: "pt-BR",
  })),
}));

import { createClient } from "@/lib/supabase/server";
import {
  ORG_ID,
  PIPE,
  etapa,
  funilRow,
  makeDb,
  negocio,
  type DbOpts,
} from "@/tests/helpers/stages-db-double";

const DEALS = 100;
const TASKS_PER_DEAL = 12; // 1,200 rows — above PostgREST's 1,000

/** The pipeline with empty `settings`: no `file` field, no slice turned on. */
function fakeDb(opts: DbOpts = {}) {
  return makeDb({
    pipelines: [funilRow({ id: PIPE, name: "Orders", settings: { fields: [], lost_reasons: [] } })],
    stages: [etapa({ id: "e1", name: "New", position: 1000 })],
    ...opts,
  });
}

function seedDeals(total: number) {
  return Array.from({ length: total }, (_, i) =>
    negocio(`n${String(i).padStart(4, "0")}`, "e1", {
      status: "open",
      position_in_stage: i * 10,
      contact_id: null,
    }),
  );
}

function seedTasks(deals: Array<{ id: string }>) {
  return deals.flatMap((n) =>
    Array.from({ length: TASKS_PER_DEAL }, (_, k) => ({
      id: `t-${n.id}-${String(k).padStart(2, "0")}`,
      organization_id: ORG_ID,
      lead_id: n.id,
      status: "pending" as const,
      due_date: null,
    })),
  );
}

async function readBoard(): Promise<{
  status: number;
  corpo: {
    data?: { leads?: Array<Record<string, unknown>>; truncado?: true };
  };
  headers: Headers;
}> {
  const { GET } = await import("./route");
  const res = await GET(new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/board`), {
    params: Promise.resolve({ id: PIPE }),
  });
  return { status: res.status, corpo: (await res.json()) as never, headers: res.headers };
}

function recordingDb(opts: DbOpts = {}) {
  const db = fakeDb(opts);
  const real = db.client as unknown as {
    from: (t: string) => Record<string, unknown>;
    rpc: unknown;
    auth: unknown;
  };
  const queries: Array<{ tabela: string; chamadas: Array<{ metodo: string; args: unknown[] }> }> =
    [];

  const client = {
    rpc: real.rpc,
    auth: real.auth,
    from(table: string) {
      const target = real.from(table);
      const record = { tabela: table, chamadas: [] as Array<{ metodo: string; args: unknown[] }> };
      queries.push(record);
      const sum: unknown = new Proxy(target, {
        get(obj, prop) {
          const value = Reflect.get(obj, prop);
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            record.chamadas.push({ metodo: String(prop), args });
            const r = (value as (...a: unknown[]) => unknown).apply(obj, args);
            return r === obj ? sum : r;
          };
        },
      });
      return sum;
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return {
    db,
/** The queries issued against `crm_tasks`. */
    leiturasDeTarefas() {
      const achadas = queries.filter((c) => c.tabela === "crm_tasks");
      if (achadas.length === 0) throw new Error("a rota não leu crm_tasks");
      return achadas.flatMap((c) => c.chamadas);
    },
  };
}

const badge = (lead: Record<string, unknown>): number | undefined =>
  (lead.tarefas as { abertas?: number } | undefined)?.abertas;

describe("GET /board — o selo de tarefas não corta em 1.000 (#4321)", () => {
  it("⭐ (a) 100 negócios × 12 tarefas abertas: TODOS os cards têm o selo (1.200 linhas)", async () => {
    const leads = seedDeals(DEALS);
    fakeDb({ leads, tasks: seedTasks(leads), maxRows: 1000 });

    const { status, corpo: body } = await readBoard();
    expect(status).toBe(200);

    const cards = body.data?.leads ?? [];
    expect(cards).toHaveLength(DEALS);

    const withBadge = cards.filter((c) => badge(c) === TASKS_PER_DEAL);
    const withoutBadge = cards.filter((c) => badge(c) !== TASKS_PER_DEAL).map((c) => String(c.id));

    // The silent cut at 1,000 is exactly the defect: 1,000 of the 1,200
    // rows came back, and the last ~17 cards arrived with no badge at all.
    expect(
      withoutBadge,
      `cards sem o selo de ${TASKS_PER_DEAL} tarefas (a leitura de crm_tasks cortou em 1.000): ${withoutBadge.join(", ")}`,
    ).toEqual([]);
    expect(withBadge).toHaveLength(DEALS);
    // The total the board announces is the total that exists — nothing vanished on the way.
    expect(cards.reduce((sum, c) => sum + (badge(c) ?? 0), 0)).toBe(
      DEALS * TASKS_PER_DEAL,
    );
    // And the end was proven: there is no slice to announce.
    expect(body.data?.truncado).toBeUndefined();
  });

  it("⭐ (b) a leitura de crm_tasks pede `.range()` — a prova de fim saiu do lote", async () => {
    const leads = seedDeals(3);
    const record = recordingDb({ leads, tasks: seedTasks(leads), maxRows: 1000 });

    const { status } = await readBoard();
    expect(status).toBe(200);

    const chamadas = record.leiturasDeTarefas();
    const faixas = chamadas.filter((c) => c.metodo === "range").map((c) => c.args);
    expect(faixas[0]).toEqual([0, 999]);
    // The page order is deterministic — without the tiebreak by `id`, the next
    // page could repeat or skip a row.
    expect(chamadas.filter((c) => c.metodo === "order").map((c) => c.args[0])).toContain("id");
    // The first page asks for the exact `count`: it is what proves where the batch ends.
    expect(chamadas.filter((c) => c.metodo === "select")[0]?.args[1]).toEqual({ count: "exact" });
  });

  it("⭐ (c) quadro pequeno continua sem aviso de recorte", async () => {
    const leads = seedDeals(4);
    fakeDb({ leads, tasks: seedTasks(leads), maxRows: 1000 });

    const { status, corpo: body, headers } = await readBoard();
    expect(status).toBe(200);
    expect(body.data?.truncado).toBeUndefined();
    expect(headers.get("X-Quadro-Truncado")).toBeNull();
    expect((body.data?.leads ?? []).every((c) => badge(c) === TASKS_PER_DEAL)).toBe(true);
  });
});
