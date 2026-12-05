import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { recordControlChange } from "@/lib/inbox/atividade-de-comando";
import { takeOverConversationWithEffects } from "./assumir-conversa";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  recordControlChange: vi.fn(async () => undefined),
}));
const entry = {
  organizationId: "org-a",
  conversationId: "conversa-a",
  actor: { type: "user" as const, id: "atendente-a", role: "agent" },
  requestId: "requisicao",
};
const conversation = {
  id: "conversa-a",
  organization_id: "org-a",
  contact_id: "contato-a",
  assigned_to_user_id: "atendente-a",
};

function database(results: Array<{ data: unknown; error: { message: string } | null }>) {
  const rpc = vi.fn(async (name: string, _params: unknown) =>
    name === "fn_conversation_assign" ? results.shift()! : { data: null, error: null },
  );
  return { cliente: { rpc } as unknown as SupabaseClient, rpc };
}

beforeEach(() => vi.clearAllMocks());

describe("claiming shares the canonical effects", () => {
  it("successful opening and later zero-row claim produce effects only once", async () => {
    const { cliente: customer, rpc } = database([
      { data: [conversation], error: null },
      { data: [], error: null },
    ]);
    expect((await takeOverConversationWithEffects(customer, entry)).conversation).toEqual(conversation);
    expect((await takeOverConversationWithEffects(customer, entry)).conversation).toBeNull();


    expect(rpc).toHaveBeenCalledWith("fn_conversation_assign", {
      p_organization_id: "org-a",
      p_conversation_id: "conversa-a",
      p_to_user_id: "atendente-a",
      p_reason: "claim",
      p_enforce_expected: true,
    });
    expect(audit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        action: "conversation.claimed",
        actorUserId: "atendente-a",
        organizationId: "org-a",
        resourceId: "conversa-a",
      }),
    );
    expect(recordControlChange).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        supabase: customer,
        organizationId: "org-a",
        conversationId: "conversa-a",
        contactId: "contato-a",
        actor: entry.actor,
      }),
    );
    expect(rpc.mock.calls.filter(([name]) => name === "emit_event")).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({ p_organization_id: "org-a", p_entity_id: "conversa-a" }),
    );
  });

  it.each([
    { data: [], error: null },
    { data: null, error: { message: "recusado" } },
  ])("rejection/zero rows produces no effects ($error)", async (result) => {
    const { cliente: customer, rpc } = database([result]);
    expect(await takeOverConversationWithEffects(customer, entry)).toEqual({
      conversation: null,
      error: result.error,
    });
    expect(audit).not.toHaveBeenCalled();
    expect(recordControlChange).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledOnce();
  });

  it("deliberate takeover preserves expected and the canonical route CAS", async () => {
    const { cliente: customer, rpc } = database([{ data: [conversation], error: null }]);
    await takeOverConversationWithEffects(customer, { ...entry, expectedAssignee: "dono-anterior" });
    expect(rpc).toHaveBeenCalledWith(
      "fn_conversation_assign",
      expect.objectContaining({
        p_organization_id: "org-a",
        p_to_user_id: "atendente-a",
        p_expected_assignee: "dono-anterior",
        p_reason: "claim",
        p_enforce_expected: true,
      }),
    );
  });
});
