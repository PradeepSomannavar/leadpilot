import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActionCtx } from "@/lib/automation/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const AGENT = "66666666-6666-4666-8666-666666666666";
const BARE = "3EB0ABCDEF0123456789";

const BOUNDARY = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONV,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};


vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  generateFormOutreach: vi.fn(async () => ({ ok: true, texto: "Oi Thiago, vi seu formulário." })),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/automation/dados-do-formulario", () => ({
  formDataFromContext: vi.fn(async () => ({ dados: {}, origem: null, origemDaAbordagem: "automacao" })),
}));


vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decideChannelPreGoLiveViaSupabase: vi.fn(async () => ({ permite: true })),
}));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ authorizeContactForAi: vi.fn(async () => {}) }));
vi.mock("@/lib/customer-service/origem-automacao", () => ({
  serviceForAutomation: vi.fn(async () => BOUNDARY),
}));
vi.mock("@/lib/customer-service/origem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/customer-service/origem")>()),
  assertServiceBoundarySupabase: vi.fn(async () => {}),
}));
vi.mock("@/lib/calendar/efeito", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/calendar/efeito")>()),
  assertCalendarEffectSupabase: vi.fn(async () => {}),
}));
vi.mock("@/lib/automation/throttle", () => ({
  spaceOutSend: vi.fn(async () => {}),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/automation/desfecho-do-envio", () => ({
  reportSend: vi.fn(async (ctx: unknown, type: string) => ({ type, status: "success", detail: {} })),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ createSignedUrl: vi.fn() }) } }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

import { createHandlerDouble } from "../helpers/duble-do-handler";
import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/send-ai-message";
import "@/lib/automation/actions/send-whatsapp";

type Row = Record<string, unknown>;


function double() {
  return createHandlerDouble({
    conversation: {
      id: CONV,
      organization_id: ORG,
      contact_id: CONTACT,
      channel_session_id: SESSION,
      is_group: false,
      group_chat_id: null,
      contacts: { phone_number: "+5531999998888", wa_identity: null, wa_lid: null, is_blocked: false },
      channel_sessions: {
        provider: "waha",
        waha_session_name: "default",
        status: "WORKING",
        archived_at: null,
        metadata: {},
      },
    },
  });
}


function ctxOfRule(admin: SupabaseClient): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: "regra-formulario",
    ruleName: "Lead do formulário",
    event: { id: "evento-1" } as unknown as ActionCtx["event"],
    context: { contact: { id: CONTACT, phone_number: "+5531999998888", is_blocked: false } },
    requestId: "req-652-ia",
  };
}

function wahaAnswering() {
  vi.stubEnv("WAHA_API_BASE_URL", "http://localhost:3030");
  vi.stubEnv("WAHA_API_KEY", "test-key");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: { id: BARE } }), { status: 200 })));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the message written by AI in an automation rule", () => {
  it("⭐ send_ai_message writes sent_via='ai' — the authorship belongs to the AI, not the rule", async () => {
    wahaAnswering();
    const { supabase, capturas } = double();

    const result = await getAction("send_ai_message")!.execute(ctxOfRule(supabase), {
      channel_session_id: SESSION,
      agent_id: AGENT,
      instruction: "Cumprimente o lead pelo nome.",
    });

    expect(capturas.inserts.messages ?? [], `a ação não chegou ao INSERT: ${JSON.stringify(result)}`).toHaveLength(1);
    expect(capturas.inserts.messages?.at(-1)?.body).toBe("Oi Thiago, vi seu formulário.");
    expect(
      capturas.inserts.messages?.at(-1)?.sent_via,
      "a mensagem ESCRITA PELA IA foi carimbada como automação — a decisão da #652 é por autoria",
    ).toBe("ai");
  });

  it("CONTROL: send_whatsapp_message (rule template) reaches the same INSERT", async () => {
    wahaAnswering();
    const { supabase, capturas } = double();

    const result = await getAction("send_whatsapp_message")!.execute(ctxOfRule(supabase), {
      channel_session_id: SESSION,
      template: "Oi, recebemos seu formulário.",
    });

    expect(capturas.inserts.messages ?? [], `o controle não chegou ao INSERT: ${JSON.stringify(result)}`).toHaveLength(1);
    expect(capturas.inserts.messages?.at(-1)?.sent_via).not.toBeUndefined();
  });
});
