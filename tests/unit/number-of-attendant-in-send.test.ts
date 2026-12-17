import { describe, expect, it } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import type { SendMessageInput } from "@/lib/schemas";
import { createHandlerDouble } from "@/tests/helpers/duble-do-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION_DO_COLLEAGUE = "44444444-4444-4444-8444-444444444444";
const SESSION_SHARED = "66666666-6666-4666-8666-666666666666";
const EU = "55555555-5555-4555-8555-555555555555";
const COLLEAGUE = "77777777-7777-4777-8777-777777777777";
const POLICY = "88888888-8888-4888-8888-888888888888";
const MY_POLICY = "99999999-9999-4999-8999-999999999999";
const MY_SESSION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const conversation = (session: string) => ({
  id: CONV,
  organization_id: ORG,
  contact_id: CONTACT,
  channel_session_id: session,
  is_group: false,
  group_chat_id: null,
  bot_silenced_until: null,
  provider_conversation_id: null,
  last_inbound_at: new Date().toISOString(),
  contacts: {
    phone_number: "+5511999999999",
    wa_identity: null,
    wa_lid: null,
    is_blocked: false,
    is_personal: false,
  },
  channel_sessions: { provider: "zernio", status: "WORKING", archived_at: null },
});

const text = (): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi" }) as SendMessageInput;

async function send(options: {
  sessao: string;
  politicas?: Array<Record<string, unknown>>;
  responsaveis?: Array<Record<string, unknown>>;
  sessoes?: Array<Record<string, unknown>>;
  actor?: HandlerCtx["actor"];
}) {
  const double = createHandlerDouble({
    conversation: conversation(options.sessao),
    politicasDeNumero: options.politicas,
    responsaveisDeNumero: options.responsaveis,
    sessoesDeNumero: options.sessoes,
  });
  const ctx: HandlerCtx = {
    organization_id: ORG,
    actor: options.actor ?? { type: "user", id: EU },
    requestId: "req-3642",
  };
  const result = await sendMessageHandler(double.supabase, ctx, text()).catch(
    (e: unknown) => e,
  );
  return { resultado: result, duble: double };
}

const policyOfSessionDoColleague = [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION_DO_COLLEAGUE }];


const withMyNumber = (session: Record<string, unknown>) => ({
  sessao: SESSION_DO_COLLEAGUE,
  politicas: [
    ...policyOfSessionDoColleague,
    { id: MY_POLICY, organization_id: ORG, channel_session_id: MY_SESSION },
  ],
  responsaveis: [
    { policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG },
    { policy_id: MY_POLICY, user_id: EU, organization_id: ORG },
  ],
  sessoes: [
    { id: MY_SESSION, provider: "zernio", status: "WORKING", archived_at: null, metadata: {}, ...session },
  ],
});


const refusedByNumber = (result: unknown) =>
  result instanceof ApiError && result.code === "conversa_em_numero_de_outro_atendente";

describe("#3642 — human dispatcher does not speak via colleague's number", () => {
  it("⭐ seller with OWN number connected to a conversation on his colleague's number: 409, and nothing is recorded", async () => {
    const { resultado: result, duble: double } = await send(withMyNumber({}));

    expect(result).toBeInstanceOf(ApiError);
    const err = result as ApiError;
    expect(err.status).toBe(409);
    expect(err.code).toBe("conversa_em_numero_de_outro_atendente");
    expect(err.message).toMatch(/This conversation is on another agent's number, and you have your own number\./i);

    expect(double.capturas.inserts.messages).toHaveLength(0);
    expect(double.capturas.patches.conversations).toHaveLength(0);
  });

  it("⭐ doc 237, 1-B: the manager WITHOUT his own number and not on the list responds as today", async () => {
    const { resultado: result } = await send({
      sessao: SESSION_DO_COLLEAGUE,
      politicas: policyOfSessionDoColleague,
      responsaveis: [{ policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG }],
      actor: { type: "user", id: EU, role: "manager" },
    });

    expect(refusedByNumber(result)).toBe(false);
    if (result instanceof ApiError) expect(result.status).not.toBe(409);
  });

  it("own number DISCONNECTED does not count as having a number: responds as today", async () => {
    const { resultado: result } = await send(withMyNumber({ status: "STOPPED" }));
    expect(refusedByNumber(result)).toBe(false);
  });

  it("OTHER channel's own number does not count: the conversation would not go to it, and the sending is not blocked", async () => {
    const { resultado: result } = await send(withMyNumber({ provider: "waha" }));
    expect(refusedByNumber(result)).toBe(false);
  });

  it("SHARED number: whoever is on the list responds to it and is not refused", async () => {
    const { resultado: result } = await send({
      sessao: SESSION_SHARED,
      politicas: [{ id: POLICY, organization_id: ORG, channel_session_id: SESSION_SHARED }],
      responsaveis: [
        { policy_id: POLICY, user_id: EU, organization_id: ORG },
        { policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG },
      ],
    });
    if (result instanceof ApiError) expect(result.status).not.toBe(409);
  });

  it("CONTROL: installation without a number per seller (number without policy) does not change", async () => {
    const { resultado: result } = await send({ sessao: SESSION_DO_COLLEAGUE });
    if (result instanceof ApiError) expect(result.status).not.toBe(409);
  });

  it("CONTROL: Integration token and AI are not “the number person” — they continue as they were", async () => {
    for (const actor of [
      { type: "api_token", id: "tok-1" },
      { type: "ai_agent", id: "ag-1", role: "agent" },
    ] as HandlerCtx["actor"][]) {
      const { resultado: result } = await send({
        sessao: SESSION_DO_COLLEAGUE,
        politicas: policyOfSessionDoColleague,
        responsaveis: [{ policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG }],
        actor,
      });
      if (result instanceof ApiError) expect(result.status).not.toBe(409);
    }
  });
});
