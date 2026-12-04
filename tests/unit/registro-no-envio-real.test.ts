import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { runBeforeSend } from "@/lib/agent-engine/guardrails/before-send";
import {
  criarEfeitoDasEscrituras,
  type DesfechoDaEscrita,
} from "@/lib/ai/runtime/efeito-das-escritas";

const STATEMENT = "Já registrei seu interesse.";

function trySend(body: string, outcome?: DesfechoDaEscrita) {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    query: vi.fn().mockResolvedValue({ rows: [{ id: "trace-registro" }] }),
  } as unknown as pg.Pool;
  const effects = criarEfeitoDasEscrituras();
  if (outcome !== undefined) effects.registrar("crm_create_lead", outcome);
  const send = vi.fn(async (bodyLocal: string) => ({
    kind: "sent" as const,
    idempotencyKey: "registro-real-k",
    messageId: "registro-real-m",
  }));


  const args = {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: "00000000-0000-4000-8000-000000000001",
    leadId: "00000000-0000-4000-8000-000000000002",
    jobId: "00000000-0000-4000-8000-000000000003",
    channelSessionId: "00000000-0000-4000-8000-000000000004",
    body,
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date("2026-10-26T13:00:00.000Z"),
    rng: () => 0,
    sleep: async () => {},
    registro: { active: true, ferramentas: ["crm_create_lead"], efeitos: effects },
    send,
  };
  return { result: runBeforeSend(args), send };
}

describe("record reaches the context of the actual sending chain", () => {
  it.each([undefined, "falhou", "incerto"] as const)(
    "no confirmed effect (%s), the assertion does not call the transport",
    async (outcome) => {
      const { result, send } = trySend(STATEMENT, outcome);
      const r = await result;
      expect(r.status).toBe("vetoed");
      expect(send).not.toHaveBeenCalled();
      if (r.status !== "vetoed") throw new Error("esperava veto da cadeia real");
      expect(r.gate).toBe("registro_sem_efeito");
      expect(r.code).toBe("registro_afirmado_sem_efeito");
    },
  );

  it("positive control: confirmed effect allows the same statement once", async () => {
    const { result, send } = trySend(STATEMENT, "produziu_efeito");
    const r = await result;
    expect(r.status).toBe("sent");
    expect(send).toHaveBeenCalledExactlyOnceWith(STATEMENT);
    expect(r.trace).toContainEqual({ gate: "registro_sem_efeito", verdict: "pass" });
  });

  it.each(["Seu interesse será registrado.", "Seu interesse pode ser registrado."])(
    "future/possibility without effect does not affirm completed record: %s",
    async (body) => {
      const { result, send } = trySend(body);
      expect((await result).status).toBe("sent");
      expect(send).toHaveBeenCalledExactlyOnceWith(body);
    },
  );
});
