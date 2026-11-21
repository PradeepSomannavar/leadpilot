import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { drainTick } from "@/lib/agent-engine/edge/crm/drain";

const KNOBS = { batchSize: 10, intervalMs: 0, idleIntervalMs: 0, debounceMs: 0, reapTimeoutMs: 60_000 };
const ORG = "abcd0000-0000-4000-8000-000000000001";
const MOTIVO = "insert or update on table job_queue violates foreign key constraint";

interface Chamada {
  sql: string;
  params: unknown[];
}

function evento(attempts: number) {
  return {
    id: "ev-1",
    organization_id: ORG,
    attempts,
    created_at: new Date().toISOString(),
    payload: {
      conversation_id: "11111111-1111-4111-8111-111111111111",
      contact_id: "22222222-2222-4222-8222-222222222222",
      channel_session_id: "33333333-3333-4333-8333-333333333333",
      inbound_message_id: "44444444-4444-4444-8444-444444444444",
    },
  };
}

function poolQueFalha(attempts: number, opts: { avisoFalha?: boolean } = {}) {
  const chamadas: Chamada[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    chamadas.push({ sql, params });
    if (sql.includes("returning e.id")) return { rows: [evento(attempts)] };
    if (sql.includes("ai_dispatch_mode")) throw new Error(MOTIVO);
    if (sql.includes("insert into agent_inbox_items")) {
      if (opts.avisoFalha) throw new Error("Connection terminated unexpectedly");
      return { rows: [{ id: "aviso-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as unknown as pg.Pool, chamadas };
}

function log() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

const avisos = (chamadas: Chamada[]) =>
  chamadas.filter((c) => c.sql.includes("insert into agent_inbox_items"));

describe("drainTick — o despacho que morre abre `event_dead` na Central", () => {
  it("na 5ª tentativa, marca dead E abre o aviso, com a organização da LINHA e o motivo", async () => {
    const { pool, chamadas } = poolQueFalha(5);

    await drainTick(pool, KNOBS, log() as never);

    const morte = chamadas.find((c) => c.sql.includes("last_error = $3"));
    expect(morte?.params[1], "o evento não foi dado como morto").toBe("dead");

    const [aviso] = avisos(chamadas);
    expect(aviso, "o despacho da IA morreu e ninguém ficou sabendo").toBeDefined();
    const [organizacao, kind, severidade, titulo, corpo] = aviso!.params as string[];
    expect({ organizacao, kind, severidade }).toEqual({
      organizacao: ORG,
      kind: "event_dead",
      severidade: "critical",
    });
    expect(titulo).toBe("The AI stopped replying to a customer message");
    expect(corpo).toContain(MOTIVO);
    expect(corpo).toContain("Inbox");
    // O corpo só pede o que a tela oferece: não há tela de eventos nem botão de
    // reprocessar.
    expect(corpo).not.toMatch(/reprocess/i);
  });

  it("o aviso usa o dedupe por KIND E TÍTULO — um aberto por organização, que outro event_dead não cala", async () => {
    const { pool, chamadas } = poolQueFalha(5);

    await drainTick(pool, KNOBS, log() as never);

    const [aviso] = avisos(chamadas);
    expect(aviso!.sql).toMatch(/where not exists/);
    expect(aviso!.params[7], "dedupe por kind+ref: cada morte abriria um aviso").toBe(false);
    expect(aviso!.params[8], "dedupe só por kind: o aviso de mídia aberto cala este").toBe(true);
  });

  it("falha que ainda VAI tentar de novo não avisa (controle)", async () => {
    const { pool, chamadas } = poolQueFalha(2);

    await drainTick(pool, KNOBS, log() as never);

    const reagendado = chamadas.find((c) => c.sql.includes("last_error = $3"));
    expect(reagendado?.params[1]).toBe("pending");
    expect(avisos(chamadas), "avisou antes de o evento morrer — cinco avisos por despacho").toHaveLength(0);
  });

  it("aviso que falha não derruba o tick — e fica no log", async () => {
    const { pool } = poolQueFalha(5, { avisoFalha: true });
    const l = log();

    await expect(drainTick(pool, KNOBS, l as never)).resolves.toBe(1);
    expect(l.error).toHaveBeenCalledWith(
      "drain: aviso de despacho morto falhou",
      expect.objectContaining({ event_id: "ev-1" }),
    );
  });
});
