import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ORG = "22222222-2222-4222-8222-222222222222";
const AGENT = "44444444-4444-4444-8444-444444444444";
const VERSION = "55555555-5555-4555-8555-555555555555";
const SIGNATURE = "openai-assinatura";

const database = vi.hoisted(() => ({
  modulo: "desligado" as "ligado" | "desligado" | "erro",
  updates: [] as Array<{ tabela: string; payload: unknown }>,
}));

function chainLocal(table: string, date: unknown, unique: unknown) {
  const chain: Record<string, unknown> = {
    maybeSingle: async () => ({ data: unique, error: null }),
    single: async () => ({ data: unique, error: null }),
    update: (payload: unknown) => {
      database.updates.push({ tabela: table, payload });
      return chain;
    },
    then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
      Promise.resolve({ data: date, error: null }).then(ok, error),
  };
  for (const m of ["select", "eq", "in", "is", "not", "order", "limit"]) chain[m] = () => chain;
  return chain;
}

function customerOfService() {
  return {
    from: (table: string) => {
      if (table === "platform_config") {
        if (database.modulo === "erro") throw new Error("banco fora do ar");
        return chainLocal(table, [{ chave: "MODULO_LOGIN_CODEX", valor: database.modulo }], null);
      }
      if (table === "modulos_instalados") return chainLocal(table, [], null);
      if (table === "ai_agent_versions") {
        return chainLocal(table, [], {
          id: VERSION,
          status: "draft",
          agent_id: AGENT,
          organization_id: ORG,
          followup: null,
          provider: SIGNATURE,
        });
      }
      return chainLocal(table, [], null);
    },
  };
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerOfService() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(async () => ({
    ok: true,
    organizationId: ORG,
    actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
    idioma: "pt-BR",
  })),
  tetoDeEscritaDoToken: vi.fn(async () => null),
}));



const onboarding = vi.hoisted(() => ({ guardar: vi.fn(), padrao: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/actions/onboarding/_shared", () => ({
  requireOnboardingCtx: vi.fn(async () => ({ orgId: ORG, userId: "u1", role: "admin" })),
  OnboardingError: class extends Error {},
}));
vi.mock("@/lib/ai/credenciais/guardar", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  guardarCredencial: onboarding.guardar,
}));
vi.mock("@/lib/ai/pontos/padrao-da-organizacao", () => ({
  definirPadraoDeIaDaOrganizacao: onboarding.padrao,
}));

import { codigoDoEscopo, validarEscopoDaVersao } from "@/lib/ai/agents/escopo";
import { PATCH } from "@/app/api/v1/ai/agents/[id]/versions/[vid]/route";
import { salvarChaveDaIa } from "@/app/actions/onboarding/chaveDaIa";

function patchOfVersion(body: unknown) {
  return PATCH(
    new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}/versions/${VERSION}`, {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: AGENT, vid: VERSION }) },
  );
}

function formOfKey(provider: string) {
  const fd = new FormData();
  fd.set("provider", provider);
  fd.set("api_key", "chave-colada-com-mais-de-8");
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  database.updates = [];
  onboarding.guardar.mockResolvedValue({ ok: true, last4: "c0de" });
  onboarding.padrao.mockResolvedValue({ ok: true, provider: SIGNATURE, modelo: "gpt-5.5" });
});

describe.each(["desligado", "erro"] as const)("login_codex module %s", (state) => {
  beforeEach(() => {
    database.modulo = state;
  });

  it("the version ruler refuses the signature, with its own code", async () => {
    const r = await validarEscopoDaVersao(customerOfService() as never, ORG, { provider: SIGNATURE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.campo).toBe("provider");
    expect(codigoDoEscopo(r)).toBe("provedor_desligado");
  });

  it("the version ruler does not touch other providers", async () => {
    const r = await validarEscopoDaVersao(customerOfService() as never, ORG, { provider: "openai" });
    expect(r.ok).toBe(true);
  });

  it("PATCH from draft with signature responds 422 and does not record", async () => {
    const res = await patchOfVersion({ provider: SIGNATURE, model: "gpt-5.5" });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("provedor_desligado");
    expect(body.error.message).toMatch(/ChatGPT subscription/i);
    expect(database.updates).toEqual([]);
  });

  it("onboarding key step refuses signature before recording", async () => {
    const r = await salvarChaveDaIa(formOfKey(SIGNATURE));
    expect(r.ok).toBe(false);
    expect(onboarding.guardar).not.toHaveBeenCalled();
    expect(onboarding.padrao).not.toHaveBeenCalled();
  });
});

describe("login_codex module turned on — same as before", () => {
  beforeEach(() => {
    database.modulo = "ligado";
  });

  it("version ruler accepts signature", async () => {
    const r = await validarEscopoDaVersao(customerOfService() as never, ORG, { provider: SIGNATURE });
    expect(r.ok).toBe(true);
  });

  it("PATCH of the draft with the engraved signature", async () => {
    const res = await patchOfVersion({ provider: SIGNATURE, model: "gpt-5.5" });
    expect(res.status).toBe(200);
    expect(database.updates).toEqual([
      { tabela: "ai_agent_versions", payload: { provider: SIGNATURE, model: "gpt-5.5" } },
    ]);
  });



  it("the onboarding key step returns the core refusal and does not record the pattern", async () => {
    onboarding.guardar.mockResolvedValueOnce({ ok: false, motivo: "assinatura_so_pelo_login" });
    const r = await salvarChaveDaIa(formOfKey(SIGNATURE));
    expect(r).toEqual({ ok: false, erro: expect.stringMatching(/login button in AI › Credentials/) });
    expect(onboarding.padrao).not.toHaveBeenCalled();
  });
});
