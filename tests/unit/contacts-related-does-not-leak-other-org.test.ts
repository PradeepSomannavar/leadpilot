// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { DELETE, GET, POST } from "@/app/api/v1/leads/[id]/contatos-relacionados/route";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ idioma: "pt-BR" })),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LEAD = "11111111-1111-4111-8111-111111111111";
const LEAD_OF_THERE = "99999999-9999-4999-8999-999999999999";

const MARIA = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const OF_OTHER_ORG = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const LAPIDE = "cccccccc-cccc-4ccc-8ccc-ccccccccccc3";
const VENCEDORA = "cccccccc-cccc-4ccc-8ccc-ccccccccccc4";
const ANON = "cccccccc-cccc-4ccc-8ccc-ccccccccccc5";

type Row = Record<string, unknown>;

function contact(
  id: string,
  organization_id: string,
  extra: Partial<Record<string, unknown>> = {},
): Row {
  return {
    id,
    organization_id,
    name: null,
    display_name: null,
    is_merged_into: null,
    is_anonymized: false,
    ...extra,
  };
}


function link(target_id: string, extra: Partial<Record<string, unknown>> = {}): Row {
  return {
    organization_id: ORG,
    lead_id: LEAD,
    target_kind: "contact",
    target_id,
    link_kind: "related",
    metadata: null,
    ...extra,
  };
}

function buildDatabase<T extends Record<string, Row[]>>(
  tables: T,
  session: { id: string } | null = { id: "usuario-1" },
): T {


  const armazem = tables as Record<string, Row[]>;

  const identity = (l: Row) => [l.lead_id, l.target_kind, l.target_id, l.link_kind].join("|");
  const from = (name: string) => {
    const base = armazem[name] ?? [];
    const eqs: [string, unknown][] = [];
    const ins: [string, unknown[]][] = [];
    let order: [string, boolean] | null = null;
    let modo: "select" | "delete" = "select";
    const elo: Record<string, unknown> = {
      select: () => elo,
      order: (column: string, options?: { ascending?: boolean }) => {
        order = [column, options?.ascending !== false];
        return elo;
      },
      eq: (column: string, value: unknown) => {
        eqs.push([column, value]);
        return elo;
      },
      in: (column: string, values: unknown[]) => {
        ins.push([column, values]);
        return elo;
      },
      delete: () => {
        modo = "delete";
        return elo;
      },
      upsert: (row: Row) => {
        armazem[name] = base;
        const i = base.findIndex((l) => identity(l) === identity(row));
        if (i >= 0) base[i] = { ...base[i], ...row };
        else base.push({ ...row });
        return Promise.resolve({ data: null, error: null });
      },
    };
    const filtradas = () =>
      base.filter(
        (l) => eqs.every(([c, v]) => l[c] === v) && ins.every(([c, v]) => v.includes(l[c])),
      );
    const rows = () => {
      const found = filtradas();
      if (!order) return found;
      const [column, crescente] = order;
      return [...found].sort(
        (a, b) => String(a[column]).localeCompare(String(b[column])) * (crescente ? 1 : -1),
      );
    };
    elo.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null });
    elo.then = (
      toOk?: (value: { data: Row[]; error: null }) => unknown,
      toErr?: (error: unknown) => unknown,
    ) => {
      if (modo === "delete") {
        const deleted = rows();
        for (const l of deleted) {
          const i = base.indexOf(l);
          if (i >= 0) base.splice(i, 1);
        }
        return Promise.resolve({ data: deleted, error: null }).then(toOk, toErr);
      }
      return Promise.resolve({ data: rows(), error: null }).then(toOk, toErr);
    };
    armazem[name] = base;
    return elo;
  };
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: async () =>
        session
          ? { data: { user: session }, error: null }
          : { data: { user: null }, error: { message: "Auth session missing!" } },
    },
    from,
  } as never);
  return tables;
}

function call(id = LEAD) {
  const req = new NextRequest(`http://localhost/api/v1/leads/${id}/contatos-relacionados`);
  return GET(req, { params: Promise.resolve({ id }) });
}

function callPost(id: string, body: unknown) {
  const req = new NextRequest(`http://localhost/api/v1/leads/${id}/contatos-relacionados`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  return POST(req, { params: Promise.resolve({ id }) });
}

function callDelete(id: string, contactId: string | null) {
  const qs = contactId === null ? "" : `?contact_id=${contactId}`;
  const req = new NextRequest(`http://localhost/api/v1/leads/${id}/contatos-relacionados${qs}`, {
    method: "DELETE",
  });
  return DELETE(req, { params: Promise.resolve({ id }) });
}

async function body(answer: Response) {
  return (await answer.json()) as { data?: unknown[]; error?: { code: string } };
}

beforeEach(() => {
  vi.mocked(createClient).mockReset();
  vi.mocked(audit).mockClear();


  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "usuario-1", idioma: "pt-BR" },
    org: { id: ORG },
  } as never);
});

describe("GET related-contacts — the F1 of #1506", () => {
  it("does not show contact from another organization in a forged link, even without RLS", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [
        link(MARIA, { metadata: { papel: "Responsável financeiro" } }),


        link(OF_OTHER_ORG),
      ],


      contacts: [
        contact(MARIA, ORG, { name: "Maria Silva" }),
        contact(OF_OTHER_ORG, ORG_B, { name: "João de Outra Empresa" }),
      ],
    });

    const { data } = await body(await call());

    expect(data).toEqual([
      {
        contact_id: MARIA,
        nome: "Maria Silva",
        papel: "Responsável financeiro",
        anonimizado: false,
      },
    ]);
  });

  it("only reads target_kind='contact' with link_kind='related'", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [
        link(MARIA, { link_kind: "appointment" }),
        link(MARIA, { target_kind: "conversation" }),
      ],
      contacts: [contact(MARIA, ORG, { name: "Maria Silva" })],
    });

    const { data } = await body(await call());

    expect(data).toEqual([]);
  });

  it("shows tombstone contact by merger winner", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [link(LAPIDE)],
      contacts: [
        contact(LAPIDE, ORG, { name: "Nome antigo", is_merged_into: VENCEDORA }),
        contact(VENCEDORA, ORG, { name: "Maria da Silva" }),
      ],
    });

    const { data } = await body(await call());

    expect(data).toEqual([
      {
        contact_id: VENCEDORA,
        nome: "Maria da Silva",
        papel: null,
        anonimizado: false,
      },
    ]);
  });

  it("returns anonymized contact as anonymized, without pretending it doesn't exist", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [link(ANON)],
      contacts: [contact(ANON, ORG, { name: "Cliente Anonimizado #7", is_anonymized: true })],
    });

    const { data } = await body(await call());

    expect(data).toEqual([
      {
        contact_id: ANON,
        nome: "Cliente Anonimizado #7",
        papel: null,
        anonimizado: true,
      },
    ]);
  });

  it("does not repeat the same person when there are two links to the same contact", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [

        link(MARIA, {
          metadata: { papel: "Responsável financeiro" },
          created_at: "2026-10-02T12:00:00Z",
        }),
        link(MARIA, { metadata: { papel: "Mãe" }, created_at: "2026-10-01T12:00:00Z" }),
      ],
      contacts: [contact(MARIA, ORG, { name: "Maria Silva" })],
    });

    const { data } = await body(await call());

    expect(data).toHaveLength(1);

    expect(data?.[0]).toMatchObject({ papel: "Mãe" });
  });

  it("returns 404 for lead that the caller does not see (the org proves access)", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD_OF_THERE, organization_id: ORG_B }],
      crm_lead_links: [],
      contacts: [],
    });

    const answer = await call(LEAD);

    expect(answer.status).toBe(404);
    expect((await body(answer)).error?.code).toBe("not_found");
  });

  it("returns 401 without session", async () => {
    buildDatabase({}, null);

    const answer = await call();

    expect(answer.status).toBe(401);
    expect((await body(answer)).error?.code).toBe("unauthenticated");
  });
});

describe("POST/DELETE related-contacts — the writer of #3083 F1", () => {
  it("⭐ POST adds the participant with paper and GET returns it", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null }],
      crm_lead_links: [],
      contacts: [contact(MARIA, ORG, { name: "Maria Silva" })],
    });

    const answer = await callPost(LEAD, { contact_id: MARIA, papel: "Responsável financeiro" });

    expect(answer.status).toBe(201);


    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "lead.participant_added",
        organizationId: ORG,
        resourceType: "crm_lead",
        resourceId: LEAD,
        metadata: { contact_id: MARIA, com_papel: true },
      }),
    );


    expect(database.crm_lead_links).toEqual([
      expect.objectContaining({
        organization_id: ORG,
        lead_id: LEAD,
        target_kind: "contact",
        target_id: MARIA,
        link_kind: "related",
        metadata: { papel: "Responsável financeiro" },
        created_by_user_id: "usuario-1",
      }),
    ]);

    const { data } = await body(await call());
    expect(data).toEqual([
      {
        contact_id: MARIA,
        nome: "Maria Silva",
        papel: "Responsável financeiro",
        anonimizado: false,
      },
    ]);
  });

  it("⭐ target refusal from ANOTHER organization — the same defense of the reader, on the writing side", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null }],
      crm_lead_links: [],
      contacts: [contact(OF_OTHER_ORG, ORG_B, { name: "João de Outra Empresa" })],
    });

    const answer = await callPost(LEAD, { contact_id: OF_OTHER_ORG });

    expect(answer.status).toBe(404);
    expect((await body(answer)).error?.code).toBe("not_found");
    expect(database.crm_lead_links).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("⭐ DELETE removes the link, and GET stops returning it", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null }],
      crm_lead_links: [link(MARIA)].concat([
        { ...link(ANON), lead_id: LEAD_OF_THERE, organization_id: ORG_B },


        { ...link(MARIA), organization_id: ORG_B },
      ]),
      contacts: [
        contact(MARIA, ORG, { name: "Maria Silva" }),
        contact(ANON, ORG_B, { name: "De Outro Negócio" }),
      ],
    });

    const answer = await callDelete(LEAD, MARIA);

    expect(answer.status).toBe(200);
    expect(((await body(answer)).data as unknown as { removido: boolean }).removido).toBe(
      true,
    );
    expect(database.crm_lead_links).toHaveLength(2);
    expect(database.crm_lead_links).toEqual([
      expect.objectContaining({ lead_id: LEAD_OF_THERE }),
      expect.objectContaining({ lead_id: LEAD, organization_id: ORG_B }),
    ]);
    expect(audit).toHaveBeenCalledTimes(1);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "lead.participant_removed",
        organizationId: ORG,
        resourceType: "crm_lead",
        resourceId: LEAD,
        metadata: { contact_id: MARIA },
      }),
    );

    const { data } = await body(await call());
    expect(data).toEqual([]);
  });

  it("does not let the MAIN contact become a participant in itself", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: MARIA }],
      crm_lead_links: [],
      contacts: [contact(MARIA, ORG, { name: "Maria Silva" })],
    });

    const answer = await callPost(LEAD, { contact_id: MARIA });

    expect(answer.status).toBe(409);
    expect((await body(answer)).error?.code).toBe("contact_is_principal");
    expect(database.crm_lead_links).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("the second POST from the same contact GIVES PAPER, instead of overflowing the single index", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null }],
      crm_lead_links: [link(MARIA, { metadata: { papel: "Pagante" }, created_at: "2026-10-01" })],
      contacts: [contact(MARIA, ORG, { name: "Maria Silva" })],
    });

    const answer = await callPost(LEAD, { contact_id: MARIA, papel: "Passageira" });

    expect(answer.status).toBe(201);
    expect(database.crm_lead_links).toHaveLength(1);
    expect(database.crm_lead_links[0]).toMatchObject({ metadata: { papel: "Passageira" } });

    await callPost(LEAD, { contact_id: MARIA, papel: "   " });
    expect(database.crm_lead_links[0]).toMatchObject({ metadata: {} });
    expect(audit).toHaveBeenLastCalledWith(
      expect.objectContaining({ metadata: { contact_id: MARIA, com_papel: false } }),
    );
  });

  it("404 refusal for business that the caller cannot see, without writing anything", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD_OF_THERE, organization_id: ORG_B, contact_id: null }],
      crm_lead_links: [],
      contacts: [contact(MARIA, ORG_B)],
    });

    const answer = await callPost(LEAD, { contact_id: MARIA });

    expect(answer.status).toBe(404);
    expect(database.crm_lead_links).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("refuses paper above 40 and body without valid contact_id", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null }],
      crm_lead_links: [],
      contacts: [contact(MARIA, ORG)],
    });

    const withoutId = await callPost(LEAD, { papel: "Pagante" });
    expect(withoutId.status).toBe(422);
    expect((await body(withoutId)).error?.code).toBe("validation_failed");

    const roleLong = await callPost(LEAD, { contact_id: MARIA, papel: "x".repeat(41) });
    expect(roleLong.status).toBe(422);

    const withoutTarget = await callDelete(LEAD, null);
    expect(withoutTarget.status).toBe(422);
    expect(audit).not.toHaveBeenCalled();
  });

  it("DELETE of link that does not exist does not affirm removal or audit", async () => {
    const database = buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG, contact_id: null }],
      crm_lead_links: [link(ANON)],
      contacts: [contact(MARIA, ORG), contact(ANON, ORG)],
    });

    const answer = await callDelete(LEAD, MARIA);

    expect(answer.status).toBe(200);
    expect(((await body(answer)).data as unknown as { removido: boolean }).removido).toBe(
      false,
    );
    expect(database.crm_lead_links).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("GET related-contacts — the number and conversation (#3669 F1)", () => {
  it("⭐ returns the person's phone number and MOST RECENT conversation, only from the organization itself", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [link(MARIA, { metadata: { papel: "Comprador" } })],
      contacts: [contact(MARIA, ORG, { name: "Maria Silva", phone_number: "+5511987654321" })],
      conversations: [
        { id: "conv-antiga", organization_id: ORG, contact_id: MARIA, last_message_at: "2026-10-01T10:00:00Z" },
        { id: "conv-recente", organization_id: ORG, contact_id: MARIA, last_message_at: "2026-10-29T10:00:00Z" },


        { id: "conv-de-la", organization_id: ORG_B, contact_id: MARIA, last_message_at: "2026-10-30T10:00:00Z" },
      ],
    });

    const { data } = await body(await call());

    expect(data).toEqual([
      {
        contact_id: MARIA,
        nome: "Maria Silva",
        papel: "Comprador",
        anonimizado: false,
        telefone: "+5511987654321",
        conversa_id: "conv-recente",
      },
    ]);
  });

  it("anonymized does not show number, even if the newsroom has not run", async () => {
    buildDatabase({
      crm_leads: [{ id: LEAD, organization_id: ORG }],
      crm_lead_links: [link(ANON)],
      contacts: [contact(ANON, ORG, { name: "Cliente Anonimizado #8", is_anonymized: true, phone_number: "+5511900000000" })],
    });

    const { data } = await body(await call());

    expect(data).toEqual([
      { contact_id: ANON, nome: "Cliente Anonimizado #8", papel: null, anonimizado: true },
    ]);
  });
});
