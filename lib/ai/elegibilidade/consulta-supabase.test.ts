import { describe, expect, it, vi } from "vitest";

import { decidirElegibilidadeDaConversaViaSupabase } from "./consulta-supabase";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-08-27T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const TTL = 21 * DAY;

function adminStub(response: { data: unknown; error: { message: string } | null }) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve(response),
  };
  return { from: vi.fn(() => chain) } as never;
}

function row(over: Record<string, unknown> = {}) {
  return {
    bot_silenced_until: null,
    assignee_kind: "ai",
    contacts: { force_human: false, ai_authorized_at: null, phone_number: null },
    channel_sessions: { metadata: {} },
    organizations: { status: "active" },
    ...over,
  };
}

describe("decidirElegibilidadeDaConversaViaSupabase", () => {
  it("an open channel without ai_gate allows even without authorization", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(adminStub({ data: row(), error: null }), {
      organizationId: ORG,
      conversationId: CONV,
      agora: NOW,
      ttlMs: TTL,
    });


    expect(d).toEqual({
      permite: true,
      motivo: "gate_aberto",
      bloqueioPorAllowlist: false,
      contatoDaEquipe: false,
    });
  });

  it("allowlist channel + UNAUTHORIZED contact does NOT allow (bloqueioPorAllowlist)", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({
        data: row({ channel_sessions: { metadata: { ai_gate: "allowlist" } } }),
        error: null,
      }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toMatchObject({ permite: false, motivo: "sem_autorizacao", bloqueioPorAllowlist: true });
  });

  it("allowlist channel + authorization within the window allows", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({
        data: row({
          channel_sessions: { metadata: { ai_gate: "allowlist" } },
          contacts: {
            force_human: false,
            ai_authorized_at: new Date(NOW.getTime() - 3 * DAY).toISOString(),
            phone_number: null,
          },
        }),
        error: null,
      }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toMatchObject({ permite: true, motivo: "autorizado" });
  });

  it("allowlist channel + expired authorization does NOT allow (bloqueioPorAllowlist)", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({
        data: row({
          channel_sessions: { metadata: { ai_gate: "allowlist" } },
          contacts: {
            force_human: false,
            ai_authorized_at: new Date(NOW.getTime() - 40 * DAY).toISOString(),
            phone_number: null,
          },
        }),
        error: null,
      }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toMatchObject({ permite: false, motivo: "autorizacao_expirada", bloqueioPorAllowlist: true });
  });

  it("bot_silenced_until='infinity' (handoff/manual pause) does NOT allow and is NOT bloqueioPorAllowlist", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({ data: row({ bot_silenced_until: "infinity" }), error: null }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toMatchObject({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
  });

  it("contact force_human does NOT allow on any channel", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({
        data: row({ contacts: { force_human: true, ai_authorized_at: null, phone_number: null } }),
        error: null,
      }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toMatchObject({ permite: false, motivo: "force_human" });
  });

  it("pre-go-live allows only the phone registered on that channel", async () => {
    const metadata = {
      ai_gate: "allowlist",
      ai_gate_mode: "pre_go_live",
      ai_test_phone_numbers: ["+5585987654321"],
    };
    const allowed = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({
        data: row({
          channel_sessions: { metadata },
          contacts: {
            force_human: false,
            ai_authorized_at: null,
            phone_number: "+5585987654321",
          },
        }),
        error: null,
      }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    const blocked = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({
        data: row({
          channel_sessions: { metadata },
          contacts: {
            force_human: false,
            ai_authorized_at: NOW.toISOString(),
            phone_number: "+5585987654000",
          },
        }),
        error: null,
      }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );

    expect(allowed?.motivo).toBe("numero_de_teste");
    expect(blocked).toMatchObject({ permite: false, motivo: "fora_da_lista_de_teste" });
  });

  it("suspended org does NOT allow, with org_nao_operante", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({ data: row({ organizations: { status: "suspended" } }), error: null }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toEqual({
      permite: false,
      motivo: "org_nao_operante",
      bloqueioPorAllowlist: false,
      contatoDaEquipe: false,
    });
  });

  it("missing org embed does NOT allow (fail-closed)", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({ data: row({ organizations: null }), error: null }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d?.motivo).toBe("org_nao_operante");
  });

  it("human owner + AI-with-owner mode also allows transport (#3967)", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(
      adminStub({ data: row({ assignee_kind: "user", metadata: { ai_com_dono: true } }), error: null }),
      { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
    );
    expect(d).toMatchObject({ permite: true, motivo: "gate_aberto" });
  });

  it("nonexistent conversation → null", async () => {
    const d = await decidirElegibilidadeDaConversaViaSupabase(adminStub({ data: null, error: null }), {
      organizationId: ORG,
      conversationId: CONV,
      agora: NOW,
      ttlMs: TTL,
    });
    expect(d).toBeNull();
  });

  it("database error THROWS (fail-closed: caller treats as do not reply)", async () => {
    await expect(
      decidirElegibilidadeDaConversaViaSupabase(
        adminStub({ data: null, error: { message: "column contacts.ai_authorized_at does not exist" } }),
        { organizationId: ORG, conversationId: CONV, agora: NOW, ttlMs: TTL },
      ),
    ).rejects.toThrow(/ai_authorized_at/);
  });
});
