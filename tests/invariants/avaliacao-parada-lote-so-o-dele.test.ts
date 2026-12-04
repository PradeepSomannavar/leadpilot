import { execFileSync } from "node:child_process";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { applyScheduleFollowup } from "@/lib/agent-engine/agent/schedule-followup";
import { scheduleCronJob } from "@/lib/agent-engine/cron/scheduler";

import { CENARIOS, telefoneDaExecucao } from "../../scripts/lib/avaliacao-parada-apos-envio";
import {
  cancelarRetornosDoLote,
  gastoDoLote,
  MOTIVO_DO_CANCELAMENTO,
  NOME_DO_AGENTE,
} from "../../scripts/lib/avaliacao-parada-apos-envio-pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const containerName: string = container;
const port = process.env.TEST_DB_PORT ?? "54329";

function psql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "a7a1b0b0-0000-4000-8000-000000000001";
const AGENT_B = "a7a1b0b0-0000-4000-8000-0000000000b1";
const AGENT_C = "a7a1b0b0-0000-4000-8000-0000000000c1";
const SESSION = "e2e-radar-session";
const S_2 = CENARIOS.find((c) => c.id === "S2-casos-off")!;
const OF_BATCH = "a7a1b0b0-0000-4000-8000-000000000a01";
const DEOTHERLOTE = "a7a1b0b0-0000-4000-8000-000000000a02";
const OF_BATCH_CEGO = "a7a1b0b0-0000-4000-8000-000000000a03";
const OF_BATCH_2 = "a7a1b0b0-0000-4000-8000-000000000a04";
const OTHER = "a7a1b0b0-0000-4000-8000-000000000a05";
const SINCE = new Date("2026-11-03T12:00:00Z");
const after = (min: number) => new Date(SINCE.getTime() + min * 60_000).toISOString();

let pool: pg.Pool;

beforeAll(() => {
  psql(`
    insert into organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'aval-parada', 'Avaliação', 'Avaliação');
    insert into channel_sessions (organization_id, waha_session_name, display_name, status, webhook_secret_encrypted)
    values ('${ORG}', '${SESSION}', 'Avaliação da parada', 'WORKING', '\\x00');
    insert into ai_agents (id, organization_id, name, system_prompt) values
      ('${AGENT_B}', '${ORG}', '${NOME_DO_AGENTE}', 'p'),
      ('${AGENT_C}', '${ORG}', 'Avaliação de tokens — clinica', 'p');
    insert into contacts (id, organization_id, name, phone_number) values
      ('${OF_BATCH}', '${ORG}', 'lote 89', '+${telefoneDaExecucao(89, S_2, "off", 1)}'),
      ('${DEOTHERLOTE}', '${ORG}', 'lote 90', '+${telefoneDaExecucao(90, S_2, "off", 1)}'),
      ('${OF_BATCH_CEGO}', '${ORG}', 'lote 88', '+${telefoneDaExecucao(88, S_2, "off", 1)}'),
      ('${OF_BATCH_2}', '${ORG}', 'lote 89 #2', '+${telefoneDaExecucao(89, S_2, "observe", 2)}'),
      ('${OTHER}', '${ORG}', 'cliente de verdade', '+5531999990000');

    insert into llm_calls (organization_id, purpose, provider, model, contact_id, agent_id, input_tokens, output_tokens, cost_cents, created_at) values
      -- do lote 89: o turno do contato, e o sentimento do agente B sem contato
      ('${ORG}', 'agent_turn', 'openai', 'gpt-5.6-luna', '${OF_BATCH}', '${AGENT_B}', 900, 40, 10, '${after(1)}'),
      ('${ORG}', 'sentiment_classify', 'openai', 'gpt-5.6-luna', null, '${AGENT_B}', 200, 5, 3, '${after(2)}'),
      -- do agente B, mas de antes deste executar
      ('${ORG}', 'sentiment_classify', 'openai', 'gpt-5.6-luna', null, '${AGENT_B}', 200, 5, 7, '${after(-5)}'),
      -- da prévia do C/F5: com o agente dela, e os auxiliares sem agente — um deles CEGO
      ('${ORG}', 'agent_preview', 'anthropic', 'claude-sonnet-4-6', null, '${AGENT_C}', 9000, 300, 100, '${after(3)}'),
      ('${ORG}', 'checkpoint', 'anthropic', 'claude-sonnet-4-6', null, null, 4000, 200, 50, '${after(3)}'),
      ('${ORG}', 'promise_semantic', 'anthropic', 'claude-sonnet-4-6', null, null, 500, 20, null, '${after(4)}'),
      -- de outro lote
      ('${ORG}', 'agent_turn', 'openai', 'gpt-5.6-luna', '${DEOTHERLOTE}', '${AGENT_B}', 900, 40, 1000, '${after(1)}'),
      -- do lote 88: tokens sem custo
      ('${ORG}', 'agent_turn', 'openai', 'gpt-5.6-luna', '${OF_BATCH_CEGO}', '${AGENT_B}', 900, 40, null, '${after(1)}');
  `);
  pool = new pg.Pool({ connectionString: `postgres://postgres:postgres@127.0.0.1:${port}/postgres`, max: 2 });
});

afterAll(async () => {
  await pool?.end();
});

describe("stop lot ceiling — adds only what is in the lot", () => {
  it("batch contact and rated agent non-contact enter; the preview of another agent, not", async () => {

    expect(await gastoDoLote(pool, 89, SINCE, SESSION)).toEqual({ centavos: 13, chamadasCegas: 0 });
  });

  it("lot call with tokens and no cost continues to blind the ceiling (closed failure)", async () => {
    const g = await gastoDoLote(pool, 88, SINCE, SESSION);
    expect(g.chamadasCegas).toBe(1);
  });
});

describe("batch returns — canceled by product rule, only those in the batch", () => {
  it("cancels returns from batch contacts and leaves the rest scheduled", async () => {
    const now = new Date();
    const inTwoDays = new Date(now.getTime() + 2 * 86_400_000).toISOString();
    const window = { minAheadMs: 300_000, maxAheadMs: 15_552_000_000, staggerWindowMs: 0 };
    for (const contact of [OF_BATCH, OF_BATCH_2, DEOTHERLOTE, OTHER]) {
      const r = await applyScheduleFollowup(
        pool,
        { clock: () => now, knobs: window },
        { tenantId: ORG, leadId: contact, agentId: AGENT_B },
        { reason: "cliente pediu para chamar amanhã às 10h", promised_at: inTwoDays, promise: "te chamo amanhã às 10h", context_snapshot: null },
      );
      expect(r.ok).toBe(true);
    }

    await scheduleCronJob(pool, ORG, { leadId: OF_BATCH, spec: { kind: "every", intervalMs: 3_600_000 }, jobKind: "watchdog", staggerWindowMs: 0 });

    expect(await cancelarRetornosDoLote(pool, 89, now)).toBe(2);
    expect(await cancelarRetornosDoLote(pool, 89, now)).toBe(0);

    const rows = psql(`
      select c.name || '|' || j.job_kind || '|' || j.enabled::text || '|' || coalesce(j.cancel_reason, '-') || '|' || (j.cancelled_at is not null)::text
        from cron_jobs j join contacts c on c.id = j.contact_id
       where j.organization_id = '${ORG}';
    `).split("\n");
    expect(rows.sort()).toEqual(
      [
        `lote 89|followup_turn|false|${MOTIVO_DO_CANCELAMENTO}|true`,
        `lote 89 #2|followup_turn|false|${MOTIVO_DO_CANCELAMENTO}|true`,
        "lote 89|watchdog|true|-|false",
        "lote 90|followup_turn|true|-|false",
        "cliente de verdade|followup_turn|true|-|false",
      ].sort(),
    );
  });
});
