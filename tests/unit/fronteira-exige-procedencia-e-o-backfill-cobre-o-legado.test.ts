import { describe, expect, it, vi } from "vitest";

import { createSupabaseSilenceSweepDb } from "@/lib/followup/silence-sweep";
import { createSupabaseAdminClient } from "@/lib/followup/engine";

function supabaseWithConversations(data: unknown[]) {
  const chain: Record<string, unknown> = new Proxy(
    {},
    {
      get(target, prop) {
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

function conversationLegada(contactId: string, withStamp: boolean) {
  const conversationId = `conversation-${contactId}`;
  return {
    id: conversationId,
    service_revision: 1,
    current_demanda_id: null,
    demandas: null,
    status: "open",
    contact_id: contactId,
    last_inbound_at: "2026-09-01T10:00:00.000Z",
    messages: withStamp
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

describe("border demands origin; the legacy is from the backfill", () => {
  it("silence scan DOES NOT see the conversation without stamp — group and delivery out of order live here", async () => {
    const db = createSupabaseSilenceSweepDb(
      supabaseWithConversations([conversationLegada("c-sem-carimbo", false)]),
    );
    const ids = await db.loadSilentContactIds("org", "2026-09-02T10:00:00.000Z", []);
    expect(ids).toEqual([]);
  });

  it("silence scan continues to see the conversation WITH stamp", async () => {
    const db = createSupabaseSilenceSweepDb(supabaseWithConversations([conversationLegada("c-novo", true)]));
    const ids = await db.loadSilentContactIds("org", "2026-09-02T10:00:00.000Z", []);
    expect(ids).toEqual(["c-novo"]);
  });

  it("monitoring WITHOUT border is refused — every creation path stamps", async () => {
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

  it("border monitoring continues to be checked against the bank", async () => {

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
