import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";

/** O que o `baseline.sql` semeia para openai — o catálogo "já existente". */
const CATALOGO_SEMEADO = ["gpt-5.4-mini"];
const USER_ID = "11111111-1111-4111-8111-111111111111";

/** O que já vive em `settings` e não pode sumir quando o padrão é gravado. */
const SETTINGS_EXISTENTES = {
  branding: { app_name: "THOTH CRM", accent_hex: "#506d48" },
  security: { mfa_required: false },
  llm: { provider: "anthropic", default_model: "claude-sonnet-5" },
};

interface EstadoDoBanco {
  atualizacao: Record<string, unknown> | null;
  catalogo: string[];
}

function stubDoBanco(estado: EstadoDoBanco) {
  return {
    from(tabela: string) {
      if (tabela === "organizations") {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          update(payload: Record<string, unknown>) {
            estado.atualizacao = payload;
            return this;
          },
          maybeSingle() {
            return Promise.resolve({
              data: estado.atualizacao
                ? { settings: estado.atualizacao.settings }
                : { settings: SETTINGS_EXISTENTES },
              error: null,
            });
          },
        };
      }
      if (tabela === "ai_models") {
        const filtros: Record<string, string> = {};
        return {
          select() {
            return this;
          },
          eq(coluna: string, valor: string) {
            filtros[coluna] = valor;
            return this;
          },
          limit() {
            return this;
          },
          maybeSingle() {
            const alvo = filtros.model_id;
            const achado =
              alvo === undefined ? estado.catalogo[0] : estado.catalogo.find((m) => m === alvo);
            return Promise.resolve({
              data: achado === undefined ? null : { model_id: achado },
              error: null,
            });
          },
        };
      }
      throw new Error(`tabela inesperada: ${tabela}`);
    },
  };
}

function autorizadoComoAdmin() {
  const user: AuthUser = {
    id: USER_ID,
    email: "dono@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
  } as AuthUser;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
}

function requisicao(corpo: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/providers", {
    method: "PATCH",
    body: JSON.stringify(corpo),
    headers: { "content-type": "application/json" },
  });
}

describe("PATCH /api/v1/ai/providers — padrão da organização", () => {
  let estado: EstadoDoBanco;
  let estadoDeSessao: EstadoDoBanco;

  beforeEach(() => {
    vi.clearAllMocks();
    estado = { atualizacao: null, catalogo: CATALOGO_SEMEADO };
    estadoDeSessao = { atualizacao: null, catalogo: CATALOGO_SEMEADO };
    vi.mocked(requireSupportWrite).mockResolvedValue(null);
    vi.mocked(createClient).mockResolvedValue(
      stubDoBanco(estadoDeSessao) as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    // Dublê SEPARADO de propósito: é `estado` (o do admin) que as asserções
    // leem, então uma escrita pelo cliente de sessão aparece como ausência.
    vi.mocked(createAdminClient).mockReturnValue(
      stubDoBanco(estado) as unknown as ReturnType<typeof createAdminClient>,
    );
    autorizadoComoAdmin();
  });

  it("grava o padrão SEM apagar as outras chaves de settings", async () => {
    const { PATCH } = await import("./route");
    const res = await PATCH(requisicao({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(res.status).toBe(200);

    const settings = (estado.atualizacao?.settings ?? {}) as Record<string, unknown>;
    // O que mudou:
    expect(settings.llm).toEqual({ provider: "openai", default_model: "gpt-5.4-mini" });
    // O que NÃO podia ser tocado:
    expect(settings.branding).toEqual(SETTINGS_EXISTENTES.branding);
    expect(settings.security).toEqual(SETTINGS_EXISTENTES.security);
  });

  it("escreve pelo CLIENTE ADMIN, não pelo de sessão", async () => {
    // A RLS de `organizations` só deixa escrever platform admin: pelo cliente
    // de sessão isto casaria zero linhas e o PostgREST devolveria sucesso.
    const { PATCH } = await import("./route");
    await PATCH(requisicao({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(estado.atualizacao, "o cliente admin não gravou").not.toBeNull();
    expect(
      estadoDeSessao.atualizacao,
      "o cliente de SESSÃO gravou — com a RLS real isto casaria zero linhas e " +
        "voltaria como sucesso, com a tela dizendo 'salvo'",
    ).toBeNull();
  });

  it("recusa provedor que esta instalação não suporta", async () => {
    const { PATCH } = await import("./route");
    const res = await PATCH(requisicao({ provider: "foobar", default_model: "qualquer" }));

    expect(res.status).toBe(422);
    expect(estado.atualizacao).toBeNull();
  });

  it("recusa modelo que não está no catálogo do provedor", async () => {
    estadoDeSessao.catalogo = ["gpt-5.4-mini"];
    const { PATCH } = await import("./route");
    const res = await PATCH(requisicao({ provider: "openai", default_model: "modelo-que-nao-existe" }));

    expect(res.status).toBe(404);
    expect(estado.atualizacao).toBeNull();
  });

  it("grava — com aviso — quando o catálogo do provedor ainda não sincronizou", async () => {
    estadoDeSessao.catalogo = [];
    const modelo = "meta-llama/llama-3.3-70b-instruct";
    const { PATCH } = await import("./route");
    const res = await PATCH(requisicao({ provider: "openrouter", default_model: modelo }));

    expect(res.status).toBe(200);

    const settings = (estado.atualizacao?.settings ?? {}) as Record<string, unknown>;
    expect(settings.llm).toEqual({ provider: "openrouter", default_model: modelo });

    const json = (await res.json()) as { data: { avisos: string[] } };
    expect(json.data.avisos).toHaveLength(1);
    expect(json.data.avisos[0]).toContain("openrouter");
    expect(json.data.avisos[0]).toContain(modelo);
  });

  it("não avisa quando o modelo está no catálogo do provedor", async () => {
    // O aviso não pode virar ruído na instalação sadia: com o catálogo
    // sincronizado, gravar um modelo conhecido não rende aviso nenhum.
    const { PATCH } = await import("./route");
    const res = await PATCH(requisicao({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { avisos: string[] } };
    expect(json.data.avisos).toEqual([]);
  });

  it("exige papel admin — a troca do padrão muda todo ponto herdado", async () => {
    const { PATCH } = await import("./route");
    await PATCH(requisicao({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(vi.mocked(requireRole)).toHaveBeenCalledWith(
      "admin",
      expect.objectContaining({ resource: "ai_providers" }),
    );
  });
});
