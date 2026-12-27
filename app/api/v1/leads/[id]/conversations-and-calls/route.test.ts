import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Response = { data: unknown; error: { message: string } | null };

const state = vi.hoisted(() => ({
  orgId: "22222222-2222-4222-8222-222222222222",
  outraOrg: "99999999-9999-4999-8999-999999999999",
  leadId: "11111111-1111-4111-8111-111111111111",
  principal: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  segundo: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  intruso: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  lead: null as Row | null,
  erros: {} as Record<string, { message: string } | null>,
  links: [] as Row[],
  contatos: [] as Row[],
  conversas: [] as Row[],
  ligacoes: [] as Row[],
  tabelas: [] as string[],
  filtros: [] as Array<{ tabela: string; metodo: string; coluna?: string; valor?: unknown }>,
  limites: [] as Array<{ tabela: string; n: number }>,
}));

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ idioma: "pt-BR" }) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-ana" } }, error: null }) },
    from: (table: string) => {
      state.tabelas.push(table);
      const orders: Array<[string, { ascending?: boolean; nullsFirst?: boolean }]> = [];
      const response = (): Response => {
        if (state.erros[table]) return { data: null, error: state.erros[table]! };
        if (table === "crm_leads") return { data: state.lead, error: null };
        if (table === "crm_lead_links") return { data: state.links, error: null };
        if (table === "contacts") return { data: state.contatos, error: null };
        if (table === "conversations") return { data: state.conversas, error: null };
        if (table === "voice_calls") return { data: state.ligacoes, error: null };
        return { data: [], error: null };
      };
      let requestedLimit: number | null = null;
      const ordenada = (): Response => {
        const r = response();
        if (r.error || !Array.isArray(r.data)) return r;
        const rows = [...(r.data as Row[])];
        // The database really sorts: without this, `order()` would be decoration and the
        // ordering test would pass using fixture insertion order.
        for (const [column, options] of orders) {
          const asc = options.ascending !== false;
          rows.sort((a, b) => {
            const va = a[column] as string | null | undefined;
            const vb = b[column] as string | null | undefined;
            if (va === vb) return 0;
            if (va === null || va === undefined) return options.nullsFirst ? -1 : 1;
            if (vb === null || vb === undefined) return options.nullsFirst ? 1 : -1;
            return (va < vb ? -1 : 1) * (asc ? 1 : -1);
          });
        }
        return { data: requestedLimit === null ? rows : rows.slice(0, requestedLimit), error: null };
      };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          state.filtros.push({ tabela: table, metodo: "eq", coluna: column, valor: value });
          return chain;
        },
        in: (column: string, value: unknown) => {
          state.filtros.push({ tabela: table, metodo: "in", coluna: column, valor: value });
          return chain;
        },
        order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => {
          orders.push([column, options ?? {}]);
          return chain;
        },
        limit: (n: number) => {
          state.limites.push({ tabela: table, n });
          requestedLimit = n;
          return chain;
        },
        maybeSingle: async () => response(),
        then: (ok: (r: Response) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve(ordenada()).then(ok, error),
      };
      return chain;
    },
  }),
}));

import { GET } from "./route";

async function ask(id = state.leadId, query = "") {
  const res = await GET(new NextRequest(`http://localhost/api/v1/leads/${id}/conversas-e-ligacoes${query}`), {
    params: Promise.resolve({ id }),
  });
  return {
    status: res.status,
    corpo: (await res.json()) as {
      data?: {
        numeros: Array<{ contact_id: string; nome: string | null; papel: string; telefone?: string }>;
        conversas: Array<{ id: string; contact_id: string; nao_lidas: number }>;
        ligacoes: Array<{ id: string; contact_id: string; atendida: boolean; em_andamento: boolean }>;
      };
      meta?: { limite: number; tem_mais_conversas: boolean; tem_mais_ligacoes: boolean };
      error?: { code: string; message: string };
    },
  };
}

function contact(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    organization_id: state.orgId,
    name: name,
    display_name: null,
    phone_number: "+5511999990000",
    is_anonymized: false,
    ...extra,
  };
}

function conversation(id: string, contactId: string, when: string, extra: Row = {}): Row {
  return {
    id,
    contact_id: contactId,
    last_message_preview: "previa",
    last_message_at: when,
    unread_count_for_assignee: 0,
    ...extra,
  };
}

function call(id: string, contactId: string, when: string, extra: Row = {}): Row {
  return {
    id,
    contact_id: contactId,
    direction: "inbound",
    status: "ended",
    started_at: when,
    answered_at: when,
    duration_ms: 42000,
    end_reason: "user_ended",
    ...extra,
  };
}

beforeEach(() => {
  state.lead = { id: state.leadId, organization_id: state.orgId, contact_id: state.principal };
  state.erros = {};
  state.links = [
    {
      target_id: state.segundo,
      metadata: { papel: "comprador" },
    },
  ];
  state.contatos = [
    contact(state.principal, "Dono da loja"),
    contact(state.segundo, "Comprador", { phone_number: "+5511988887777" }),
  ];
  state.conversas = [
    conversation("conv-principal", state.principal, "2026-11-01T10:00:00.000Z"),
    conversation("conv-segundo", state.segundo, "2026-11-02T10:00:00.000Z", {
      last_message_preview: "manda o pedido",
      unread_count_for_assignee: 3,
    }),
  ];
  state.ligacoes = [
    call("call-principal", state.principal, "2026-11-01T09:00:00.000Z"),
    call("call-segundo", state.segundo, "2026-11-02T09:00:00.000Z", {
      direction: "outbound",
      answered_at: null,
      status: "ended",
      end_reason: "busy",
      duration_ms: null,
    }),
  ];
  state.tabelas = [];
  state.filtros = [];
  state.limites = [];
});

describe("GET /api/v1/leads/[id]/conversas-e-ligacoes (#3669)", () => {
    it("⭐ the conversation and call for the 2nd number appear alongside the primary's", async () => {
    const { status, corpo: body } = await ask();

    expect(status).toBe(200);
    expect(body.data!.numeros.map((n) => [n.contact_id, n.papel])).toEqual([
      [state.principal, "principal"],
      [state.segundo, "relacionado"],
    ]);
    // The related person has their own name, phone and link role.
    expect(body.data!.numeros[1]).toMatchObject({
      nome: "Comprador",
      telefone: "+5511988887777",
      papel_do_vinculo: "comprador",
    });

    // Today's bug, stated as an assertion: the second number's conversation must be
    // here, not only the one for `crm_leads.contact_id`.
    expect(body.data!.conversas.map((c) => c.id)).toEqual(["conv-segundo", "conv-principal"]);
    expect(body.data!.conversas[0]).toMatchObject({ contact_id: state.segundo, nao_lidas: 3 });

    // And the second number's call, with the state the screen will render:
    // unanswered (no `answered_at`), ended.
    const secondResult = body.data!.ligacoes.find((l) => l.contact_id === state.segundo)!;
    expect(secondResult).toMatchObject({ atendida: false, em_andamento: false });
  });

    it("⭐ no related person: exactly what the deal showed before — primary only", async () => {
    state.links = [];
    state.contatos = [contact(state.principal, "Dono da loja")];
    state.conversas = [conversation("conv-principal", state.principal, "2026-11-01T10:00:00.000Z")];
    state.ligacoes = [call("call-principal", state.principal, "2026-11-01T09:00:00.000Z")];

    const { corpo: body } = await ask();

    expect(body.data!.numeros).toHaveLength(1);
    expect(body.data!.numeros[0]!.papel).toBe("principal");
    expect(body.data!.conversas.map((c) => c.id)).toEqual(["conv-principal"]);
    expect(body.data!.ligacoes.map((l) => l.id)).toEqual(["call-principal"]);
  });

    it("⭐ a contact from ANOTHER organization (forged link) is excluded and never queried by id", async () => {
    state.links = [
      { target_id: state.segundo, metadata: { papel: "comprador" } },
      // `crm_lead_links.target_id` isn't an FK: this link can exist in the database.
      { target_id: state.intruso, metadata: { papel: "dono" } },
    ];
    state.contatos = [
      contact(state.principal, "Dono da loja"),
      contact(state.segundo, "Comprador"),
      contact(state.intruso, "Cliente de outra empresa", { organization_id: state.outraOrg }),
    ];

    const { corpo: body } = await ask();

    expect(body.data!.numeros.map((n) => n.contact_id)).toEqual([state.principal, state.segundo]);

    const queriedIds = state.filtros.filter(
      (f) => f.metodo === "in" && f.coluna === "contact_id",
    );
    // One query for conversations and one for calls — neither includes the
    // other organization's id.
    expect(queriedIds.length).toBe(2);
    for (const filter of queriedIds) {
      expect(filter.valor).toEqual([state.principal, state.segundo]);
      expect(filter.valor).not.toContain(state.intruso);
    }
  });

    it("⭐ the cap applies to the TOTAL list, not per contact", async () => {
    // Two people, three conversations and three calls: with limit 2, the response
    // returns TWO of each — not two per person.
    state.conversas = [
      conversation("c1", state.segundo, "2026-11-03T10:00:00.000Z"),
      conversation("c2", state.segundo, "2026-11-02T10:00:00.000Z"),
      conversation("c3", state.principal, "2026-11-01T10:00:00.000Z"),
    ];
    state.ligacoes = [
      call("l1", state.segundo, "2026-11-03T09:00:00.000Z"),
      call("l2", state.principal, "2026-11-02T09:00:00.000Z"),
      call("l3", state.principal, "2026-11-01T09:00:00.000Z"),
    ];

    const { corpo: body } = await ask(state.leadId, "?limit=2");

    expect(body.meta).toMatchObject({ limite: 2, tem_mais_conversas: true, tem_mais_ligacoes: true });
    expect(body.data!.conversas.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(body.data!.ligacoes.map((l) => l.id)).toEqual(["l1", "l2"]);
    // `limit + 1` in each query: that's how we know "has more" without
    // `count(*)` — and ONE query per table, not one per person.
    expect(state.limites).toEqual([
      { tabela: "conversations", n: 3 },
      { tabela: "voice_calls", n: 3 },
    ]);
  });

    it("⭐ no N+1: five fixed queries, with all numbers at once", async () => {
    await ask();

    expect(state.tabelas).toEqual([
      "crm_leads",
      "crm_lead_links",
      "contacts",
      "conversations",
      "voice_calls",
    ]);
    const conversationData = state.filtros.filter((f) => f.tabela === "conversations");
    expect(conversationData.filter((f) => f.metodo === "in")).toHaveLength(1);
    // Explicit organization filter, in addition to RLS (multi-tenancy doctrine).
    for (const table of ["crm_lead_links", "contacts", "conversations", "voice_calls"]) {
      expect(
        state.filtros.some(
          (f) => f.tabela === table && f.metodo === "eq" && f.coluna === "organization_id" && f.valor === state.orgId,
        ),
        `a consulta de ${table} não filtra a organização`,
      ).toBe(true);
    }
  });

    it("whoever can't see the deal can't see its numbers: 404 and no conversation reads", async () => {
    state.lead = null; // the caller's RLS doesn't return the row

    const { status, corpo: body } = await ask();

    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
    expect(state.tabelas).toEqual(["crm_leads"]);
  });

    it("deal with no contacts: empty response, without querying conversations", async () => {
    state.lead = { id: state.leadId, organization_id: state.orgId, contact_id: null };
    state.links = [];

    const { status, corpo: body } = await ask();

    expect(status).toBe(200);
    expect(body.data).toEqual({ numeros: [], conversas: [], ligacoes: [] });
    expect(state.tabelas).not.toContain("conversations");
  });

    it("conversation read failure is 500, not an empty list (error ≠ silence)", async () => {
    state.erros.conversations = { message: "boom" };

    const { status, corpo: body } = await ask();

    expect(status).toBe(500);
    expect(body.error?.code).toBe("internal_error");
  });

    it("an anonymized person doesn't expose the phone and remains in the list", async () => {
    state.contatos = [
      contact(state.principal, "Dono da loja"),
      contact(state.segundo, "Comprador", { is_anonymized: true, phone_number: "+5511988887777" }),
    ];

    const { corpo: body } = await ask();

    expect(body.data!.numeros[1]).not.toHaveProperty("telefone");
    expect(body.data!.numeros[1]!.nome).toBe("Comprador");
  });
});
