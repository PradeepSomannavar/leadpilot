import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";

const { enviado: sent } = vi.hoisted(() => ({ enviado: vi.fn() }));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: sent,
  listMessagesHandler: vi.fn(),
}));



vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ copy: vi.fn() }) } }),
}));
const { auditado: audited } = vi.hoisted(() => ({ auditado: vi.fn(async () => {}) }));
vi.mock("@/lib/audit", () => ({ audit: audited, isServiceRoleConfigured: () => false }));
const { trocaDeComando: switchOfCommand } = vi.hoisted(() => ({ trocaDeComando: vi.fn(async () => {}) }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({ recordControlChange: switchOfCommand }));

import { takeOverConversationAfterSend } from "@/lib/inbox/assumir-conversa-apos-envio";
import { forwardMessage } from "@/lib/inbox/encaminhar-mensagem";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORIGIN_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN_CONV = "33333333-3333-4333-8333-333333333333";
const DESTINATION_CONV = "44444444-4444-4444-8444-444444444444";
const SESSION = "55555555-5555-4555-8555-555555555555";
const CONTACT = "66666666-6666-4666-8666-666666666666";
const USER = "77777777-7777-4777-8777-777777777777";


const RULE_ENABLED = { routing: { conversation_stays_with_attendant: true } };

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: USER },
  requestId: "req-1",
  idioma: "en",
};

function originOfText() {
  return {
    id: ORIGIN_ID,
    organization_id: ORG,
    conversation_id: ORIGIN_CONV,
    type: "text",
    body: "Segue o orçamento combinado.",
    media_url: null,
    media_storage_path: null,
    media_mime: null,
    revoked_at: null,
  };
}

function fakeSupabase(opts: { settings?: unknown; claim?: Array<{ contact_id: string | null }> | null } = {}) {
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const client = {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => {
          if (table === "messages") return { data: originOfText(), error: null };
          if (table === "conversations") {
            return { data: { id: DESTINATION_CONV, channel_session_id: SESSION }, error: null };
          }
          if (table === "channel_sessions") return { data: { id: SESSION, metadata: {} }, error: null };
          if (table === "organizations") return { data: { settings: opts.settings ?? {} }, error: null };
          return { data: null, error: null };
        },
      };
      return chain;
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ nome: name, args });
      return { data: name === "fn_conversation_assign" ? (opts.claim ?? [{ contact_id: CONTACT }]) : null, error: null };
    },
  };
  return { supabase: client as unknown as SupabaseClient, rpcs };
}

const ordersOfClaim = (rpcs: Array<{ nome: string; args: Record<string, unknown> }>) =>
  rpcs.filter((r) => r.nome === "fn_conversation_assign");

afterEach(() => {
  vi.clearAllMocks();
});

describe("(a) assumeConversaAposEnvio — who assumes, and who does not assume", () => {
  it("session + human + line that did not fail: assumes, and leaves the trace of the Take over button", async () => {
    const { supabase, rpcs } = fakeSupabase({ settings: RULE_ENABLED });

    await takeOverConversationAfterSend({
      supabase,
      organizationId: ORG,
      actor: { type: "user", id: USER },
      requestId: "req-1",
      via: "session",
      conversationId: DESTINATION_CONV,
      status: "queued",
    });

    expect(ordersOfClaim(rpcs)).toEqual([
      {
        nome: "fn_conversation_assign",
        args: {
          p_organization_id: ORG,
          p_conversation_id: DESTINATION_CONV,
          p_to_user_id: USER,
          p_reason: "claim",
          p_enforce_expected: true,
        },
      },
    ]);
    expect(rpcs.some((r) => r.nome === "emit_event")).toBe(true);
    expect(audited).toHaveBeenCalledTimes(1);
    expect(switchOfCommand).toHaveBeenCalledTimes(1);
    expect(switchOfCommand).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: DESTINATION_CONV,
        contactId: CONTACT,
        tipo: "conversation_claimed",
      }),
    );
  });

  it.each([
    ["token de servidor", { via: "token" as const, actor: { type: "user" as const, id: USER }, status: "queued" }],
    [
      "AI",
      {
        via: "session" as const,
        actor: { type: "ai_agent" as const, id: USER, role: "agent" },
        status: "queued",
      },
    ],
    ["linha que falhou", { via: "session" as const, actor: { type: "user" as const, id: USER }, status: "failed" }],
  ])("%s DOES NOT take over the conversation", async (nameLocal, scenario) => {
    const { supabase, rpcs } = fakeSupabase({ settings: RULE_ENABLED });

    await takeOverConversationAfterSend({
      supabase,
      organizationId: ORG,
      actor: scenario.actor,
      requestId: "req-1",
      via: scenario.via,
      conversationId: DESTINATION_CONV,
      status: scenario.status,
    });

    expect(ordersOfClaim(rpcs)).toEqual([]);
    expect(switchOfCommand).not.toHaveBeenCalled();
  });

  it("rule off (default): assumes nothing", async () => {
    const { supabase, rpcs } = fakeSupabase({ settings: {} });

    await takeOverConversationAfterSend({
      supabase,
      organizationId: ORG,
      actor: { type: "user", id: USER },
      requestId: "req-1",
      via: "session",
      conversationId: DESTINATION_CONV,
      status: "queued",
    });

    expect(ordersOfClaim(rpcs)).toEqual([]);
  });

  it("claim that did not take (another attendant arrived before): no timeline", async () => {
    const { supabase, rpcs } = fakeSupabase({ settings: RULE_ENABLED, claim: [] });

    await takeOverConversationAfterSend({
      supabase,
      organizationId: ORG,
      actor: { type: "user", id: USER },
      requestId: "req-1",
      via: "session",
      conversationId: DESTINATION_CONV,
      status: "queued",
    });

    expect(ordersOfClaim(rpcs)).toHaveLength(1);
    expect(switchOfCommand).not.toHaveBeenCalled();
    expect(audited).not.toHaveBeenCalled();
  });
});

describe("(b) forwarding takes over the DESTINATION conversation", () => {
  it("after forwarding, the claim was requested for the destination conversation", async () => {
    sent.mockImplementation(
      async (sb: unknown, ctxLocal: unknown, input: { conversation_id: string }) => ({
        id: "mensagem-nova",
        organization_id: ORG,
        conversation_id: input.conversation_id,
        body: "Segue o orçamento combinado.",
        direction: "outbound",
        type: "text",
        status: "queued",
      }),
    );
    const { supabase, rpcs } = fakeSupabase({ settings: RULE_ENABLED });

    const message = await forwardMessage(supabase, ctx, {
      messageId: ORIGIN_ID,
      conversationIdDestino: DESTINATION_CONV,
      via: "session",
    });

    expect(message.conversation_id).toBe(DESTINATION_CONV);
    expect(ordersOfClaim(rpcs).map((r) => r.args.p_conversation_id)).toEqual([DESTINATION_CONV]);
    expect(ordersOfClaim(rpcs)[0]!.args.p_to_user_id).toBe(USER);
  });

  it("rule off: forwarding does not assume — and does not invent claim", async () => {
    sent.mockImplementation(
      async (sb: unknown, ctxLocal: unknown, input: { conversation_id: string }) => ({
        id: "mensagem-nova",
        organization_id: ORG,
        conversation_id: input.conversation_id,
        body: null,
        direction: "outbound",
        type: "text",
        status: "queued",
      }),
    );
    const { supabase, rpcs } = fakeSupabase({ settings: {} });

    await forwardMessage(supabase, ctx, {
      messageId: ORIGIN_ID,
      conversationIdDestino: DESTINATION_CONV,
      via: "session",
    });

    expect(ordersOfClaim(rpcs)).toEqual([]);
  });
});
