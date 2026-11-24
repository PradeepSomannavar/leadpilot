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

/** What `baseline.sql` seeds for openai — the "already existing" catalog. */
const CATALOGO_SEMEADO = ["gpt-5.4-mini"];
const USER_ID = "11111111-1111-4111-8111-111111111111";

/** What already lives in `settings` and can't disappear when the default is written. */
const EXISTING_SETTINGS = {
  branding: { app_name: "THOTH CRM", accent_hex: "#506d48" },
  security: { mfa_required: false },
  llm: { provider: "anthropic", default_model: "claude-sonnet-5" },
};

interface DatabaseState {
  atualizacao: Record<string, unknown> | null;
  catalogo: string[];
}

function stubDatabase(state: DatabaseState) {
  return {
    from(table: string) {
      if (table === "organizations") {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          update(payload: Record<string, unknown>) {
            state.atualizacao = payload;
            return this;
          },
          maybeSingle() {
            return Promise.resolve({
              data: state.atualizacao
                ? { settings: state.atualizacao.settings }
                : { settings: EXISTING_SETTINGS },
              error: null,
            });
          },
        };
      }
      if (table === "ai_models") {
        const filters: Record<string, string> = {};
        return {
          select() {
            return this;
          },
          eq(column: string, value: string) {
            filters[column] = value;
            return this;
          },
          limit() {
            return this;
          },
          maybeSingle() {
            const target = filters.model_id;
            const found =
              target === undefined ? state.catalogo[0] : state.catalogo.find((m) => m === target);
            return Promise.resolve({
              data: found === undefined ? null : { model_id: found },
              error: null,
            });
          },
        };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };
}

function authorizedAsAdmin() {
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

function request(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/providers", {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

describe("PATCH /api/v1/ai/providers — organization default", () => {
  let state: DatabaseState;
  let sessionState: DatabaseState;

  beforeEach(() => {
    vi.clearAllMocks();
    state = { atualizacao: null, catalogo: CATALOGO_SEMEADO };
    sessionState = { atualizacao: null, catalogo: CATALOGO_SEMEADO };
    vi.mocked(requireSupportWrite).mockResolvedValue(null);
    vi.mocked(createClient).mockResolvedValue(
      stubDatabase(sessionState) as unknown as Awaited<ReturnType<typeof createClient>>,
    );
    // SEPARATE double on purpose: it's `state` (the admin's) that the assertions
    // read, so a write through the session client shows up as absence.
    vi.mocked(createAdminClient).mockReturnValue(
      stubDatabase(state) as unknown as ReturnType<typeof createAdminClient>,
    );
    authorizedAsAdmin();
  });

  it("writes the default WITHOUT deleting the other settings keys", async () => {
    const { PATCH } = await import("./route");
    const res = await PATCH(request({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(res.status).toBe(200);

    const settings = (state.atualizacao?.settings ?? {}) as Record<string, unknown>;
    // What changed:
    expect(settings.llm).toEqual({ provider: "openai", default_model: "gpt-5.4-mini" });
    // What COULDN'T be touched:
    expect(settings.branding).toEqual(EXISTING_SETTINGS.branding);
    expect(settings.security).toEqual(EXISTING_SETTINGS.security);
  });

  it("writes through the ADMIN CLIENT, not the session one", async () => {
    // The RLS of `organizations` only lets platform admins write: through the session
    // client this would match zero rows and PostgREST would return success.
    const { PATCH } = await import("./route");
    await PATCH(request({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(state.atualizacao, "o cliente admin não gravou").not.toBeNull();
    expect(
      sessionState.atualizacao,
      "o cliente de SESSÃO gravou — com a RLS real isto casaria zero linhas e " +
        "voltaria como sucesso, com a tela dizendo 'salvo'",
    ).toBeNull();
  });

  it("refuses a provider this installation doesn't support", async () => {
    const { PATCH } = await import("./route");
    const res = await PATCH(request({ provider: "foobar", default_model: "qualquer" }));

    expect(res.status).toBe(422);
    expect(state.atualizacao).toBeNull();
  });

  it("refuses a model that isn't in the provider's catalog", async () => {
    sessionState.catalogo = ["gpt-5.4-mini"];
    const { PATCH } = await import("./route");
    const res = await PATCH(request({ provider: "openai", default_model: "modelo-que-nao-existe" }));

    expect(res.status).toBe(404);
    expect(state.atualizacao).toBeNull();
  });

  it("writes — with a warning — when the provider's catalog hasn't synced yet", async () => {
    sessionState.catalogo = [];
    const model = "meta-llama/llama-3.3-70b-instruct";
    const { PATCH } = await import("./route");
    const res = await PATCH(request({ provider: "openrouter", default_model: model }));

    expect(res.status).toBe(200);

    const settings = (state.atualizacao?.settings ?? {}) as Record<string, unknown>;
    expect(settings.llm).toEqual({ provider: "openrouter", default_model: model });

    const json = (await res.json()) as { data: { avisos: string[] } };
    expect(json.data.avisos).toHaveLength(1);
    expect(json.data.avisos[0]).toContain("openrouter");
    expect(json.data.avisos[0]).toContain(model);
  });

  it("doesn't warn when the model is in the provider's catalog", async () => {
    // The warning can't become noise in a healthy installation: with the catalog
    // synced, writing a known model yields no warning at all.
    const { PATCH } = await import("./route");
    const res = await PATCH(request({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { avisos: string[] } };
    expect(json.data.avisos).toEqual([]);
  });

  it("requires the admin role — swapping the default changes every inherited point", async () => {
    const { PATCH } = await import("./route");
    await PATCH(request({ provider: "openai", default_model: "gpt-5.4-mini" }));

    expect(vi.mocked(requireRole)).toHaveBeenCalledWith(
      "admin",
      expect.objectContaining({ resource: "ai_providers" }),
    );
  });
});
