import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Destinatarios from "@/lib/notifications/destinatarios-da-mensagem";

const CONV = "33333333-3333-4333-8333-333333333333";
const ORG = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({
  userId: "u-ana",
  role: "agent" as string,
  conversationVisible: true as boolean,
  session: null as { provider: string; social_platform: string | null } | null,
  // The transport-to-network mapping is tested where it lives (lib/channels).
  // Here we only check that both session fields REACH it.
  brand: vi.fn((session?: { provider?: string | null } | null) =>
    session?.provider === "transporte-qualquer" ? "whatsapp" : "unknown",
  ),
  load: vi.fn(),
  adminCreated: vi.fn(),
  org: { data: { settings: {}, locale: "pt-BR" }, error: null } as { data: unknown; error: { message: string } | null },
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: state.userId, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: state.role },
  })),
}));
vi.mock("@/lib/channels/presentation", () => ({ channelBrand: state.brand }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      let columns = "";
      const q = {
        select: (c: string) => {
          columns = c;
          return q;
        },
        eq: () => q,
        // As in PostgREST, return the session only when the query requests it.
        // Otherwise removing the embed from the route would still pass.
        maybeSingle: async () => ({
          data: state.conversationVisible
            ? {
                id: CONV,
                ...(columns.includes("channel_sessions:channel_session_id")
                  ? { channel_sessions: state.session }
                  : {}),
              }
            : null,
          error: null,
        }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    state.adminCreated();
    return {
      from: () => {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => state.org };
        return q;
      },
    };
  },
}));
vi.mock("@/lib/notifications/destinatarios-da-mensagem", async (original) => ({
  ...(await original<typeof Destinatarios>()),
  carregarDestinatariosDaMensagem: (...args: unknown[]) => state.load(...args),
}));

import { GET } from "./route";

async function checkNotification(id = CONV) {
  const res = await GET(new NextRequest(`http://localhost/api/v1/conversations/${id}/aviso-de-mensagem`), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, body: (await res.json()) as { data?: { avisar: boolean; conteudo?: string; canal?: string }; error?: { code: string } } };
}

beforeEach(() => {
  state.userId = "u-ana";
  state.role = "agent";
  state.conversationVisible = true;
  state.session = null;
  state.load.mockReset();
  state.adminCreated.mockReset();
  state.org = { data: { settings: {}, locale: "pt-BR" }, error: null };
});

describe("aviso-de-mensagem", () => {
  it("notifies any member when the conversation is unassigned", async () => {
    state.userId = "u-qualquer";
    state.load.mockResolvedValue({ tipo: "todos" });
    const { status, body } = await checkNotification();
    expect(status).toBe(200);
    expect(body.data).toEqual({ avisar: true, conteudo: "nome", canal: "unknown" });
    // Read the facts from the session's ACTIVE organization for THIS conversation.
    expect(state.load.mock.calls[0]!.slice(1)).toEqual([ORG, CONV]);
  });

  it("notifies the assignee when the conversation is assigned", async () => {
    state.load.mockResolvedValue({ tipo: "restrito", userIds: ["u-ana", "u-admin"] });
    expect((await checkNotification()).body.data).toEqual({ avisar: true, conteudo: "nome", canal: "unknown" });
  });

  it("notifies the admin when the conversation is assigned", async () => {
    state.userId = "u-admin";
    state.role = "admin";
    state.load.mockResolvedValue({ tipo: "restrito", userIds: ["u-ana", "u-admin"] });
    expect((await checkNotification()).body.data).toEqual({ avisar: true, conteudo: "nome", canal: "unknown" });
  });

  it("does NOT notify other agents or non-admin managers when assigned", async () => {
    state.load.mockResolvedValue({ tipo: "restrito", userIds: ["u-bia", "u-admin"] });
    expect((await checkNotification()).body.data).toEqual({ avisar: false, conteudo: "nome", canal: "unknown" });
    state.role = "manager";
    state.userId = "u-gerente";
    expect((await checkNotification()).body.data).toEqual({ avisar: false, conteudo: "nome", canal: "unknown" });
  });

  it("returns 404 for a conversation hidden from the session without a service-role read", async () => {
    state.conversationVisible = false;
    const { status, body } = await checkNotification();
    expect(status).toBe(404);
    expect(body.error?.code).toBe("not_found");
    expect(state.adminCreated).not.toHaveBeenCalled();
    expect(state.load).not.toHaveBeenCalled();
  });

  it("returns 404 for a non-UUID ID", async () => {
    expect((await checkNotification("nao-e-uuid")).status).toBe(404);
  });

  it("returns 500 for a read failure (the client falls back to notifying)", async () => {
    state.load.mockRejectedValue(new Error("boom"));
    expect((await checkNotification()).status).toBe(500);
  });

  it("notifies nobody, not even admins, when AI is in control ('ninguem')", async () => {
    state.load.mockResolvedValue({ tipo: "ninguem" });
    expect((await checkNotification()).body.data?.avisar).toBe(false);
    state.role = "admin";
    state.userId = "u-admin";
    expect((await checkNotification()).body.data?.avisar).toBe(false);
  });

  it("reports what the tray may show according to the company setting", async () => {
    state.load.mockResolvedValue({ tipo: "todos" });
    state.org = { data: { settings: { notificacoes: { conteudo_na_tela_bloqueada: "oculto" } }, locale: "pt-BR" }, error: null };
    expect((await checkNotification()).body.data).toEqual({ avisar: true, conteudo: "oculto", canal: "unknown" });
  });

  it("reports the conversation's network without exposing its transport", async () => {
    state.load.mockResolvedValue({ tipo: "todos" });
    state.session = { provider: "transporte-qualquer", social_platform: "uma-rede" };
    expect((await checkNotification()).body.data?.canal).toBe("whatsapp");
    expect(state.brand).toHaveBeenCalledWith(state.session);
  });

  it("reports channel 'unknown' without stopping the notification when there is no channel session", async () => {
    state.load.mockResolvedValue({ tipo: "todos" });
    expect((await checkNotification()).body.data).toEqual({ avisar: true, conteudo: "nome", canal: "unknown" });
  });

  it("hides content when reading the company setting fails", async () => {
    state.load.mockResolvedValue({ tipo: "todos" });
    state.org = { data: null, error: { message: "fora" } };
    expect((await checkNotification()).body.data).toEqual({ avisar: true, conteudo: "oculto", canal: "unknown" });
  });
});
