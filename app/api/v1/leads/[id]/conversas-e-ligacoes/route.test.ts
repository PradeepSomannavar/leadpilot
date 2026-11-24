import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Linha = Record<string, unknown>;
type Resposta = { data: unknown; error: { message: string } | null };

const estado = vi.hoisted(() => ({
  orgId: "22222222-2222-4222-8222-222222222222",
  outraOrg: "99999999-9999-4999-8999-999999999999",
  leadId: "11111111-1111-4111-8111-111111111111",
  principal: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  segundo: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  intruso: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  lead: null as Linha | null,
  erros: {} as Record<string, { message: string } | null>,
  links: [] as Linha[],
  contatos: [] as Linha[],
  conversas: [] as Linha[],
  ligacoes: [] as Linha[],
  tabelas: [] as string[],
  filtros: [] as Array<{ tabela: string; metodo: string; coluna?: string; valor?: unknown }>,
  limites: [] as Array<{ tabela: string; n: number }>,
}));

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ idioma: "pt-BR" }) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u-ana" } }, error: null }) },
    from: (tabela: string) => {
      estado.tabelas.push(tabela);
      const ordens: Array<[string, { ascending?: boolean; nullsFirst?: boolean }]> = [];
      const resposta = (): Resposta => {
        if (estado.erros[tabela]) return { data: null, error: estado.erros[tabela]! };
        if (tabela === "crm_leads") return { data: estado.lead, error: null };
        if (tabela === "crm_lead_links") return { data: estado.links, error: null };
        if (tabela === "contacts") return { data: estado.contatos, error: null };
        if (tabela === "conversations") return { data: estado.conversas, error: null };
        if (tabela === "voice_calls") return { data: estado.ligacoes, error: null };
        return { data: [], error: null };
      };
      let limitePedido: number | null = null;
      const ordenada = (): Resposta => {
        const r = resposta();
        if (r.error || !Array.isArray(r.data)) return r;
        const linhas = [...(r.data as Linha[])];
        // The database really sorts: without this, `order()` would be decoration and the
        // ordering test would pass using fixture insertion order.
        for (const [coluna, opcoes] of ordens) {
          const asc = opcoes.ascending !== false;
          linhas.sort((a, b) => {
            const va = a[coluna] as string | null | undefined;
            const vb = b[coluna] as string | null | undefined;
            if (va === vb) return 0;
            if (va === null || va === undefined) return opcoes.nullsFirst ? -1 : 1;
            if (vb === null || vb === undefined) return opcoes.nullsFirst ? 1 : -1;
            return (va < vb ? -1 : 1) * (asc ? 1 : -1);
          });
        }
        return { data: limitePedido === null ? linhas : linhas.slice(0, limitePedido), error: null };
      };
      const cadeia: Record<string, unknown> = {
        select: () => cadeia,
        eq: (coluna: string, valor: unknown) => {
          estado.filtros.push({ tabela, metodo: "eq", coluna, valor });
          return cadeia;
        },
        in: (coluna: string, valor: unknown) => {
          estado.filtros.push({ tabela, metodo: "in", coluna, valor });
          return cadeia;
        },
        order: (coluna: string, opcoes?: { ascending?: boolean; nullsFirst?: boolean }) => {
          ordens.push([coluna, opcoes ?? {}]);
          return cadeia;
        },
        limit: (n: number) => {
          estado.limites.push({ tabela, n });
          limitePedido = n;
          return cadeia;
        },
        maybeSingle: async () => resposta(),
        then: (ok: (r: Resposta) => unknown, erro?: (e: unknown) => unknown) =>
          Promise.resolve(ordenada()).then(ok, erro),
      };
      return cadeia;
    },
  }),
}));

import { GET } from "./route";

async function pergunta(id = estado.leadId, query = "") {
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

function contato(id: string, nome: string, extra: Linha = {}): Linha {
  return {
    id,
    organization_id: estado.orgId,
    name: nome,
    display_name: null,
    phone_number: "+5511999990000",
    is_anonymized: false,
    ...extra,
  };
}

function conversa(id: string, contactId: string, quando: string, extra: Linha = {}): Linha {
  return {
    id,
    contact_id: contactId,
    last_message_preview: "previa",
    last_message_at: quando,
    unread_count_for_assignee: 0,
    ...extra,
  };
}

function ligacao(id: string, contactId: string, quando: string, extra: Linha = {}): Linha {
  return {
    id,
    contact_id: contactId,
    direction: "inbound",
    status: "ended",
    started_at: quando,
    answered_at: quando,
    duration_ms: 42000,
    end_reason: "user_ended",
    ...extra,
  };
}

beforeEach(() => {
  estado.lead = { id: estado.leadId, organization_id: estado.orgId, contact_id: estado.principal };
  estado.erros = {};
  estado.links = [
    {
      target_id: estado.segundo,
      metadata: { papel: "comprador" },
    },
  ];
  estado.contatos = [
    contato(estado.principal, "Dono da loja"),
    contato(estado.segundo, "Comprador", { phone_number: "+5511988887777" }),
  ];
  estado.conversas = [
    conversa("conv-principal", estado.principal, "2026-11-01T10:00:00.000Z"),
    conversa("conv-segundo", estado.segundo, "2026-11-02T10:00:00.000Z", {
      last_message_preview: "manda o pedido",
      unread_count_for_assignee: 3,
    }),
  ];
  estado.ligacoes = [
    ligacao("call-principal", estado.principal, "2026-11-01T09:00:00.000Z"),
    ligacao("call-segundo", estado.segundo, "2026-11-02T09:00:00.000Z", {
      direction: "outbound",
      answered_at: null,
      status: "ended",
      end_reason: "busy",
      duration_ms: null,
    }),
  ];
  estado.tabelas = [];
  estado.filtros = [];
  estado.limites = [];
});

describe("GET /api/v1/leads/[id]/conversas-e-ligacoes (#3669)", () => {
    it("⭐ the conversation and call for the 2nd number appear alongside the primary's", async () => {
    const { status, corpo } = await pergunta();

    expect(status).toBe(200);
    expect(corpo.data!.numeros.map((n) => [n.contact_id, n.papel])).toEqual([
      [estado.principal, "principal"],
      [estado.segundo, "relacionado"],
    ]);
    // The related person has their own name, phone and link role.
    expect(corpo.data!.numeros[1]).toMatchObject({
      nome: "Comprador",
      telefone: "+5511988887777",
      papel_do_vinculo: "comprador",
    });

    // Today's bug, stated as an assertion: the second number's conversation must be
    // here, not only the one for `crm_leads.contact_id`.
    expect(corpo.data!.conversas.map((c) => c.id)).toEqual(["conv-segundo", "conv-principal"]);
    expect(corpo.data!.conversas[0]).toMatchObject({ contact_id: estado.segundo, nao_lidas: 3 });

    // And the second number's call, with the state the screen will render:
    // unanswered (no `answered_at`), ended.
    const doSegundo = corpo.data!.ligacoes.find((l) => l.contact_id === estado.segundo)!;
    expect(doSegundo).toMatchObject({ atendida: false, em_andamento: false });
  });

    it("⭐ no related person: exactly what the deal showed before — primary only", async () => {
    estado.links = [];
    estado.contatos = [contato(estado.principal, "Dono da loja")];
    estado.conversas = [conversa("conv-principal", estado.principal, "2026-11-01T10:00:00.000Z")];
    estado.ligacoes = [ligacao("call-principal", estado.principal, "2026-11-01T09:00:00.000Z")];

    const { corpo } = await pergunta();

    expect(corpo.data!.numeros).toHaveLength(1);
    expect(corpo.data!.numeros[0]!.papel).toBe("principal");
    expect(corpo.data!.conversas.map((c) => c.id)).toEqual(["conv-principal"]);
    expect(corpo.data!.ligacoes.map((l) => l.id)).toEqual(["call-principal"]);
  });

    it("⭐ a contact from ANOTHER organization (forged link) is excluded and never queried by id", async () => {
    estado.links = [
      { target_id: estado.segundo, metadata: { papel: "comprador" } },
      // `crm_lead_links.target_id` isn't an FK: this link can exist in the database.
      { target_id: estado.intruso, metadata: { papel: "dono" } },
    ];
    estado.contatos = [
      contato(estado.principal, "Dono da loja"),
      contato(estado.segundo, "Comprador"),
      contato(estado.intruso, "Cliente de outra empresa", { organization_id: estado.outraOrg }),
    ];

    const { corpo } = await pergunta();

    expect(corpo.data!.numeros.map((n) => n.contact_id)).toEqual([estado.principal, estado.segundo]);

    const idsConsultados = estado.filtros.filter(
      (f) => f.metodo === "in" && f.coluna === "contact_id",
    );
    // One query for conversations and one for calls — neither includes the
    // other organization's id.
    expect(idsConsultados.length).toBe(2);
    for (const filtro of idsConsultados) {
      expect(filtro.valor).toEqual([estado.principal, estado.segundo]);
      expect(filtro.valor).not.toContain(estado.intruso);
    }
  });

    it("⭐ the cap applies to the TOTAL list, not per contact", async () => {
    // Two people, three conversations and three calls: with limit 2, the response
    // returns TWO of each — not two per person.
    estado.conversas = [
      conversa("c1", estado.segundo, "2026-11-03T10:00:00.000Z"),
      conversa("c2", estado.segundo, "2026-11-02T10:00:00.000Z"),
      conversa("c3", estado.principal, "2026-11-01T10:00:00.000Z"),
    ];
    estado.ligacoes = [
      ligacao("l1", estado.segundo, "2026-11-03T09:00:00.000Z"),
      ligacao("l2", estado.principal, "2026-11-02T09:00:00.000Z"),
      ligacao("l3", estado.principal, "2026-11-01T09:00:00.000Z"),
    ];

    const { corpo } = await pergunta(estado.leadId, "?limit=2");

    expect(corpo.meta).toMatchObject({ limite: 2, tem_mais_conversas: true, tem_mais_ligacoes: true });
    expect(corpo.data!.conversas.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(corpo.data!.ligacoes.map((l) => l.id)).toEqual(["l1", "l2"]);
    // `limit + 1` in each query: that's how we know "has more" without
    // `count(*)` — and ONE query per table, not one per person.
    expect(estado.limites).toEqual([
      { tabela: "conversations", n: 3 },
      { tabela: "voice_calls", n: 3 },
    ]);
  });

    it("⭐ no N+1: five fixed queries, with all numbers at once", async () => {
    await pergunta();

    expect(estado.tabelas).toEqual([
      "crm_leads",
      "crm_lead_links",
      "contacts",
      "conversations",
      "voice_calls",
    ]);
    const sobreConversas = estado.filtros.filter((f) => f.tabela === "conversations");
    expect(sobreConversas.filter((f) => f.metodo === "in")).toHaveLength(1);
    // Explicit organization filter, in addition to RLS (multi-tenancy doctrine).
    for (const tabela of ["crm_lead_links", "contacts", "conversations", "voice_calls"]) {
      expect(
        estado.filtros.some(
          (f) => f.tabela === tabela && f.metodo === "eq" && f.coluna === "organization_id" && f.valor === estado.orgId,
        ),
        `a consulta de ${tabela} não filtra a organização`,
      ).toBe(true);
    }
  });

    it("whoever can't see the deal can't see its numbers: 404 and no conversation reads", async () => {
    estado.lead = null; // a RLS do caller não devolve a linha

    const { status, corpo } = await pergunta();

    expect(status).toBe(404);
    expect(corpo.error?.code).toBe("not_found");
    expect(estado.tabelas).toEqual(["crm_leads"]);
  });

    it("deal with no contacts: empty response, without querying conversations", async () => {
    estado.lead = { id: estado.leadId, organization_id: estado.orgId, contact_id: null };
    estado.links = [];

    const { status, corpo } = await pergunta();

    expect(status).toBe(200);
    expect(corpo.data).toEqual({ numeros: [], conversas: [], ligacoes: [] });
    expect(estado.tabelas).not.toContain("conversations");
  });

    it("conversation read failure is 500, not an empty list (error ≠ silence)", async () => {
    estado.erros.conversations = { message: "boom" };

    const { status, corpo } = await pergunta();

    expect(status).toBe(500);
    expect(corpo.error?.code).toBe("internal_error");
  });

    it("an anonymized person doesn't expose the phone and remains in the list", async () => {
    estado.contatos = [
      contato(estado.principal, "Dono da loja"),
      contato(estado.segundo, "Comprador", { is_anonymized: true, phone_number: "+5511988887777" }),
    ];

    const { corpo } = await pergunta();

    expect(corpo.data!.numeros[1]).not.toHaveProperty("telefone");
    expect(corpo.data!.numeros[1]!.nome).toBe("Comprador");
  });
});
