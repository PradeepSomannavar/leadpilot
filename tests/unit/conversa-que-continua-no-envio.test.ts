import { beforeEach, describe, expect, it, vi } from "vitest";

const admin = vi.hoisted(() => ({ rpc: vi.fn(), linha: vi.fn() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.maybeSingle = admin.linha;
    return { rpc: admin.rpc, from: () => chain };
  },
}));



vi.mock("@/lib/audit", async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, isServiceRoleConfigured: () => true };
});

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import type { SendMessageInput } from "@/lib/schemas";
import { criarDubleDoHandler } from "@/tests/helpers/duble-do-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION_DO_COLLEAGUE = "44444444-4444-4444-8444-444444444444";
const EU = "55555555-5555-4555-8555-555555555555";
const COLLEAGUE = "77777777-7777-4777-8777-777777777777";
const POLICY = "88888888-8888-4888-8888-888888888888";
const MY_POLICY = "99999999-9999-4999-8999-999999999999";
const MY_SESSION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const CONVERSATION_NEW = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const conversation = {
  id: CONV,
  organization_id: ORG,
  contact_id: CONTACT,
  channel_session_id: SESSION_DO_COLLEAGUE,
  is_group: false,
  group_chat_id: null,
  bot_silenced_until: null,
  provider_conversation_id: null,
  last_inbound_at: new Date().toISOString(),
  contacts: {
    phone_number: "+551****9999",
    wa_identity: null,
    wa_lid: null,
    is_blocked: false,
    is_personal: false,
  },
  channel_sessions: { provider: "zernio", status: "WORKING", archived_at: null },
};

const text = (): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi" }) as SendMessageInput;


function euWithMyNumber() {
  return criarDubleDoHandler({
    conversation: conversation,
    politicasDeNumero: [
      { id: POLICY, organization_id: ORG, channel_session_id: SESSION_DO_COLLEAGUE },
      { id: MY_POLICY, organization_id: ORG, channel_session_id: MY_SESSION },
    ],
    responsaveisDeNumero: [
      { policy_id: POLICY, user_id: COLLEAGUE, organization_id: ORG },
      { policy_id: MY_POLICY, user_id: EU, organization_id: ORG },
    ],
    sessoesDeNumero: [
      { id: MY_SESSION, provider: "zernio", status: "WORKING", archived_at: null, metadata: {} },
    ],
  });
}

async function send(): Promise<ApiError> {
  const double = euWithMyNumber();
  const ctx: HandlerCtx = {
    organization_id: ORG,
    actor: { type: "user", id: EU },
    requestId: "req-3732",
  };
  const result = await sendMessageHandler(double.supabase, ctx, text()).catch(
    (e: unknown) => e,
  );
  expect(result).toBeInstanceOf(ApiError);
  return result as ApiError;
}

beforeEach(() => {
  vi.clearAllMocks();
  admin.rpc.mockResolvedValue({ data: null, error: null });
  admin.linha.mockResolvedValue({ data: null, error: null });
});

describe("#3732 — refusal to send leads to the conversation that continues", () => {
  it("⭐ the conversation continues on YOUR number: 409 takes the ID and talks about the number itself", async () => {
    admin.rpc.mockResolvedValue({ data: CONVERSATION_NEW, error: null });
    admin.linha.mockResolvedValue({
      data: { id: CONVERSATION_NEW, assigned_to_user_id: EU, assigned_to_user_name: "Ana Vendedora" },
      error: null,
    });

    const err = await send();

    expect(err.status).toBe(409);
    expect(err.code).toBe("conversa_em_numero_de_outro_atendente");
    expect(err.details).toMatchObject({
      conversa_que_continua: { id: CONVERSATION_NEW, nome: "Ana Vendedora", propria: true },
    });
    expect(err.message).toMatch(/This conversation continues on your number, in another conversation with the same contact\./i);
    expect(err.message).toMatch(/Open that conversation to reply\./i);


    expect(admin.rpc).toHaveBeenCalledWith("fn_conversa_que_continua", {
      p_organization_id: ORG,
      p_conversation_id: CONV,
      p_user_id: EU,
    });
  });

  it("the conversation continues on ANOTHER person's number: the sentence names the person who answers", async () => {
    admin.rpc.mockResolvedValue({ data: CONVERSATION_NEW, error: null });
    admin.linha.mockResolvedValue({
      data: { id: CONVERSATION_NEW, assigned_to_user_id: COLLEAGUE, assigned_to_user_name: "Bruno Vendedor" },
      error: null,
    });

    const err = await send();

    expect(err.message).toContain("continues on Bruno Vendedor's number");
    expect(err.details).toMatchObject({
      conversa_que_continua: { id: CONVERSATION_NEW, nome: "Bruno Vendedor", propria: false },
    });
  });

  it("the conversation that continues is WITHOUT an owner (the AI answers, doc 237 3-B): it talks about your number", async () => {


    admin.rpc.mockResolvedValue({ data: CONVERSATION_NEW, error: null });
    admin.linha.mockResolvedValue({
      data: { id: CONVERSATION_NEW, assigned_to_user_id: null, assigned_to_user_name: null },
      error: null,
    });

    const err = await send();

    expect(err.message).toMatch(/This conversation continues on your number, in another conversation with the same contact\./i);
    expect(err.details).toMatchObject({
      conversa_que_continua: { id: CONVERSATION_NEW, nome: null, propria: true },
    });
  });

  it("CONTROL: without continuation, the usual phrase remains and the detail does not appear", async () => {
    const err = await send();

    expect(err.status).toBe(409);
    expect(err.message).toMatch(/This conversation is on another agent's number, and you have your own number\./i);
    expect(err.details).not.toHaveProperty("conversa_que_continua");
  });
});
