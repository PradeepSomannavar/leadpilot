import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  sessao: {} as Record<string, unknown>,
  escritas: [] as string[],
  desfazer: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: vi.fn(),
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: "33333333-3333-4333-8333-333333333333", idioma: "pt-BR", full_name: "Ana", email: "a@x.test" },
    org: { orgId: ORG, role: "admin" },
  })),
}));
vi.mock("@/lib/auth/server", () => ({ isMfaOutstanding: vi.fn(async () => false), loadAuthUser: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/channels/health", () => ({ resolverSaudeDaConexaoRemovida: vi.fn(async () => "sem_mudanca") }));
vi.mock("@/lib/channels/central-de-pausa", () => ({ sincronizarAvisoDePausa: vi.fn(async () => undefined) }));
vi.mock("@/lib/channels/connect", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  desfazerNoProvedor: h.desfazer,
}));


vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from() {
      let op = "select";
      const q = {
        select: () => q,
        eq: () => q,
        update: () => ((op = "update"), q),
        delete: () => ((op = "delete"), q),
        then: (ok: (r: unknown) => unknown) => {
          if (op !== "select") h.escritas.push(`admin:${op}`);
          return Promise.resolve({ count: 0, data: null, error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from() {
      let op = "select";
      const q = {
        select: () => q,
        eq: () => q,
        update: () => ((op = "update"), q),
        delete: () => ((op = "delete"), q),
        maybeSingle: async () => ({ data: h.sessao, error: null }),
        then: (ok: (r: unknown) => unknown) => {
          h.escritas.push(op);
          return Promise.resolve({ data: null, error: null }).then(ok);
        },
      };
      return q;
    },
  }),
}));

import { DELETE } from "@/app/api/v1/channel-sessions/[id]/route";
import { PARTNER_CHANNEL_PROVIDER } from "@/lib/channels/connect";
import { CHANNEL_PROVIDER_META } from "@/lib/channels/capabilities";

async function deleteValue(): Promise<Response> {
  return DELETE(new NextRequest(`https://crm.test/api/v1/channel-sessions/${CHANNEL}`, { method: "DELETE" }), {
    params: Promise.resolve({ id: CHANNEL }),
  });
}

function session(byInstallation: boolean): Record<string, unknown> {
  return {
    id: CHANNEL,
    provider: PARTNER_CHANNEL_PROVIDER,
    waha_session_name: null,
    display_name: "Store",
    phone_number: "+5511999990000",
    meta_phone_number_id: null,
    meta_token_encrypted: null,
    zernio_credencial_da_instalacao: byInstallation,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.escritas = [];
});

describe("channel deletion of the partner provider with the provider off air", () => {
  it("connection by installation: 502 and the line remains, for the new attempt", async () => {
    h.sessao = session(true);
    h.desfazer.mockRejectedValue(new Error("provedor 503"));
    const r = await deleteValue();
    expect(r.status).toBe(502);
    expect(h.escritas).toEqual([]);
  });

  it("CONTROL: with the provider responding, the same connection is deleted — by the service role, the only one that the 9093 trigger leaves", async () => {
    h.sessao = session(true);
    h.desfazer.mockResolvedValue("desfeito");
    const r = await deleteValue();
    expect(r.status).toBe(200);
    expect(h.escritas).toEqual(["admin:delete"]);
  });

  it("own key: the provider's failure does not secure the deletion (the number is the organization's account)", async () => {
    h.sessao = session(false);
    h.desfazer.mockRejectedValue(new Error("provedor 503"));
    const r = await deleteValue();
    expect(r.status).toBe(200);
    expect(h.escritas).toEqual(["delete"]);
  });
});

describe("deletion of the official channel (migration 9104)", () => {
  it("the line with the zero credential is written by the service role, the only one that the trigger allows to record meta_*", async () => {
    h.sessao = { ...session(false), provider: CHANNEL_PROVIDER_META, meta_phone_number_id: "9104-pn" };
    const r = await deleteValue();
    expect(r.status).toBe(200);
    expect(h.escritas).toEqual(["admin:delete"]);
  });
});
