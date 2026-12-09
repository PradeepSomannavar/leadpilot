import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as OrigemDeAtendimento from "@/lib/customer-service/origem";
import type * as ProtecaoFollowup from "@/lib/calendar/protecao-followup";

const sendMessageHandler = vi.fn();
const spaceSend = vi.fn();
const serviceForAutomation = vi.fn();
const reportSend = vi.fn();
const protectionCalendarSupabase = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...a: unknown[]) => sendMessageHandler(...a),
}));
vi.mock("@/lib/automation/throttle", () => ({
  spaceOutSend: (...a: unknown[]) => spaceSend(...a),
  checkDailyLimit: vi.fn(async () => ({ allowed: true })),
}));
vi.mock("@/lib/customer-service/origem-automacao", () => ({
  serviceForAutomation: (...a: unknown[]) => serviceForAutomation(...a),
}));
vi.mock("@/lib/customer-service/origem", async (importOriginal) => ({
  ...(await importOriginal<typeof OrigemDeAtendimento>()),
  assertServiceBoundarySupabase: vi.fn(async () => {}),
}));


vi.mock("@/lib/calendar/protecao-followup", async (importOriginal) => ({
  ...(await importOriginal<typeof ProtecaoFollowup>()),
  calendarProtectionSupabase: (...a: unknown[]) => protectionCalendarSupabase(...a),
}));
vi.mock("@/lib/automation/desfecho-do-envio", () => ({
  reportSend: (...a: unknown[]) => reportSend(...a),
}));
vi.mock("@/lib/automation/janela-do-canal", () => ({
  deferUntilWindowOpens: vi.fn(async () => null),
  channelKnobs: vi.fn(async () => null),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  generateFormOutreach: vi.fn(async () => ({ ok: true, texto: "Oi, vi seu formulário." })),
}));
vi.mock("@/lib/automation/dados-do-formulario", () => ({
  formDataFromContext: vi.fn(async () => ({ dados: {}, origem: null, origemDaAbordagem: "automacao" })),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decideChannelPreGoLiveViaSupabase: vi.fn(async () => ({ permite: true })),
}));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ authorizeContactForAi: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/handoff/orchestrator", () => ({ triggerHandoff: vi.fn(async () => {}) }));
vi.mock("@/lib/escalation/assunto-comercial", () => ({
  commercialRequiresHumanViaSupabase: vi.fn(async () => ({ exige: false })),
  blocksDueToCommercialRestriction: vi.fn(() => false),
}));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/send-whatsapp";
import "@/lib/automation/actions/send-ai-message";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";

const REASON_OF_SKIP = "compromisso_na_agenda";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const AGENT = "66666666-6666-4666-8666-666666666666";
const REAVALIAR = "2027-01-31T12:00:00.000Z";

const BOUNDARY = {
  organization_id: ORG,
  contact_id: CONTACT,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};


function protect(postpone = true) {
  protectionCalendarSupabase.mockResolvedValue(
    new Map([
      [
        CONTACT,
        postpone
          ? { adiar: true, motivo: "agendado", appointment_id: "appointment-1", reavaliar_em: REAVALIAR }
          : { adiar: false, motivo: "sem_compromisso", appointment_id: null, reavaliar_em: null },
      ],
    ]),
  );
}

function ctx(): ActionCtx {
  return {
    admin: { from: () => ({}) } as unknown as ActionCtx["admin"],
    organizationId: ORG,
    ruleId: "regra-1",
    ruleName: "Pós-atendimento",
    event: { id: "evento-1" } as ActionCtx["event"],
    requestId: "req-1",
    context: { contact: { id: CONTACT, phone_number: "+551****8888" } },
  };
}

function action(typeLocal: "send_whatsapp_message" | "send_ai_message") {
  const registered = getAction(typeLocal);
  if (!registered) throw new Error(`${typeLocal} não está registrada`);
  return registered;
}

const CONFIG_WHATSAPP = { channel_session_id: CHANNEL, template: "Oi, {{primeiro_nome}}!" };
const CONFIG_IA = { channel_session_id: CHANNEL, agent_id: AGENT, instruction: "Fale do formulário." };

beforeEach(() => {
  vi.clearAllMocks();
  sendMessageHandler.mockResolvedValue({ id: "mensagem-1", status: "sent" });
  spaceSend.mockResolvedValue(undefined);
  serviceForAutomation.mockResolvedValue(BOUNDARY);
  reportSend.mockImplementation(async (ctxLocal: unknown, type: string) => ({
    type,
    status: "success" as const,
    detail: { message_id: "mensagem-1" },
  }));
  protect();
});

describe("#3813 — postponeUntil: whoever chose is not postponed", () => {
  it("DEFAULT (without the key): returns the instant of reevaluation — today's behavior", async () => {

    await expect(action("send_whatsapp_message").postponeUntil!(ctx(), CONFIG_WHATSAPP)).resolves.toBe(REAVALIAR);
    await expect(action("send_ai_message").postponeUntil!(ctx(), CONFIG_IA)).resolves.toBe(REAVALIAR);
  });

  it.each(["enviar", "nao_enviar"] as const)("choose `%s`: DO NOT postpone the event", async (choice) => {
    await expect(
      action("send_whatsapp_message").postponeUntil!(ctx(), { ...CONFIG_WHATSAPP, quando_ha_compromisso: choice }),
    ).resolves.toBeNull();
    await expect(
      action("send_ai_message").postponeUntil!(ctx(), { ...CONFIG_IA, quando_ha_compromisso: choice }),
    ).resolves.toBeNull();
  });

  it("unknown value in config falls to default (defer) instead of overflow", async () => {
    await expect(
      action("send_whatsapp_message").postponeUntil!(ctx(), { ...CONFIG_WHATSAPP, quando_ha_compromisso: "mande_sempre" }),
    ).resolves.toBe(REAVALIAR);
  });
});

describe("#3813 — execute: send anyway, or skip with reason", () => {
  it("`enviar`: the message LEAVES with an appointment scheduled", async () => {
    const r = await action("send_whatsapp_message").execute(ctx(), {
      ...CONFIG_WHATSAPP,
      quando_ha_compromisso: "enviar",
    });
    expect(r.status).toBe("success");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("`nao_enviar`: sending is SKIPED with reason, and handler is not called", async () => {
    const r = await action("send_whatsapp_message").execute(ctx(), {
      ...CONFIG_WHATSAPP,
      quando_ha_compromisso: "nao_enviar",
    });
    expect(r).toMatchObject({
      type: "send_whatsapp_message",
      status: "skipped",
      detail: { reason: REASON_OF_SKIP, appointment_id: "appointment-1" },
    });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("`nao_enviar` in AI action: jump with reason, without generating paid text", async () => {
    const r = await action("send_ai_message").execute(ctx(), { ...CONFIG_IA, quando_ha_compromisso: "nao_enviar" });
    expect(r).toMatchObject({ type: "send_ai_message", status: "skipped", detail: { reason: REASON_OF_SKIP } });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("DEFAULT: continues to postpone/fail like today (nothing changes for those who didn't configure it)", async () => {
    const r: ActionResultDetail = await action("send_whatsapp_message").execute(ctx(), CONFIG_WHATSAPP);
    expect(r.status).toBe("failed");
    expect(String(r.error)).toContain("agenda");
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("without commitment, the choice does not block: all three would send", async () => {
    protect(false);
    for (const choice of ["adiar", "enviar", "nao_enviar"] as const) {
      const r = await action("send_whatsapp_message").execute(ctx(), {
        ...CONFIG_WHATSAPP,
        quando_ha_compromisso: choice,
      });
      expect(r.status, choice).toBe("success");
    }
  });
});
