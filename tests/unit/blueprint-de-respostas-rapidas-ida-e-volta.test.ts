import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  guard: vi.fn(),
  apoio: vi.fn(),
  audit: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.guard }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.apoio }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: h.from, rpc: h.rpc }),
}));

import { GET as exportar } from "@/app/api/v1/message-templates/exportar/route";
import { POST as importar } from "@/app/api/v1/message-templates/importar/route";

const ORIGIN = "d8e50000-0000-4000-8000-000000000001";
const DESTINATION = "d8e50000-0000-4000-8000-000000000002";
const USER = "d8e50000-0000-4000-8000-000000000003";

type Row = Record<string, unknown>;


function database() {
  const rows: Row[] = [];
  let seq = 0;

  type Filter = { coluna: string; valor: unknown };

  function select(cols: string, options?: { count?: string; head?: boolean }) {
    const filters: Filter[] = [];
    const orders: { coluna: string; desc: boolean }[] = [];
    let limit: number | null = null;

    const resolvesLocal = () => {
      let matched = rows.filter((row) => filters.every((f) => row[f.coluna] === f.valor));
      matched = [...matched].sort((a, b) => {
        for (const order of orders) {
          const ofValue = a[order.coluna];
          const db = b[order.coluna];
          if (ofValue === db) continue;
          const comparison = String(ofValue) < String(db) ? -1 : 1;
          return order.desc ? -comparison : comparison;
        }
        return 0;
      });
      if (options?.head) return { count: matched.length, error: null };
      return { data: limit === null ? matched : matched.slice(0, limit), error: null };
    };

    const q = {
      eq(column: string, value: unknown) {
        filters.push({ coluna: column, valor: value });
        return q;
      },
      is(column: string, value: unknown) {
        filters.push({ coluna: column, valor: value });
        return q;
      },
      order(column: string, optionsOfOrder?: { ascending?: boolean }) {
        orders.push({ coluna: column, desc: optionsOfOrder?.ascending === false });
        return q;
      },
      limit(value: number) {
        limit = value;
        return q;
      },
      then<T>(resolves: (value: unknown) => T) {
        return Promise.resolve(resolvesLocal()).then(resolves);
      },
    };
    return q;
  }

  h.from.mockImplementation((table: string) => {
    if (table !== "message_templates") throw new Error(`tabela inesperada: ${table}`);
    return {
      select,
      insert: (newValue: Row[]) => {
        for (const newValueLocal of newValue) {
          rows.push({
            id: `tpl-${++seq}`,
            midias: [],
            updated_at: `2026-10-27T12:00:0${seq}.000Z`,
            ...newValueLocal,
          });
        }
        return Promise.resolve({ error: null });
      },
    };
  });

  h.rpc.mockImplementation(async (name: string, args: { p_org: string; p_itens: Row[] }) => {
    if (name !== "fn_importar_blueprint_de_respostas_rapidas") {
      throw new Error(`rpc inesperada: ${name}`);
    }
    const busy = rows.some(
      (row) => row.organization_id === args.p_org && row.owner_user_id === null,
    );
    if (busy) return { data: { aplicado: false, importadas: 0 }, error: null };

    const newValue = args.p_itens.map((item, index) => ({
      id: `tpl-${++seq}`,
      organization_id: args.p_org,
      owner_user_id: null,
      title: item.titulo,
      body: item.corpo,
      shortcut: item.atalho ?? null,
      mostrar_na_barra: item.mostrar_na_barra ?? true,
      ordem: index,
      midias: [],
      updated_at: `2026-10-27T12:00:0${seq}.000Z`,
    }));
    rows.push(...newValue);
    return { data: { aplicado: true, importadas: newValue.length }, error: null };
  });

  return { linhas: rows };
}

function orderOfExport(): NextRequest {
  return new NextRequest("http://localhost/api/v1/message-templates/exportar");
}

function orderOfImport(body: unknown): Promise<NextRequest> {
  return pedidoComTamanho("http://localhost/api/v1/message-templates/importar", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.apoio.mockResolvedValue(null);
  h.audit.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("quick response blueprint: round trip", () => {
  it("what comes out of the origin is what the destination starts to list, in the same order", async () => {
    const { linhas: rows } = database();



    rows.push(
      {
        id: "a",
        organization_id: ORIGIN,
        owner_user_id: null,
        title: "Boas-vindas",
        body: "Olá!",
        shortcut: "bv",
        mostrar_na_barra: true,
        ordem: 10,
        midias: [],
        updated_at: "2026-01-01",
      },
      {
        id: "b",
        organization_id: ORIGIN,
        owner_user_id: null,
        title: "Price",
        body: "R$ 100",
        shortcut: null,
        mostrar_na_barra: false,
        ordem: 20,
        midias: [],
        updated_at: "2026-01-01",
      },
      {
        id: "c",
        organization_id: ORIGIN,
        owner_user_id: null,
        title: "Address",
        body: "Rua X",
        shortcut: "end",
        mostrar_na_barra: true,
        ordem: 30,
        midias: [],
        updated_at: "2026-01-01",
      },

      {
        id: "pessoal",
        organization_id: ORIGIN,
        owner_user_id: USER,
        title: "Meu script",
        body: "particular",
        shortcut: null,
        mostrar_na_barra: true,
        ordem: 5,
        midias: [],
      },
    );

    let orgActive = ORIGIN;
    h.guard.mockImplementation(async () => ({
      ok: true,
      user: { id: USER, idioma: "pt-BR" },
      org: { orgId: orgActive, role: "manager" },
    }));


    const answerOfExport = await exportar(orderOfExport());
    expect(answerOfExport.status).toBe(200);
    const file = await answerOfExport.json();
    expect(file.itens.map((item: { titulo: string }) => item.titulo)).toEqual([
      "Boas-vindas",
      "Price",
      "Address",
    ]);


    orgActive = DESTINATION;
    const answerOfImport = await importar(await orderOfImport(file));
    expect(answerOfImport.status).toBe(201);
    expect((await answerOfImport.json()).data.importadas).toBe(3);


    const ofDestination = rows.filter((row) => row.organization_id === DESTINATION);
    expect(ofDestination.map((row) => row.title)).toEqual(["Boas-vindas", "Price", "Address"]);
    expect(ofDestination.map((row) => row.body)).toEqual(["Olá!", "R$ 100", "Rua X"]);
    expect(ofDestination.map((row) => row.shortcut)).toEqual(["bv", null, "end"]);
    expect(ofDestination.map((row) => row.mostrar_na_barra)).toEqual([true, false, true]);

    expect(ofDestination.every((row) => row.owner_user_id === null)).toBe(true);

    expect(ofDestination.map((row) => row.ordem)).toEqual([0, 1, 2]);

    expect(
      ofDestination.every(
        (row) => Array.isArray(row.midias) && (row.midias as unknown[]).length === 0,
      ),
    ).toBe(true);

    expect(ofDestination.some((row) => row.title === "Meu script")).toBe(false);
  });

  it("re-exporting from destination returns the same file — the pair is stable", async () => {
    const { linhas: rows } = database();
    rows.push({
      id: "x",
      organization_id: ORIGIN,
      owner_user_id: null,
      title: "Uma",
      body: "corpo",
      shortcut: "um",
      mostrar_na_barra: true,
      ordem: 5,
      midias: [],
      updated_at: "2026-01-01",
    });

    let orgActive = ORIGIN;
    h.guard.mockImplementation(async () => ({
      ok: true,
      user: { id: USER, idioma: "pt-BR" },
      org: { orgId: orgActive, role: "manager" },
    }));

    const first = await (await exportar(orderOfExport())).json();

    orgActive = DESTINATION;
    await importar(await orderOfImport(first));

    const second = await (await exportar(orderOfExport())).json();


    expect({ ...second, gerado_em: null }).toEqual({ ...first, gerado_em: null });
  });
});
