import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { enviarAvisoDeTeste } from "@/lib/escalacao/aviso-de-teste";
import { fail } from "@/lib/api/wrappers";
import { lerEstadoDaTelaDeAviso } from "@/lib/escalacao/tela-do-aviso";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/escalacao/tela-do-aviso", () => ({ lerEstadoDaTelaDeAviso: vi.fn() }));
vi.mock("@/lib/escalacao/aviso-de-teste", () => ({ enviarAvisoDeTeste: vi.fn() }));
vi.mock("@/lib/escalacao/aviso-ao-suporte.handler", () => ({
  criarTransporteDoAviso: vi.fn(async () => ({})),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  createChannelPacing: vi.fn(async () => ({})),
}));

const { GET, PUT } = await import("@/app/api/v1/ai/cases/alerta/route");
const { POST: TESTE } = await import("@/app/api/v1/ai/cases/alerta/teste/route");

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const CHANNEL = "33333333-3333-4333-8333-333333333333";
const PHONE = "+5531998966398";

const STATE_EMPTY = {
  config: null,
  conexoes: [],
  avisos: [],
  pode_ligar: false,
  entregas: [],
  laco: {
    comAviso: { casos: 0, respondidos: 0, medianaMinutos: null },
    semAviso: { casos: 0, respondidos: 0, medianaMinutos: null },
    medianaAteOAvisoMinutos: null,
  },
};

function session(role: Role = "admin") {
  const user: AuthUser = {
    id: USER,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) => {
    if (ROLE_RANK[role] >= ROLE_RANK[min]) {
      return { ok: true, user, org: { orgId: ORG, name: "Org", role } };
    }
    return { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) };
  });
}


function customerOfSession(opts: {
  rpc?: { data?: unknown; error?: { message: string } | null };
  config?: {
    channel_session_id: string | null;
    telefone_destino: string;
    resposta_whatsapp_habilitada?: boolean;
  } | null;
  erroDaConfig?: { message: string } | null;
}) {
  const rpc = vi.fn(async () => opts.rpc ?? { data: {}, error: null });
  const from = vi.fn(() => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) c[m] = () => c;
    c.maybeSingle = async () => ({
      data: opts.config ?? null,
      error: opts.erroDaConfig ?? null,
    });
    return c;
  });
  vi.mocked(createClient).mockResolvedValue({ rpc, from } as never);
  return { rpc, from };
}

function put(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/cases/alerta", {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const BODY_OK = {
  channel_session_id: CHANNEL,
  telefone: PHONE,
  rotulo: "Ana's on-call shift",
  ligado: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  session();
  vi.mocked(lerEstadoDaTelaDeAviso).mockResolvedValue(STATE_EMPTY as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, limit: 3, count: 1 } as never);
});

describe("GET — the state of the screen", () => {
  it("requires admin", async () => {
    session("manager");
    const r = await GET(new NextRequest("http://localhost/api/v1/ai/cases/alerta"));
    expect(r.status).toBe(403);
    expect(lerEstadoDaTelaDeAviso).not.toHaveBeenCalled();
  });

  it("returns the entire state in a single query", async () => {
    customerOfSession({});
    const r = await GET(new NextRequest("http://localhost/api/v1/ai/cases/alerta"));
    expect(r.status).toBe(200);
    const bodyLocal = (await r.json()) as { data: typeof STATE_EMPTY };
    expect(Object.keys(bodyLocal.data).sort()).toEqual([
      "avisos",
      "conexoes",
      "config",
      "entregas",
      "laco",
      "pode_ligar",
    ]);
  });
});

describe("PUT — save the configuration", () => {
  it("requires admin", async () => {
    session("manager");
    expect((await PUT(put(BODY_OK))).status).toBe(403);
  });

  it("refuses invalid body before touching the bench", async () => {
    const { rpc } = customerOfSession({});
    const r = await PUT(put({ ...BODY_OK, telefone: "31998966398" }));
    expect(r.status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("calls RPC from the SESSION client — it reads `auth.uid()`", async () => {
    const { rpc } = customerOfSession({});
    await PUT(put(BODY_OK));
    expect(rpc).toHaveBeenCalledWith(
      "fn_definir_aviso_de_caso",
      expect.objectContaining({
        p_org: ORG,
        p_channel: CHANNEL,
        p_telefone: PHONE,
        p_ligado: true,
        p_confirma_contato: false,
        p_resposta_whatsapp_habilitada: false,
      }),
    );
  });

  it("key `whatsapp` ABSENT passes through the body intact (#3935)", async () => {
    const MEMBER = "44444444-4444-4444-8444-444444444444";
    const { rpc } = customerOfSession({});
    await PUT(
      put({
        ...BODY_OK,
        destino_modo: "responsavel",
        responsaveis: [{ user_id: MEMBER }],
      }),
    );

    const params = rpc.mock.calls[0] as unknown as [string, { p_responsaveis: unknown }];
    expect(params[1].p_responsaveis).toEqual([{ user_id: MEMBER }]);


    const audited = vi.mocked(audit).mock.calls.at(-1)![0] as { metadata: Record<string, unknown> };
    expect(audited.metadata.membros_com_whatsapp).toBe(0);

    const second = customerOfSession({});
    await PUT(
      put({
        ...BODY_OK,
        destino_modo: "responsavel",
        responsaveis: [{ user_id: MEMBER, whatsapp: null }],
      }),
    );
    const params2 = second.rpc.mock.calls[0] as unknown as [string, { p_responsaveis: unknown }];
    expect(params2[1].p_responsaveis).toEqual([{ user_id: MEMBER, whatsapp: null }]);
  });

  it("the audit takes the MASKED number, and never the entire phone", async () => {
    customerOfSession({ rpc: { data: { trocou_numero: true, antes_ligado: false }, error: null } });
    await PUT(put(BODY_OK));

    const entry = vi.mocked(audit).mock.calls[0]![0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(entry.action).toBe("ai.case_alert_settings_changed");
    expect(entry.metadata.destino_mascarado).toBe("••••6398");
    expect(entry.metadata).toMatchObject({ trocou_numero: true, antes_ligado: false, depois_ligado: true });


    expect(JSON.stringify(entry.metadata)).not.toContain("998966398");
  });

  it("the audit says WHICH rule authorized the target (#3900)", async () => {
    const read = () =>
      (vi.mocked(audit).mock.calls[0]![0] as { metadata: Record<string, unknown> }).metadata;

    customerOfSession({
      rpc: { data: { trocou_numero: true, antes_ligado: true, destino_e_de_membro: true }, error: null },
    });
    await PUT(put(BODY_OK));
    expect(read().autorizacao_do_destino).toBe("membro_da_equipe");

    vi.mocked(audit).mockClear();
    customerOfSession({
      rpc: { data: { trocou_numero: true, antes_ligado: true, destino_e_de_membro: false }, error: null },
    });
    await PUT(put({ ...BODY_OK, confirma_contato: true }));
    expect(read().autorizacao_do_destino).toBe("confirmacao_explicita");
  });

  it("the number that already belongs to a customer becomes a QUESTION, with its own code", async () => {
    customerOfSession({ rpc: { error: { message: "aviso_de_caso_numero_de_cliente" } } });
    const r = await PUT(put(BODY_OK));
    expect(r.status).toBe(422);
    const bodyLocal = (await r.json()) as { error: { code: string; message: string } };
    expect(bodyLocal.error.code).toBe("aviso_numero_de_cliente");
    expect(bodyLocal.error.message).toContain("If you continue, their messages stop reaching the CRM.");

    expect(audit).not.toHaveBeenCalled();
  });

  it("confirmed, the same body passes with `p_confirma_contato`", async () => {
    const { rpc } = customerOfSession({});
    await PUT(put({ ...BODY_OK, confirma_contato: true }));
    expect(rpc).toHaveBeenCalledWith(
      "fn_definir_aviso_de_caso",
      expect.objectContaining({ p_confirma_contato: true }),
    );
  });

  it("each RPC exception has its own code and status", async () => {
    const cases = [
      ["aviso_de_caso_forbidden", 403, "forbidden_role"],
      ["aviso_de_caso_mfa_required", 403, "mfa_required"],
      ["aviso_de_caso_telefone_invalido", 422, "validation_failed"],
      ["aviso_de_caso_canal_invalido", 422, "aviso_canal_invalido"],
      ["aviso_de_caso_numero_da_propria_org", 422, "aviso_numero_da_propria_org"],
    ] as const;
    for (const [exception, status, code] of cases) {
      vi.clearAllMocks();
      session();
      customerOfSession({ rpc: { error: { message: `erro: ${exception}` } } });
      const r = await PUT(put(BODY_OK));
      expect(r.status, exception).toBe(status);
      expect(((await r.json()) as { error: { code: string } }).error.code, exception).toBe(code);
    }
  });

  it("unknown exception becomes generic 500 — never the raw Postgres text", async () => {
    customerOfSession({ rpc: { error: { message: 'relation "x" does not exist' } } });
    const r = await PUT(put(BODY_OK));
    expect(r.status).toBe(500);
    const bodyLocal = (await r.json()) as { error: { message: string } };
    expect(bodyLocal.error.message).not.toContain("relation");
  });
});

describe("POST /test — the button that really sends", () => {
  const req = () => new NextRequest("http://localhost/api/v1/ai/cases/alerta/teste", { method: "POST" });

  it("requires admin", async () => {
    session("manager");
    expect((await TESTE(req())).status).toBe(403);
    expect(enviarAvisoDeTeste).not.toHaveBeenCalled();
  });

  it("has OWN bucket — five conferences consume a quarter of the number's day", async () => {
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false, limit: 3, count: 4 } as never);
    customerOfSession({ config: { channel_session_id: CHANNEL, telefone_destino: PHONE } });
    const r = await TESTE(req());
    expect(r.status).toBe(429);
    expect(r.headers.get("Retry-After")).toBe("3600");
    expect(vi.mocked(checkRateLimit).mock.calls[0]![0]).toBe(`aviso-teste:${ORG}`);
    expect(enviarAvisoDeTeste).not.toHaveBeenCalled();
  });

  it("without configuration SAVE does not send anything, and says what is missing", async () => {
    customerOfSession({ config: null });
    const r = await TESTE(req());
    expect(r.status).toBe(422);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("aviso_nao_configurado");
    expect(enviarAvisoDeTeste).not.toHaveBeenCalled();
  });

  it("uses the SAVED configuration, not a client body", async () => {
    customerOfSession({
      config: { channel_session_id: CHANNEL, telefone_destino: PHONE, resposta_whatsapp_habilitada: true },
    });
    vi.mocked(enviarAvisoDeTeste).mockResolvedValue({
      enviado: true,
      destinoMascarado: "••••6398",
      externalId: null,
    });
    await TESTE(req());
    expect(vi.mocked(enviarAvisoDeTeste).mock.calls[0]![1]).toEqual({
      organizationId: ORG,
      channelSessionId: CHANNEL,
      telefone: PHONE,
      respostaWhatsappHabilitada: true,
    });
  });

  it("the refusal returns 200 with the reason — it is the answer that the button asked for", async () => {
    customerOfSession({ config: { channel_session_id: CHANNEL, telefone_destino: PHONE } });
    vi.mocked(enviarAvisoDeTeste).mockResolvedValue({
      enviado: false,
      codigo: "teto_diario_do_numero",
    });
    const r = await TESTE(req());


    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: { codigo: string } }).data.codigo).toBe(
      "teto_diario_do_numero",
    );
  });

  it("audits BOTH outcomes, with the number masked and the reason", async () => {
    customerOfSession({ config: { channel_session_id: CHANNEL, telefone_destino: PHONE } });
    vi.mocked(enviarAvisoDeTeste).mockResolvedValue({ enviado: false, codigo: "canal_desconectado" });
    await TESTE(req());
    const entry = vi.mocked(audit).mock.calls[0]![0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(entry.action).toBe("ai.case_alert_test_sent");
    expect(entry.metadata).toMatchObject({
      destino_mascarado: "••••6398",
      enviado: false,
      motivo: "canal_desconectado",
    });
    expect(JSON.stringify(entry.metadata)).not.toContain("998966398");
  });
});
