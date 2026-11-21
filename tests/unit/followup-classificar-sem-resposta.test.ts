import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as GetLeadContext from "@/lib/agent-engine/edge/crm/get-lead-context";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

const getLeadContext = vi.fn();
const runModelCall = vi.fn();

// Só o contexto é dublê: a leitura do que o cliente digitou (o que vai ao Jev) é a de produção.
vi.mock("@/lib/agent-engine/edge/crm/get-lead-context", async (original) => ({
  ...(await original<typeof GetLeadContext>()),
  getLeadContext,
}));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({ runModelCall }));

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSA = "conversa-1";
const boundary = { organization_id: ORG, contact_id: LEAD, conversation_id: CONVERSA, service_revision: 1, demanda_id: null, demanda_revision: null };

const job = {
  id: "job-1",
  organization_id: ORG,
  contact_id: LEAD,
  kind: "followup_turn",
  source_event_id: null,
  payload: {
    service_boundary: boundary,
    followup_enrollment_id: "7d4f1c2a-0b1e-4c5d-9e8f-1a2b3c4d5e6f",
    node_id: "c1",
    purpose: "classify",
    classes: ["quer", "não quer"],
  },
  status: "running",
  priority: 0,
  run_after: new Date(),
  attempts: 1,
  max_attempts: 3,
  last_error: null,
  locked_by: "w1",
  locked_at: new Date(),
  created_at: new Date(),
} as JobRow;

/** Quando o passo de envio do fluxo fechou (`action_sent`); `null` = o fluxo ainda não mandou nada. */
let envioFechadoEm: Date | null = null;

const pool = {
  query: vi.fn(async (sql: string) => {
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (sql.includes("'action_sent'")) return { rows: [{ fechado_em: envioFechadoEm }] };
    if (/from conversations c/.test(sql)) return { rows: [{ channel_session_id: "canal-1", archived_at: null }] };
    // A inscrição viva que o handler consulta ANTES do envio (guard da #1913).
    if (sql.includes("select current_node_id, status from followup_enrollments")) {
      return { rows: [{ current_node_id: "c1", status: "active" }] };
    }
    return { rows: [] };
  }),
} as never;

function contexto(messages: { direction: "inbound" | "outbound"; body: string; sent_at: string }[]) {
  return { ok: true, context: { contact: { is_blocked: false }, messages } };
}

const ENVIO = { direction: "outbound" as const, body: "Posso te mandar o link?", sent_at: "2026-09-26T10:00:00-03:00" };

const complete = vi.fn(async () => undefined);
let run: (job: JobRow, pool: never, ctx: { workerId: string }) => Promise<void>;

beforeAll(async () => {
  const { createFollowupTurnHandler } = await import("@/lib/agent-engine/agent/followup-turn");
  run = createFollowupTurnHandler({
    knobs: { historyLimit: 20, maxContextTokens: 4000 },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    completeFollowupTurn: complete,
  } as never);
}, 60_000);

beforeEach(() => {
  envioFechadoEm = null;
  complete.mockClear();
  runModelCall.mockReset();
  getLeadContext.mockReset();
});

describe("followup_turn purpose=classify", () => {
  it("sem inbound depois do último envio: termina sem chamar o modelo e SEM concluir o passo — só o rastro da espera", async () => {
    getLeadContext.mockResolvedValue(
      contexto([{ direction: "inbound", body: "oi", sent_at: "2026-09-26T09:00:00-03:00" }, ENVIO]),
    );

    await run(job, pool, { workerId: "w1" });

    // Não-vacuidade: o handler chegou ao ramo de classify (leu o contexto).
    expect(getLeadContext).toHaveBeenCalledTimes(1);
    expect(runModelCall).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ nodeId: "c1", result: { kind: "awaiting_reply" } }));
  });

  it("controle: com inbound depois do envio, classifica pelo modelo e conclui com a classe", async () => {
    getLeadContext.mockResolvedValue(
      contexto([ENVIO, { direction: "inbound", body: "quero sim", sent_at: "2026-09-26T10:05:00-03:00" }]),
    );
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledWith(
      pool,
      expect.objectContaining({ nodeId: "c1", result: { kind: "classified", class: "quer" } }),
    );
  });

  const COM_O_AGENTE_NO_MEIO = [
    { direction: "inbound" as const, body: "oi", sent_at: "2026-09-26T09:00:00-03:00" },
    ENVIO,
    { direction: "inbound" as const, body: "quero sim", sent_at: "2026-09-26T10:05:00-03:00" },
    { direction: "outbound" as const, body: "Que ótimo! Já te mando.", sent_at: "2026-09-26T10:05:30-03:00" },
  ];

  it("o agente respondeu antes do job: classifica a resposta do lead ao ENVIO DO FLUXO", async () => {
    envioFechadoEm = new Date("2026-09-26T10:00:00.400-03:00");
    getLeadContext.mockResolvedValue(contexto(COM_O_AGENTE_NO_MEIO));
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(runModelCall.mock.calls[0])).toContain("quero sim");
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "classified", class: "quer" } }));
  });

  it("a resposta que chega no MESMO segundo em que o passo de envio fechou ainda é resposta", async () => {
    // `sent_at` do contexto vem truncado no segundo: o que decide é a posição.
    envioFechadoEm = new Date("2026-09-26T10:00:00.900-03:00");
    getLeadContext.mockResolvedValue(
      contexto([ENVIO, { direction: "inbound", body: "sim", sent_at: "2026-09-26T10:00:00-03:00" }]),
    );
    runModelCall.mockResolvedValue({ result: { text: '{"class": "quer"}' }, model: "m" });

    await run(job, pool, { workerId: "w1" });

    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "classified", class: "quer" } }));
  });

  it("inbound sem texto depois do envio não vira pergunta vazia ao modelo", async () => {
    envioFechadoEm = new Date("2026-09-26T10:00:00.400-03:00");
    getLeadContext.mockResolvedValue(
      contexto([ENVIO, { direction: "inbound", body: "  ", sent_at: "2026-09-26T10:05:00-03:00" }]),
    );

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "awaiting_reply" } }));
  });

  it("sem envio do fluxo antes do nó, vale a regra de antes (a inbound que ninguém respondeu)", async () => {
    getLeadContext.mockResolvedValue(contexto(COM_O_AGENTE_NO_MEIO));

    await run(job, pool, { workerId: "w1" });

    expect(runModelCall).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledWith(pool, expect.objectContaining({ result: { kind: "awaiting_reply" } }));
  });
});
