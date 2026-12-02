import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: vi.fn() }));
const logError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({
  logger: { error: logError, info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const ORG = "org-1";
const CONVERSATION = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, unknown>;

interface Spy {
  tabelas: string[];
  limites: number[];
  colunas: string[];
}

function databaseFalse(
  byTable: Record<string, Row[]>,
  options: { erroEm?: string; espiao?: Spy } = {},
) {
  const from = (table: string) => {
    options.espiao?.tabelas.push(table);
    let rows = [...(byTable[table] ?? [])];
    let limit = Infinity;
    const chain = {
      select: (cols?: string) => {
        if (cols) options.espiao?.colunas.push(cols);
        return chain;
      },
      eq: (col: string, val: unknown) => ((rows = rows.filter((l) => l[col] === val)), chain),
      order: (col: string, o: { ascending: boolean }) => {
        rows = [...rows].sort(
          (x, y) => String(x[col]).localeCompare(String(y[col])) * (o.ascending ? 1 : -1),
        );
        return chain;
      },
      limit: (n: number) => {
        limit = n;
        options.espiao?.limites.push(n);
        return chain;
      },
      maybeSingle: () =>
        Promise.resolve({
          data: options.erroEm === table ? null : (rows[0] ?? null),
          error: options.erroEm === table ? { message: "boom" } : null,
        }),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve({
          data: options.erroEm === table ? null : rows.slice(0, limit),
          error: options.erroEm === table ? { message: "boom" } : null,
        }).then(response),
    };
    return chain;
  };
  return { from } as never;
}

function handoff(over: Row = {}): Row {
  return {
    id: "p1",
    organization_id: ORG,
    conversation_id: CONVERSATION,
    origem: "pedido_explicito",
    motivo_codigo: "requested_human",
    title: "desconto",
    body: "a narrativa",
    notes: "me passa pra uma pessoa",
    content: null,
    tentativas: [],
    cliente_avisado: true,
    aviso_motivo_codigo: null,
    caso_id: null,
    criado_em: "2026-09-18T10:00:00.000Z",
    reconhecido_em: null,
    reconhecido_por: null,
    ...over,
  };
}

async function callsRoute() {
  const { GET } = await import("@/app/api/v1/conversations/[id]/passagens/route");
  const response = await GET(new NextRequest(`http://x/api/v1/conversations/${CONVERSATION}/passagens`), {
    params: Promise.resolve({ id: CONVERSATION }),
  });
  return {
    status: response.status,
    body: (await response.json()) as { data?: Row[]; error?: { code: string; message: string } },
  };
}

beforeEach(() => {
  logError.mockReset();
  vi.mocked(createAdminClient).mockReset();
  vi.mocked(nomesDosAtendentes).mockResolvedValue(new Map());
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u-eu", idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "agent" },
  } as never);
});

describe("GET /api/v1/conversations/[id]/passagens", () => {
  it("returns the passages from that conversation, in chronological order", async () => {
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        conversations: [{ id: CONVERSATION, organization_id: ORG }],
        passagens_de_atendimento: [
          handoff({ id: "p2", criado_em: "2026-09-18T11:00:00.000Z" }),
          handoff({ id: "p1", criado_em: "2026-09-18T10:00:00.000Z" }),
        ],
      }),
    );

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data?.map((l) => l.id)).toEqual(["p1", "p2"]);
  });

  it("DATA reading uses the session client — the admin does not touch the table", async () => {
    const spy: Spy = { tabelas: [], limites: [], colunas: [] };
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse(
        {
          conversations: [{ id: CONVERSATION, organization_id: ORG }],
          passagens_de_atendimento: [handoff()],
        },
        { espiao: spy },
      ),
    );

    await callsRoute();

    expect(spy.tabelas).toContain("passagens_de_atendimento");
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
  });

  it("conversation from another organization returns 404, not an empty list", async () => {


    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        conversations: [{ id: CONVERSATION, organization_id: "org-2" }],
        passagens_de_atendimento: [handoff()],
      }),
    );

    const { status, body } = await callsRoute();

    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
  });

  it("paper below `agent` does not even reach the bank", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden", message: "não" } }), {
        status: 403,
        headers: { "content-type": "application/json" },
      }),
    } as never);
    const calledDatabase = vi.fn();
    vi.mocked(createClient).mockImplementation((() => {
      calledDatabase();
      return Promise.resolve(databaseFalse({}));
    }) as never);

    const { status } = await callsRoute();

    expect(status).toBe(403);
    expect(calledDatabase).not.toHaveBeenCalled();
  });

  it("there is a ceiling of rows — a pathological conversation does not return the entire table", async () => {
    const spy: Spy = { tabelas: [], limites: [], colunas: [] };
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse(
        {
          conversations: [{ id: CONVERSATION, organization_id: ORG }],
          passagens_de_atendimento: [handoff()],
        },
        { espiao: spy },
      ),
    );

    await callsRoute();

    expect(spy.limites.length).toBeGreaterThan(0);
    expect(Math.max(...spy.limites)).toBeLessThanOrEqual(50);
  });

  it("the name of whoever took over is resolved, and comes next to the line", async () => {
    vi.mocked(nomesDosAtendentes).mockResolvedValue(new Map([["u-joana", "Joana"]]));
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        conversations: [{ id: CONVERSATION, organization_id: ORG }],
        passagens_de_atendimento: [
          handoff({ reconhecido_em: "2026-09-18T11:00:00.000Z", reconhecido_por: "u-joana" }),
        ],
      }),
    );

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data?.[0]?.reconhecido_por_nome).toBe("Joana");
  });

  it("without a resolved name, the line still says that THERE IS an owner — the name is courtesy", async () => {
    vi.mocked(nomesDosAtendentes).mockResolvedValue(new Map());
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse({
        conversations: [{ id: CONVERSATION, organization_id: ORG }],
        passagens_de_atendimento: [
          handoff({ reconhecido_em: "2026-09-18T11:00:00.000Z", reconhecido_por: "u-joana" }),
        ],
      }),
    );

    const { body } = await callsRoute();

    expect(body.data?.[0]?.reconhecido_por).toBe("u-joana");
    expect(body.data?.[0]?.reconhecido_por_nome).toBeNull();
  });

  it("bank error becomes 500 without returning the raw message", async () => {
    vi.mocked(createClient).mockResolvedValue(
      databaseFalse(
        {
          conversations: [{ id: CONVERSATION, organization_id: ORG }],
          passagens_de_atendimento: [handoff()],
        },
        { erroEm: "passagens_de_atendimento" },
      ),
    );

    const { status, body } = await callsRoute();

    expect(status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("boom");
    expect(logError).toHaveBeenCalled();
  });
});
