import { describe, expect, it, vi } from "vitest";

import { createSupabaseSilenceSweepDb } from "@/lib/followup/silence-sweep";
import { createSupabaseAdminClient } from "@/lib/followup/engine";

function supabaseComConversas(data: unknown[]) {
  const chain: Record<string, unknown> = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (value: unknown) => unknown) => resolve({ data, error: null });
        }
        return () => chain;
      },
    },
  );
  return { from: () => chain } as never;
}

const metadata = { ai_gate: "open" };

function conversaLegada(contactId: string, comCarimbo: boolean) {
  const conversationId = `conversation-${contactId}`;
  return {
    id: conversationId,
    service_revision: 1,
    current_demanda_id: null,
    demandas: null,
    status: "open",
    contact_id: contactId,
    last_inbound_at: "2026-09-01T10:00:00.000Z",
    messages: comCarimbo
      ? [
          {
            organization_id: "org",
            contact_id: contactId,
            conversation_id: conversationId,
            service_revision: 1,
            demanda_id: null,
            demanda_revision: null,
            sent_at: "2026-09-01T10:00:00.000Z",
          },
        ]
      : [],
    contacts: {
      tags: [],
      is_blocked: false,
      ai_authorized_at: null,
      phone_number: "+5585999990000",
    },
    sessao: { metadata },
    organizations: { status: "active" },
  };
}

describe("fronteira exige procedência; o legado é do backfill", () => {
  it("varredura de silêncio NÃO enxerga a conversa sem carimbo — grupo e entrega fora de ordem moram aqui", async () => {
    const db = createSupabaseSilenceSweepDb(
      supabaseComConversas([conversaLegada("c-sem-carimbo", false)]),
    );
    const ids = await db.loadSilentContactIds("org", "2026-09-02T10:00:00.000Z", []);
    expect(ids).toEqual([]);
  });

  it("varredura de silêncio continua enxergando a conversa COM carimbo", async () => {
    const db = createSupabaseSilenceSweepDb(supabaseComConversas([conversaLegada("c-novo", true)]));
    const ids = await db.loadSilentContactIds("org", "2026-09-02T10:00:00.000Z", []);
    expect(ids).toEqual(["c-novo"]);
  });

  it("acompanhamento SEM fronteira é recusado — todo caminho de criação carimba", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const db = createSupabaseAdminClient({ rpc } as never);
    await expect(
      db.assertServiceBoundary!({
        id: "enr-sem-fronteira",
        organization_id: "org",
        contact_id: "c-sem-fronteira",
        service_boundary: null,
      } as never),
    ).rejects.toThrow("service_boundary_stale");
  });

  it("acompanhamento COM fronteira continua sendo conferido contra o banco", async () => {
    // `fn_service_boundary` devolvendo nada = conversa que não existe mais.
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const db = createSupabaseAdminClient({ rpc } as never);
    await expect(
      db.assertServiceBoundary!({
        id: "enr-novo",
        organization_id: "org",
        contact_id: "c-novo",
        service_boundary: {
          organization_id: "org",
          contact_id: "c-novo",
          conversation_id: "conv-1",
          service_revision: 1,
          demanda_id: null,
          demanda_revision: null,
        },
      } as never),
    ).rejects.toThrow("service_boundary_stale");
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
