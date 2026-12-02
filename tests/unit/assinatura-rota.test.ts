import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const state: { settings: Record<string, unknown>; erroDeLeitura: boolean; updates: unknown[] } = {
  settings: {},
  erroDeLeitura: false,
  updates: [],
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            state.erroDeLeitura
              ? { data: null, error: { message: "falhou" } }
              : { data: { settings: state.settings }, error: null },
        }),
      }),
      update: (patch: { settings: Record<string, unknown> }) => ({
        eq: async () => {
          state.updates.push(patch);
          state.settings = patch.settings;
          return { error: null };
        },
      }),
    }),
  }),
}));

const { GET, PATCH } = await import("@/app/api/v1/settings/assinatura/route");

function session(role: Role) {
  const user: AuthUser = {
    id: "22222222-2222-4222-8222-222222222222",
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/v1/settings/assinatura", {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  );

beforeEach(() => {
  state.settings = { routing: { mode: "round_robin" }, campanhas: { x: 1 } };
  state.erroDeLeitura = false;
  state.updates = [];
  vi.mocked(audit).mockClear();
});

describe("/api/v1/settings/signature", () => {
  it("GET without the key returns the default: all off", async () => {
    session("manager");
    const body = await (await GET()).json();
    expect(body.data).toEqual({ humanos: false, ia: false, nome_ia: "Assistente Virtual", por_agente: false });
  });

  it("PATCH records the key WITHOUT erasing the others, and audits", async () => {
    session("manager");
    const res = await patch({ humanos: true, ia: true, nome_ia: "Bia" });
    expect(res.status).toBe(200);
    expect(state.settings).toEqual({
      routing: { mode: "round_robin" },
      campanhas: { x: 1 },
      assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Bia", por_agente: false },
    });
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "settings.message_signature_updated", organizationId: ORG }),
    );
  });

  it("PATCH writes switch `por_agente` (#3310), and GET returns it", async () => {
    session("manager");
    expect((await patch({ humanos: false, ia: true, nome_ia: "Bia", por_agente: true })).status).toBe(200);
    expect(state.settings.assinatura_mensagens).toEqual({ humanos: false, ia: true, nome_ia: "Bia", por_agente: true });
    expect((await (await GET()).json()).data.por_agente).toBe(true);
  });

  it("PATCH without `por_agente` (client before #3310) keeps what is recorded", async () => {
    session("manager");
    state.settings = { assinatura_mensagens: { humanos: true, ia: true, nome_ia: "Bia", por_agente: true } };
    expect((await patch({ humanos: true, ia: true, nome_ia: "Bia 2" })).status).toBe(200);
    expect(state.settings.assinatura_mensagens).toEqual({ humanos: true, ia: true, nome_ia: "Bia 2", por_agente: true });
  });

  it.each([
    ["interruptor como texto", { humanos: true, ia: true, nome_ia: "Bia", por_agente: "true" }],
    ["asterisco", { humanos: true, ia: true, nome_ia: "Bia*" }],
    ["quebra de linha", { humanos: true, ia: true, nome_ia: "Bia\nBot" }],
    ["nome vazio", { humanos: true, ia: true, nome_ia: "   " }],
    ["booleano como texto", { humanos: "true", ia: true, nome_ia: "Bia" }],
  ])("PATCH refuses %s (422) and does not write", async (label, body) => {
    session("manager");
    expect((await patch(body)).status).toBe(422);
    expect(state.updates).toHaveLength(0);
  });

  it("Failed reading does NOT become recording (it would delete the entire settings)", async () => {
    session("manager");
    state.erroDeLeitura = true;
    expect((await patch({ humanos: true, ia: false, nome_ia: "Bia" })).status).toBe(500);
    expect(state.updates).toHaveLength(0);
  });

  it("attendant (agent) does not connect the organization's signature", async () => {
    session("agent");
    expect((await patch({ humanos: true, ia: true, nome_ia: "Bia" })).status).toBe(403);
    expect(state.updates).toHaveLength(0);
  });
});
