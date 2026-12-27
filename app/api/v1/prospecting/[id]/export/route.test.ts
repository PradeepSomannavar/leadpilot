// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  auth: vi.fn(),
  pool: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: deps.auth,
  tokenWriteLimit: vi.fn(async () => null),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => deps.pool() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));

import { GET } from "./route";
import { NextRequest } from "next/server";

const ORG = "99999999-9999-4999-8999-999999999999";
const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
const OTHER_CAMPAIGN = "22222222-2222-4222-8222-222222222223";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function empresa(name: string, phone: string) {
  return {
    key: `place:${name}`,
    name,
    phone,
    website: null,
    category: "Services",
    address: "Rua X, 10",
    maps_url: null,
    rating: 4.5,
    reviews: 30,
    emails: [] as string[],
    socials: [] as string[],
  };
}

const CANDIDATES = [
  // Not contacted yet: included in the file.
  { status: "new", attempted_at: null, phone: "+5511911110001", data: empresa("Padaria Nova", "+5511911110001") },
  { status: "queued", attempted_at: null, phone: "+5511911110002", data: empresa("Mercado Fila", "+5511911110002") },
  // Already contacted: excluded, whether or not it is a CRM contact.
  { status: "sent", attempted_at: "2026-11-01T12:00:00.000Z", phone: "+5511911110003", data: empresa("Já Abordada", "+5511911110003") },
  { status: "skipped", attempted_at: null, phone: "+5511911110004", data: empresa("Contato Existente", "+5511911110004") },
];

type Query = { sql: string; params: unknown[] };

function database(options: {
  campanha?: { id: string; name: string } | null;
  candidatos?: unknown[];
  contatos?: unknown[];
  locale?: string | null;
}) {
  const queries: Query[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (/from prospecting_campaigns/.test(sql)) {
      return { rows: options.campanha ? [options.campanha] : [] };
    }
    if (/from prospecting_candidates/.test(sql)) {
      return { rows: options.candidatos ?? [] };
    }
    if (/from contacts c/.test(sql)) {
      return { rows: options.contatos ?? [] };
    }
    if (/from organizations/.test(sql)) {
      return { rows: [{ locale: options.locale ?? null }] };
    }
    return { rows: [] };
  });
  return { query, consultas: queries };
}

let fake: ReturnType<typeof database>;

function request(id = CAMPAIGN, busca = "") {
  return new NextRequest(`http://localhost/api/v1/prospecting/${id}/exportar${busca}`, { method: "GET" });
}

function contexto(id = CAMPAIGN) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  fake = database({ campanha: { id: CAMPAIGN, name: "Clínicas" }, candidatos: CANDIDATES });
  deps.pool.mockReturnValue({ query: fake.query });
  deps.auth.mockResolvedValue({
    ok: true,
    via: "session",
    organizationId: ORG,
    actor: { type: "user", id: USER },
  });
  deps.audit.mockResolvedValue(undefined);
});

describe("who can download", () => {
  it("without a session, returns the authentication rejection and reads nothing", async () => {
    deps.auth.mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden" } }), { status: 403 }),
    });
    const response = await GET(request(), contexto());
    expect(response.status).toBe(403);
    expect(fake.consultas).toEqual([]);
  });

  it("requires the admin role, like the rest of prospecting", async () => {
    await GET(request(), contexto());
    expect(deps.auth).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ resource: "prospecting", role: "admin", scope: "mcp:read" }),
    );
  });
});

describe("campaign belongs to the session organization", () => {
  it("a campaign from another organization returns 404, and the query is organization-scoped", async () => {
    fake = database({ campanha: null });
    deps.pool.mockReturnValue({ query: fake.query });
    const response = await GET(request(OTHER_CAMPAIGN), contexto(OTHER_CAMPAIGN));
    expect(response.status).toBe(404);
    const campaignSql = fake.consultas.find((c) => /from prospecting_campaigns/.test(c.sql));
    expect(campaignSql?.params).toEqual([ORG, OTHER_CAMPAIGN]);
  });

  it("an ID that is not a UUID never reaches the database", async () => {
    const response = await GET(request("nao-e-uuid"), contexto("nao-e-uuid"));
    expect(response.status).toBe(400);
    expect(fake.consultas).toEqual([]);
  });
});

describe("the file", () => {
  it("includes only companies not yet contacted", async () => {
    const response = await GET(request(), contexto());
    expect(response.status).toBe(200);

    const csv = await response.text();
    expect(csv).toContain("Padaria Nova");
    expect(csv).toContain("Mercado Fila");
    // Exclude anyone who already received a message or is already a CRM contact.
    expect(csv).not.toContain("Já Abordada");
    expect(csv).not.toContain("+5511911110003");
    expect(csv).not.toContain("Contato Existente");
    expect(csv).not.toContain("+5511911110004");
  });

  it("downloads as a CSV attachment in the spreadsheet import format", async () => {
    const response = await GET(request(), contexto());

    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    expect(response.headers.get("content-disposition")).toContain("lista-clinicas-");
    const csv = await response.text();
    expect(csv.replace("\uFEFF", "")).toMatch(/^empresa;telefone;site;segmento;endereco;email;redes\r\n/);
  });

  it("with no contactable companies, returns 422 instead of an empty file", async () => {
    fake = database({
      campanha: { id: CAMPAIGN, name: "Clínicas" },
      candidatos: CANDIDATES.filter((c) => c.status === "sent"),
    });
    deps.pool.mockReturnValue({ query: fake.query });
    const response = await GET(request(), contexto());
    expect(response.status).toBe(422);
    await expect(response.text()).resolves.toContain("there's no list to download");
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("the audit records HOW MANY companies were exported, not their contents", async () => {
    await GET(request(), contexto());

    expect(deps.audit).toHaveBeenCalledTimes(1);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "prospecting.exported",
        organizationId: ORG,
        actorUserId: USER,
        metadata: {
          campaign_id: CAMPAIGN,
          quem: "nao_abordadas",
          total: 4,
          nao_abordadas: 2,
          todas: 4,
          fora_da_lista: { dados_apagados: 0, pediu_para_parar: 0, ficha_pessoal: 0 },
        },
      }),
    );
  });

  it("is READ-ONLY: no writes to contacts, campaigns, or candidates", async () => {
    await GET(request(), contexto());

    expect(fake.consultas.length).toBeGreaterThan(0);
    for (const query of fake.consultas) {
      expect(query.sql.trim().toLowerCase().startsWith("select")).toBe(true);
    }
  });
});

describe("the complete list for a completed campaign", () => {
  const BLOCKED = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const PERSONAL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
  const sent = (name: string, phone: string, extra: Record<string, unknown> = {}) => ({
    status: "sent",
    attempted_at: "2026-11-01T12:00:00.000Z",
    phone: phone,
    contact_id: null,
    suprimida: false,
    respondeu: false,
    data: empresa(name, phone),
    ...extra,
  });
  const COMPLETED = [
    sent("Sem Resposta", "+5511911110001"),
    sent("Respondeu Sim", "+5511911110002", { respondeu: true }),
    sent("Pediu Parar", "+5511911110003", { contact_id: BLOCKED }),
    sent("Contato Pessoal", "+5511987650004"),
    sent("Recusou Marketing", "+5511911110005"),
    { ...sent("Cliente Anonimizado #9", "", { phone: null, suprimida: true }), status: "skipped" },
  ];
  const CONTACTS = [
    { id: BLOCKED, telefone: "+5511911110003", is_blocked: true, is_personal: false, is_anonymized: false, consent: {} },
    // Matched by the alternate phone number without the ninth digit.
    { id: PERSONAL, telefone: "+551187650004", is_blocked: false, is_personal: true, is_anonymized: false, consent: {} },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
      telefone: "+5511911110005",
      is_blocked: false,
      is_personal: false,
      is_anonymized: false,
      consent: { marketing: { declined_at: "2026-11-02T00:00:00.000Z" } },
    },
  ];

  beforeEach(() => {
    fake = database({ campanha: { id: CAMPAIGN, name: "Clínicas" }, candidatos: COMPLETED, contatos: CONTACTS });
    deps.pool.mockReturnValue({ query: fake.query });
  });

  it("includes all M companies with their status, excluding opt-outs, personal entries, and deleted rows", async () => {
    const response = await GET(request(CAMPAIGN, "?quem=todas"), contexto());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("lista-completa-clinicas-");

    const csv = (await response.text()).replace("\uFEFF", "");
    const [header, ...rows] = csv.trim().split("\r\n");
    expect(header).toBe("empresa;telefone;site;segmento;endereco;email;redes;situacao");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^Sem Resposta;\+5511911110001;.*;contacted$/);
    expect(rows[1]).toMatch(/^Respondeu Sim;\+5511911110002;.*;replied$/);
    for (const blocked of ["Pediu Parar", "Contato Pessoal", "Recusou Marketing", "Anonymized"])
      expect(csv).not.toContain(blocked);
  });

  it("the not-contacted list still rejects a completed campaign", async () => {
    const response = await GET(request(), contexto());
    expect(response.status).toBe(422);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("the menu count uses the same read, and counting is not audited", async () => {
    const response = await GET(request(CAMPAIGN, "?resumo=1"), contexto());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        total: 6,
        nao_abordadas: 0,
        todas: 2,
        fora_da_lista: { dados_apagados: 1, pediu_para_parar: 2, ficha_pessoal: 1 },
        truncada: false,
      },
    });
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("contacts are read only from the session organization, by link and both phone-number formats", async () => {
    await GET(request(CAMPAIGN, "?quem=todas"), contexto());
    const sql = fake.consultas.find((c) => /from contacts c/.test(c.sql));
    expect(sql?.params[0]).toBe(ORG);
    expect(sql?.params[1]).toEqual([BLOCKED]);
    expect(sql?.params[2]).toEqual(expect.arrayContaining(["+5511987650004", "+551187650004"]));
    expect(sql?.sql).toMatch(/from contacts c\s+where c\.organization_id=\$1 and \(c\.id=any/);
    expect(sql?.sql).toMatch(/cp\.organization_id=\$1 and c\.organization_id=\$1/);
    expect(sql?.sql).toMatch(/join contacts c on c\.organization_id=cp\.organization_id and c\.id=cp\.contact_id/);
    // Also read campaign rows, including the conversation identifying who replied.
    const rowsSql = fake.consultas.find((c) => /from prospecting_candidates/.test(c.sql));
    expect(rowsSql?.params.slice(0, 2)).toEqual([ORG, CAMPAIGN]);
    expect(rowsSql?.sql).toMatch(/where p\.organization_id=\$1 and p\.campaign_id=\$2/);
    expect(rowsSql?.sql).toMatch(/v\.organization_id=p\.organization_id and v\.id=p\.conversation_id/);
  });

  it("an attempt without confirmed delivery is not marked `contacted`", async () => {
    fake = database({
      campanha: { id: CAMPAIGN, name: "Clínicas" },
      candidatos: [{ ...sent("IA Sem Texto", "+5511911110008"), status: "failed" }],
    });
    deps.pool.mockReturnValue({ query: fake.query });
    const csv = await (await GET(request(CAMPAIGN, "?quem=todas"), contexto())).text();
    expect(csv).toContain(";send not confirmed\r\n");
    expect(csv).not.toContain(";contacted\r\n");
  });

  it("an unsupported organization locale falls back to English status labels", async () => {
    fake = database({ campanha: { id: CAMPAIGN, name: "Clínicas" }, candidatos: COMPLETED, contatos: CONTACTS, locale: "es" });
    deps.pool.mockReturnValue({ query: fake.query });
    const csv = await (await GET(request(CAMPAIGN, "?quem=todas"), contexto())).text();
    expect(fake.consultas).toContainEqual({ sql: "select locale from organizations where id=$1", params: [ORG] });
    expect(csv).toContain(";contacted\r\n");
    expect(csv).toContain(";replied\r\n");
  });

  it("the audit records which list was exported and how many rows were excluded", async () => {
    await GET(request(CAMPAIGN, "?quem=todas"), contexto());
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "prospecting.exported",
        metadata: expect.objectContaining({
          quem: "todas",
          todas: 2,
          fora_da_lista: { dados_apagados: 1, pediu_para_parar: 2, ficha_pessoal: 1 },
        }),
      }),
    );
  });

  it("an unknown list returns 422 and never reaches the database", async () => {
    const response = await GET(request(CAMPAIGN, "?quem=tudo"), contexto());
    expect(response.status).toBe(422);
    expect(fake.consultas).toEqual([]);
  });

  it("the complete list is also READ-ONLY", async () => {
    await GET(request(CAMPAIGN, "?quem=todas"), contexto());
    for (const query of fake.consultas)
      expect(query.sql.trim().toLowerCase().startsWith("select")).toBe(true);
  });
});
