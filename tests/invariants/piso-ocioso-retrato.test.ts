import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { CANAIS_QUE_RESPONDEM_ANTES } from "@/lib/channels/capabilities";
import { esquecerRetrato, recursoTemTrabalho, type RecursoDoCron } from "@/lib/cron/piso-ocioso";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 2,
});
afterAll(() => pool.end());
beforeEach(() => esquecerRetrato());

const QUEUES: RecursoDoCron[] = [
  "fila_de_soneca",
  "mensagem_presa",
  "ligacao_presa",
  "redacao_de_storage",
  "devolucao_de_handoff",
  "devolucao_ao_rodizio",
  "canal_vigiado",
  "mcp_a_revogar",
  "lembrete_de_tarefa",
  "lembrete_de_agenda",
  "roteamento",
];

async function reading(resource: RecursoDoCron): Promise<boolean> {
  esquecerRetrato();
  return recursoTemTrabalho(resource, Date.now(), pool);
}


async function withoutFk(sql: string, params: unknown[]): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("set session_replication_role = replica");
    await c.query(sql, params);
  } finally {
    await c.query("set session_replication_role = origin");
    c.release();
  }
}

describe("portrait of the idle floor against the baseline", () => {
  it("newly installed bank: the query executes and the queues are empty", async () => {
    for (const resource of QUEUES) {
      expect({ recurso: resource, emUso: await reading(resource) }).toEqual({ recurso: resource, emUso: false });
    }
  });

  it("open sender notice with no future commitment keeps the agenda agreed", async () => {
    const org = randomUUID();
    const notice = randomUUID();
    await withoutFk(
      `insert into agent_inbox_items (id, organization_id, kind, title, ref_kind, ref_id, status)
       values ($1, $2, 'other', 'remetente', 'agenda_reminder_sender', $3, 'open')`,
      [notice, org, randomUUID()],
    );
    try {
      expect(await reading("lembrete_de_agenda")).toBe(true);

      await pool.query("select public.fn_resolver_avisos_de_lembrete_expirados()");
      expect(await reading("lembrete_de_agenda")).toBe(false);
    } finally {
      await pool.query("delete from agent_inbox_items where id = $1", [notice]);
    }
  });

  it("call ringing for more than 3 minutes keeps recover-stuck-calls awake; the recent and the closed", async () => {
    const prey = randomUUID();
    const recent = randomUUID();
    const org = randomUUID();
    const insert = (id: string, status: string, age: string) =>
      withoutFk(
        `insert into voice_calls (id, organization_id, channel_session_id, wacalls_call_id, direction, peer_phone, status, created_at)
         values ($1, $2, $3, $4, 'inbound', '5511999990000', $5, now() - $6::interval)`,
        [id, org, randomUUID(), id, status, age],
      );
    try {
      await insert(recent, "ringing", "1 minute");
      expect(await reading("ligacao_presa")).toBe(false);
      await insert(prey, "ringing", "4 minutes");
      expect(await reading("ligacao_presa")).toBe(true);

      await pool.query("update voice_calls set status = 'ended' where id = $1", [prey]);
      expect(await reading("ligacao_presa")).toBe(false);
    } finally {
      await pool.query("delete from voice_calls where id = any($1::uuid[])", [[prey, recent]]);
    }
  });

  it("outbound `queued` between 10 min and 25 h keeps recover-stuck-messages awake; the recent, the old and the inbound do not", async () => {


    const id = randomUUID();
    const org = randomUUID();
    const insert = (direction: string, age: string) =>
      withoutFk(
        `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id, direction, type, status, created_at)
         values ($1, $2, $3, $4, $5, $6, 'text', 'queued', now() - $7::interval)`,
        [id, org, randomUUID(), randomUUID(), randomUUID(), direction, age],
      );
    const clear = () => pool.query("delete from messages where id = $1", [id]);
    try {
      await insert("outbound", "5 minutes");
      expect(await reading("mensagem_presa")).toBe(false);
      await clear();

      await insert("outbound", "26 hours");
      expect(await reading("mensagem_presa")).toBe(false);
      await clear();

      await insert("inbound", "1 hour");
      expect(await reading("mensagem_presa")).toBe(false);
      await clear();

      await insert("outbound", "1 hour");
      expect(await reading("mensagem_presa")).toBe(true);
    } finally {
      await clear();
    }
  });

  it("input accepted without outcome keeps webhook-replay awake; the one for the capture and the one outside the window", async () => {
    const channel = String(CANAIS_QUE_RESPONDEM_ANTES[0]);
    const accept = randomUUID();
    const capture = randomUUID();
    const old = randomUUID();
    const insert = (id: string, provider: string, age: string) =>
      withoutFk(
        `insert into webhook_events_log (id, organization_id, provider, raw_body, valid_signature, status, received_at)
         values ($1, $2, $3, '{}', true, 'received', now() - $4::interval)`,
        [id, randomUUID(), provider, age],
      );
    try {
      await insert(capture, "generic", "1 minute");
      expect(await reading("webhook_replay")).toBe(false);
      await insert(accept, channel, "1 minute");
      expect(await reading("webhook_replay")).toBe(true);

      await pool.query("update webhook_events_log set status = 'processed' where id = $1", [accept]);
      expect(await reading("webhook_replay")).toBe(false);

      await insert(old, channel, "7 hours");
      expect(await reading("webhook_replay")).toBe(true);
    } finally {
      await pool.query("delete from webhook_events_log where id = any($1::uuid[])", [[accept, capture, old]]);
    }
  });

  it("queued routing event keeps the routing-worker awake — the recent one on `processing` does not", async () => {
    const insert = async (status: string, age: string): Promise<string> => {
      const id = randomUUID();
      await withoutFk(
        `insert into event_log (id, organization_id, event_type, entity_kind, status, created_at, updated_at)
         values ($1, $2, 'conversation.routing_requested', 'conversation', $3, now() - $4::interval, now() - $4::interval)`,
        [id, randomUUID(), status, age],
      );
      return id;
    };
    const clear = (id: string) => pool.query("delete from event_log where id = $1", [id]);

    const completed = await insert("done", "1 minute");
    try {
      expect(await reading("roteamento")).toBe(false);
    } finally {
      await clear(completed);
    }

    const inQueue = await insert("pending", "1 minute");
    try {
      expect(await reading("roteamento")).toBe(true);
    } finally {
      await clear(inQueue);
    }

    const processingNow = await insert("processing", "1 minute");
    try {
      expect(await reading("roteamento")).toBe(false);
    } finally {
      await clear(processingNow);
    }

    const processingStuck = await insert("processing", "6 minutes");
    try {
      expect(await reading("roteamento")).toBe(true);
    } finally {
      await clear(processingStuck);
    }
  });

  it("MCP authorization request expired more than a day ago keeps the revocation agreed", async () => {
    const id = "a".repeat(43);
    await withoutFk(
      `insert into mcp_oauth_pedidos
         (id, organization_id, servidor_id, contact_id, code_verifier_encrypted, code_verifier_iv, code_verifier_tag, expira_em)
       values ($1, $2, $3, $4, '\\x00', '\\x00', '\\x00', now() - interval '2 days')`,
      [id, randomUUID(), randomUUID(), randomUUID()],
    );
    try {
      expect(await reading("mcp_a_revogar")).toBe(true);
    } finally {
      await pool.query("delete from mcp_oauth_pedidos where id = $1", [id]);
    }
    expect(await reading("mcp_a_revogar")).toBe(false);
  });
});
