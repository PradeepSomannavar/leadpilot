import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  validateBearerToken: vi.fn(),
  checkRateLimit: vi.fn(),
  pool: vi.fn(),
  activate: vi.fn(),
  arquivar: vi.fn(),
  desarquivar: vi.fn(),
  generate: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: deps.warn, error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: deps.pool }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.checkRateLimit }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: deps.validateBearerToken };
});
vi.mock("@/lib/prospecting/store", () => ({
  activateCampaign: deps.activate,
  arquivarCampanha: deps.arquivar,
  desarquivarCampanha: deps.desarquivar,
  configureCredential: vi.fn(),
  createSearch: vi.fn(),
  validateConfig: vi.fn(),
  withProspectingLock: vi.fn(),
}));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: deps.generate,
}));

import { GET, POST } from "./route";
import { gerarAbordagemDeFormulario } from "@/lib/agent-engine/agent/abordagem-de-formulario";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { ProspectingError } from "@/lib/prospecting/provider";
import { withProspectingLock } from "@/lib/prospecting/store";

const ID = "11111111-1111-4111-8111-111111111111";

function tokenPost(body: unknown) {
  return new NextRequest("http://localhost/api/v1/prospecting", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer dsk_abc" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.checkRateLimit.mockResolvedValue({ allowed: true });
  deps.pool.mockReturnValue({ query: vi.fn(async () => ({ rows: [{ id: ID }] })) });
  deps.validateBearerToken.mockResolvedValue({
    organizationId: "99999999-9999-4999-8999-999999999999",
    scopes: ["mcp:read", "mcp:write"],
    role: "admin",
    actor: { type: "api_token", id: "tok-1" },
    apiTokenId: "tok-1",
  });
});

describe("POST /api/v1/prospecting with a token", () => {
  const CONFIG = {
    agent_id: ID,
    channel_session_id: ID,
    pipeline_id: ID,
    stage_id: ID,
    qualified_stage_id: ID,
    instruction: "Apresente a clínica com educação.",
    qualification: "Tem interesse em agendar avaliação.",
    legal_basis_ref: "legítimo interesse, registro 1",
  };

  it.each([
    ["start", { action: "start", id: ID, config: CONFIG }],
    ["resume", { action: "resume", id: ID }],
    // Spec 27: changing campaign contact labels follows the pacing rule, which is closed to tokens.
    ["adjust_tags", { action: "adjust_tags", id: ID, contact_tags: ["estetica"] }],
    // #4570: editing campaign text is also an action reserved for the UI.
    [
      "edit_briefing",
      {
        action: "edit_briefing",
        id: ID,
        instruction: "Ofereça uma auditoria gratuita do site.",
        qualification: "Confirmou que recebe pedidos pelo WhatsApp.",
        ofertas: ["site"],
      },
    ],
    ["completar_fichas", { action: "completar_fichas", id: ID }],
    // #4359: archiving HIDES a campaign from the list. A token could hide a
    // campaign the user has never opened; this action belongs to a UI user.
    ["arquivar", { action: "arquivar", id: ID }],
    ["desarquivar", { action: "desarquivar", id: ID }],
  ])("%s returns 403 without touching the database", async (_name, body) => {
    const res = await POST(tokenPost(body));
    expect(res.status).toBe(403);
    expect(deps.pool).not.toHaveBeenCalled();
    expect(deps.activate).not.toHaveBeenCalled();
    expect(deps.arquivar).not.toHaveBeenCalled();
    expect(deps.desarquivar).not.toHaveBeenCalled();
  });

  it("pause remains available to tokens", async () => {
    const res = await POST(tokenPost({ action: "pause", id: ID }));
    expect(res.status).toBe(200);
  });
});

describe("POST /api/v1/prospecting prever_abordagem without a contact", () => {
  const ORG = "99999999-9999-4999-8999-999999999999";
  const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
  const CANDIDATE = "33333333-3333-4333-8333-333333333333";
  const CONTACT = "44444444-4444-4434-8434-444444444444";
  const AGENT = "55555555-5555-4555-8555-555555555555";

  const CONFIG = {
    agent_id: AGENT,
    channel_session_id: "66666666-6666-4666-8666-666666666666",
    pipeline_id: "77777777-7777-4777-8777-777777777777",
    stage_id: "88888888-8888-4888-8888-888888888888",
    qualified_stage_id: "99999999-9999-4999-8999-999999999998",
    instruction: "Apresente a clínica com educação.",
    qualification: "Tem interesse em agendar avaliação.",
    daily_limit: 10,
    interval_minutes: 15,
    legal_basis_ref: "legítimo interesse, registro 1",
  };

  const SITE_OK = {
    ver: 1,
    classe: "site-ok",
    problemas: [],
    checklist: { tem: ["tel"], falta: [] },
    final_url: "https://vitta.test/",
    http_status: 200,
    tempo_ms: 300,
    conteudo_resumo: null,
    pagespeed: null,
    verificado_em: "2026-10-10T12:00:00.000Z",
    provisorio: false,
    tentativas: 0,
  };

  function candidateRow(contact_id: string | null) {
    return {
      id: CANDIDATE,
      data: {
        name: "Clínica Vitta",
        category: "Estética",
        address: "Rua X",
        website: "https://vitta.test/",
        rating: 4.8,
        reviews: 120,
        emails: [],
        socials: [],
        site: SITE_OK,
      },
      status: "queued",
      contact_id,
      config: CONFIG,
      search: { niche: "clínica" },
    };
  }

  function sessionPreview(candidate_id: string) {
    return new NextRequest("http://localhost/api/v1/prospecting", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "prever_abordagem", id: CAMPAIGN, candidate_id }),
    });
  }

  beforeEach(() => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u-1", idioma: "pt" },
      org: { orgId: ORG },
    } as never);
    deps.generate.mockResolvedValue({ ok: true, texto: "Olá! Vi o site de vocês." });
  });

  it("case A: without a contact, leadId is null (never the candidate ID)", async () => {
    deps.pool.mockReturnValue({
      query: async (sql: string) =>
        sql.includes("from prospecting_candidates")
          ? { rows: [candidateRow(null)] }
          : { rows: [] },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    expect(vi.mocked(gerarAbordagemDeFormulario)).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ leadId: null }),
    );
    const call = vi.mocked(gerarAbordagemDeFormulario).mock.calls[0]![2] as { leadId: unknown };
    expect(call.leadId).not.toBe(CANDIDATE);
    expect(call.leadId).toBeNull();
    // Preview is no longer read-only (B1): it is saved, and saving is audited.
    // Case A still tests leadId; the audit trail is checked in case C.
    const body = await res.json();
    expect(body.data.salva).toBe(true);
  });

  it("case B: with a contact, leadId is the contact_id", async () => {
    deps.pool.mockReturnValue({
      query: async (sql: string) =>
        sql.includes("from prospecting_candidates")
          ? { rows: [candidateRow(CONTACT)] }
          : { rows: [] },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    expect(vi.mocked(gerarAbordagemDeFormulario)).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ leadId: CONTACT }),
    );
  });

  it("case C: without its own site (empty website, no verdict), derives sem-site and returns 200", async () => {
    const base = candidateRow(null);
    deps.pool.mockReturnValue({
      query: async (sql: string) =>
        sql.includes("from prospecting_candidates")
          ? { rows: [{ ...base, data: { ...base.data, website: null, site: null } }] }
          : { rows: [] },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    expect(vi.mocked(gerarAbordagemDeFormulario)).toHaveBeenCalled();
  });

  it("a campaign WITHOUT an agent uses the organization's DEFAULT agent for preview (and saves that agent)", async () => {
    const savedRows: unknown[][] = [];
    deps.pool.mockReturnValue({
      query: async (sql: string, p?: unknown[]) => {
        if (/update prospecting_candidates/.test(sql)) savedRows.push(p ?? []);
        if (sql.includes("join ai_agents")) return { rows: [{ config: CONFIG }] };
        if (sql.includes("from prospecting_candidates"))
          return { rows: [{ ...candidateRow(null), config: { instruction: "busca nova" } }] };
        return { rows: [] };
      },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    const call = vi.mocked(gerarAbordagemDeFormulario).mock.calls.at(-1)![2] as { agentId: string };
    expect(call.agentId).toBe(CONFIG.agent_id);
    expect((JSON.parse(String(savedRows[0]![3])) as { agente_id: string }).agente_id).toBe(CONFIG.agent_id);
  });

  it("a campaign WITHOUT an agent and with NO organization default returns 422 requesting an agent", async () => {
    deps.pool.mockReturnValue({
      query: async (sql: string) =>
        sql.includes("from prospecting_candidates")
          ? { rows: [{ ...candidateRow(null), config: null }] }
          : { rows: [] },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(422);
  });

  it("case D: with a website but no verdict, still returns 409 (preview requires the audit verdict)", async () => {
    const base = candidateRow(null);
    deps.pool.mockReturnValue({
      query: async (sql: string) =>
        sql.includes("from prospecting_candidates")
          ? { rows: [{ ...base, data: { ...base.data, site: null } }] }
          : { rows: [] },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(409);
    expect(vi.mocked(gerarAbordagemDeFormulario)).not.toHaveBeenCalled();
  });

  it("case C: saves the preview on the candidate and audits prospecting.preview_saved", async () => {
    const sqls: string[] = [];
    deps.pool.mockReturnValue({
      query: async (sql: string) => {
        sqls.push(sql);
        return sql.includes("from prospecting_candidates")
          ? { rows: [candidateRow(null)] }
          : { rows: [] };
      },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.salva).toBe(true);
    expect(body.data.mensagem).toBe("Olá! Vi o site de vocês.");
    const update = sqls.find((s) => /update prospecting_candidates/.test(s));
    expect(update, "a prévia precisa ser GRAVADA, não só devolvida").toBeTruthy();
    expect(update).toMatch(/organization_id\s*=\s*\$\d/);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "prospecting.preview_saved" }),
    );
    // The same strategy shown in the UI is passed to the agent (paired with sending).
    const call = vi.mocked(gerarAbordagemDeFormulario).mock.calls[0]![2] as {
      instrucao: string;
      dados: Record<string, string>;
    };
    expect(call.instrucao).toContain("Outreach strategy defined for this lead (follow the angle):");
    expect(call.instrucao).toContain("Scenario: Site ok");
  });

  it("preview generates FROM SCRATCH: even with a valid saved preview, does not send the draft and saves the agent", async () => {
    const params: unknown[][] = [];
    deps.pool.mockReturnValue({
      query: async (sql: string, p?: unknown[]) => {
        if (/update prospecting_candidates/.test(sql)) params.push(p ?? []);
        if (!sql.includes("from prospecting_candidates")) return { rows: [] };
        const row = candidateRow(null);
        return {
          rows: [
            {
              ...row,
              data: {
                ...row.data,
                previa: {
                  texto: "RASCUNHO-ANTIGO",
                  baseada_em: `${SITE_OK.classe}@${SITE_OK.verificado_em}`,
                  gerada_em: "2026-10-10T00:00:00.000Z",
                  agente_id: "11111111-1111-4111-8111-111111111111",
                },
              },
            },
          ],
        };
      },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    const call = vi.mocked(gerarAbordagemDeFormulario).mock.calls.at(-1)![2] as {
      dados: Record<string, string>;
    };
    expect(call.dados["Rascunho de abordagem"]).toBeUndefined();
    const saved = JSON.parse(String(params[0]![3])) as { agente_id: string };
    expect(saved.agente_id).toBe(CONFIG.agent_id);
  });

  it("case G: a save failure is FAIL-OPEN — returns preview with salva:false and logs without the text", async () => {
    const sqls: string[] = [];
    deps.pool.mockReturnValue({
      query: async (sql: string) => {
        sqls.push(sql);
        if (sql.includes("from prospecting_candidates")) return { rows: [candidateRow(null)] };
        if (/update prospecting_candidates/.test(sql)) throw new Error("db down");
        return { rows: [] };
      },
    });
    const res = await POST(sessionPreview(CANDIDATE));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.salva).toBe(false);
    expect(body.data.mensagem, "a prévia não some porque a gravação falhou").toBe(
      "Olá! Vi o site de vocês.",
    );
    // No effective mutation means no audit trail.
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
    // Logs must NOT contain message text (LGPD: customer content).
    expect(deps.warn).toHaveBeenCalled();
    expect(JSON.stringify(deps.warn.mock.calls)).not.toContain("Olá! Vi o site de vocês.");
  });
});

describe("GET /api/v1/prospecting: configured follows the provider (#2942)", () => {
  function poolWith(savedKey: boolean, settings: unknown) {
    return {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("from prospecting_settings"))
          return { rows: savedKey ? [{ organization_id: ID }] : [] };
        if (sql.includes("from organizations")) return { rows: [{ settings, locale: null }] };
        return { rows: [] };
      }),
    };
  }
  async function configured() {
    const res = await GET(
      new NextRequest("http://localhost/api/v1/prospecting", {
        headers: { authorization: "Bearer dsk_abc" },
      }),
    );
    expect(res.status).toBe(200);
    return ((await res.json()) as { data: { configured: boolean } }).data.configured;
  }

  it("local-http without a saved key: configured=true (the URL belongs to the installation)", async () => {
    deps.pool.mockReturnValue(poolWith(false, { prospecting: { provider: "local-http" } }));
    expect(await configured()).toBe(true);
  });

  it("Apify (not selected) without a saved key: configured=false, as before", async () => {
    deps.pool.mockReturnValue(poolWith(false, {}));
    expect(await configured()).toBe(false);
  });

  it("Apify with a saved key: configured=true", async () => {
    deps.pool.mockReturnValue(poolWith(true, {}));
    expect(await configured()).toBe(true);
  });

  it("an unknown selection without a key: configured=false and the list returns 200", async () => {
    deps.pool.mockReturnValue(poolWith(false, { prospecting: { provider: "nao-existe" } }));
    expect(await configured()).toBe(false);
  });
});

describe("POST /api/v1/prospecting completar_fichas (admin session)", () => {
  const ORG = "99999999-9999-4999-8999-999999999999";
  const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
  const WITH_LINKS = { website: "https://clinica.test/", socials: ["https://instagram.com/clinica"] };
  const SO_SITE = { website: "https://ja.test/" };

  type Call = { text: string; params: unknown[] };

  function completionDatabase(
    candidates: { contact_id: string; data: object }[],
    needCompletion: Set<string>,
  ): Call[] {
    const calls: Call[] = [];
    const db = {
      query: vi.fn(async (text: string, params: unknown[] = []) => {
        calls.push({ text, params });
        if (text.includes("from prospecting_candidates"))
          return { rows: candidates, rowCount: candidates.length };
        if (text.includes("update public.contacts"))
          return { rows: [], rowCount: needCompletion.has(params[1] as string) ? 1 : 0 };
        if (text.includes("select 1 from public.contacts"))
          return {
            rows: needCompletion.has(params[1] as string) ? [{ "?column?": 1 }] : [],
            rowCount: 0,
          };
        return { rows: [], rowCount: 0 };
      }),
    };
    vi.mocked(withProspectingLock).mockImplementation(
      (async (_pool: unknown, _org: unknown, fn: (d: unknown) => Promise<unknown>) =>
        fn(db)) as never,
    );
    return calls;
  }

  function complete(body: Record<string, unknown> = {}) {
    return new NextRequest("http://localhost/api/v1/prospecting", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "completar_fichas", id: CAMPAIGN, ...body }),
    });
  }

  beforeEach(() => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u-1", idioma: "pt" },
      org: { orgId: ORG },
    } as never);
  });

  it("accepts an admin session and returns the counts", async () => {
    completionDatabase(
      [
        { contact_id: "contato-1", data: WITH_LINKS },
        { contact_id: "contato-2", data: SO_SITE },
        { contact_id: "contato-3", data: {} },
      ],
      new Set(["contato-1"]),
    );
    const res = await POST(complete());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown };
    expect(body.data).toEqual({ completadas: 1, ja_completas: 1, sem_links: 1, faltam: 0 });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "prospecting.changed",
        organizationId: ORG,
        resourceId: CAMPAIGN,
        metadata: { operation: "completar_fichas", completadas: 1, ja_completas: 1, sem_links: 1 },
      }),
    );
  });

  it("the audit trail contains no addresses", async () => {
    completionDatabase([{ contact_id: "contato-1", data: WITH_LINKS }], new Set(["contato-1"]));
    await POST(complete());
    const auditTrail = JSON.stringify(vi.mocked(audit).mock.calls[0]![0]);
    expect(auditTrail).not.toContain("https://");
    expect(auditTrail).not.toContain("instagram.com");
  });

  it("with 101 contacts needing updates, saves 100 and returns faltam=1", async () => {
    const candidates = Array.from({ length: 101 }, (_, i) => ({
      contact_id: `contato-${i}`,
      data: SO_SITE,
    }));
    const calls = completionDatabase(
      candidates,
      new Set(candidates.map((c) => c.contact_id)),
    );
    const res = await POST(complete());
    const body = (await res.json()) as { data: unknown };
    expect(body.data).toEqual({ completadas: 100, ja_completas: 0, sem_links: 0, faltam: 1 });
    expect(calls.filter((c) => c.text.includes("update public.contacts"))).toHaveLength(100);
  });

  it("every contact read and write filters by organization_id from the session", async () => {
    const candidates = Array.from({ length: 101 }, (_, i) => ({
      contact_id: `contato-${i}`,
      data: SO_SITE,
    }));
    const calls = completionDatabase(
      candidates,
      new Set(candidates.map((c) => c.contact_id)),
    );
    await POST(complete());
    const contacts = calls.filter(
      (c) => c.text.includes("public.contacts") || c.text.includes("prospecting_candidates"),
    );
    expect(contacts.length).toBeGreaterThan(100);
    for (const c of contacts) {
      expect(c.text).toContain("organization_id");
      expect(c.params[0]).toBe(ORG);
    }
    const list = calls.find((c) => c.text.includes("from prospecting_candidates"));
    expect(list?.params).toEqual([ORG, CAMPAIGN]);
  });

  it("organization_id in the body is rejected with 422 and does not touch the database", async () => {
    const calls = completionDatabase([], new Set());
    const res = await POST(complete({ organization_id: "outra-org" }));
    expect(res.status).toBe(422);
    expect(calls).toHaveLength(0);
  });
});

describe("POST /api/v1/prospecting archive/unarchive with a session", () => {
  const ORG = "99999999-9999-4999-8999-999999999999";
  const CAMPAIGN = "22222222-2222-4222-8222-222222222222";

  function request(action: "arquivar" | "desarquivar") {
    return new NextRequest("http://localhost/api/v1/prospecting", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, id: CAMPAIGN }),
    });
  }

  beforeEach(() => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u-1", idioma: "pt" },
      org: { orgId: ORG },
    } as never);
  });

  it("archiving calls the store with the SESSION organization and audits it", async () => {
    deps.arquivar.mockResolvedValue({
      arquivada: true,
      ja_estava: false,
      status: "paused",
      arquivada_em: "2026-11-11T12:00:00.000Z",
    });
    const res = await POST(request("arquivar"));
    expect(res.status).toBe(200);
    expect(deps.arquivar).toHaveBeenCalledWith(deps.pool(), ORG, CAMPAIGN);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "prospecting.changed",
        organizationId: ORG,
        resourceId: CAMPAIGN,
        metadata: expect.objectContaining({ operation: "arquivar", ja_estava: false }),
      }),
    );
  });

  it("unarchiving returns the campaign to the list (arquivada:false)", async () => {
    deps.desarquivar.mockResolvedValue({
      arquivada: false,
      ja_estava: false,
      status: "paused",
      arquivada_em: null,
    });
    const res = await POST(request("desarquivar"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { arquivada: boolean } };
    expect(body.data.arquivada).toBe(false);
    expect(deps.desarquivar).toHaveBeenCalledWith(deps.pool(), ORG, CAMPAIGN);
  });

  it("a campaign from another organization returns the store's 404, not 500", async () => {
    deps.arquivar.mockRejectedValue(new ProspectingError("Campaign not found.", 404));
    const res = await POST(request("arquivar"));
    expect(res.status).toBe(404);
  });
});
