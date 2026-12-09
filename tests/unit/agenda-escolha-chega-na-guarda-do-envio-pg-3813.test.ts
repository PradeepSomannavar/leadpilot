import { describe, expect, it, vi } from "vitest";

import type { Queryable } from "@/lib/agent-engine/queue/queue";

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const REGISTRATION = "11111111-1111-4111-8111-111111111111";
const BOUNDARY = {
  organization_id: ORG,
  contact_id: LEAD,
  conversation_id: CONVERSATION,
  service_revision: 1,
  demanda_id: null,
  demanda_revision: null,
};

const handlerOfSend = vi.hoisted(() => ({ sendMessageHandler: vi.fn() }));

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: handlerOfSend.sendMessageHandler,
}));

const stores = vi.hoisted(() => ({
  chamadas: [] as Array<Record<string, unknown>>,
  erro: null as unknown,
}));

vi.mock("@/lib/calendar/efeito", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/lib/calendar/efeito")),
  assertCalendarEffectPg: vi.fn(async (dbLocal: unknown, ctx: Record<string, unknown>) => {
    stores.chamadas.push(ctx);
    if (stores.erro) throw stores.erro;
  }),
}));

function poolOfJob(choice: string | null) {
  const sqls: string[] = [];
  const db = {
    async query(sql: string, params?: unknown[]) {
      sqls.push(sql);
      if (/select payload,kind from job_queue/.test(sql)) {
        return {
          rows: [
            {
              kind: "followup_turn",
              payload: {
                followup_enrollment_id: REGISTRATION,
                node_id: "passo",
                service_boundary: BOUNDARY,
              },
            },
          ],
        };
      }
      if (/d.fechada_em::text/.test(sql)) {
        return { rows: [{ ...BOUNDARY, status: "open", demanda_fechada_em: null }] };
      }

      if (/left join ai_agents/.test(sql)) {
        return { rows: [{ followup: choice === null ? {} : { quando_ha_compromisso: choice } }] };
      }
      if (/fn_autonomous_turn_revoked/.test(sql)) return { rows: [{ current: true }] };
      if (/insert into send_ledger/.test(sql)) return { rows: [{ id: "chave-1" }] };
      return { rows: [] };
    },
  } as unknown as Queryable;
  return { db, sqls };
}

async function send(choice: string | null) {
  const { sendTurnMessage } = await import("@/lib/agent-engine/edge/crm/send-message");
  const { db } = poolOfJob(choice);
  return sendTurnMessage(db, { agentActorId: "agente-1" } as never, {
    tenantId: ORG,
    leadId: LEAD,
    jobId: "job-1",
    jobClaim: { worker_id: "w1", acquired_at: new Date("2026-10-20T13:00:00.000Z") } as never,
    seq: 1,
    conversationId: CONVERSATION,
    body: "Oi! Passando para retomar.",
  });
}

describe("choosing the flow when sending the worker (#3813)", () => {
  it("`nao_enviar` published in the follow-up reaches the agenda storage", async () => {
    stores.chamadas.length = 0;
    stores.erro = null;
    await send("nao_enviar").catch(() => undefined);

    expect(stores.chamadas[0]?.escolhaNoEnvio, "a guarda recebeu o padrão em vez da escolha do fluxo").toBe(
      "nao_enviar",
    );
  });

  it("`enviar` published in the follow-up arrives at the guard (the authorization is not canceled at the second gate)", async () => {
    stores.chamadas.length = 0;
    stores.erro = null;
    await send("enviar").catch(() => undefined);

    expect(stores.chamadas[0]?.escolhaNoEnvio).toBe("enviar");
  });

  it("the jump created INSIDE the shipping handler goes up as a jump — never as a transport failure", async () => {
    const { CalendarSkipError: CalendarSkippedError } = await import("@/lib/calendar/escolha-no-envio");
    const errorOfSkip = new CalendarSkippedError({
      adiar: true,
      motivo: "agendado",
      appointment_id: "compromisso-1",
      reavaliar_em: null,
    });
    stores.chamadas.length = 0;
    stores.erro = null;
    handlerOfSend.sendMessageHandler.mockRejectedValue(errorOfSkip);

    const error = await send("nao_enviar").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CalendarSkippedError);
    expect(error).toBe(errorOfSkip);
  });

  it("the guard's jump goes up like a jump — never like a transport failure", async () => {
    const { CalendarSkipError: CalendarSkippedError } = await import("@/lib/calendar/escolha-no-envio");
    stores.chamadas.length = 0;
    stores.erro = new CalendarSkippedError({
      adiar: true,
      motivo: "agendado",
      appointment_id: "compromisso-1",
      reavaliar_em: null,
    });

    const error = await send("nao_enviar").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(CalendarSkippedError);
    expect((error as Error).name, "o pulo foi traduzido em falha de transporte").toBe("AgendaPuladoError");
    stores.erro = null;
  });
});
