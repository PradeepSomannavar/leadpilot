import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  reconcileSessions,
  redriveQueued,
  type WatchdogConfig,
} from "@/lib/agent-engine/edge/crm/session-reconciler";
import { createLogger } from "@/lib/agent-engine/obs/logger";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:invariants` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});
const log = createLogger();

const ORG = "bbbbbbbb-0000-4000-8000-000000000001";
const CONTACT = "bbbbbbbb-0000-4000-8000-000000000002";
const SESSION = "bbbbbbbb-0000-4000-8000-000000000003";
const CONV = "bbbbbbbb-0000-4000-8000-000000000004";
const QUEUED_MSG = "bbbbbbbb-0000-4000-8000-000000000005";
const WAHA_SESSION_NAME = "watchdog-proof-session";
const NOWEB_ID = "3EB0WATCHDOGPROOF";

let wahaMock: http.Server;
let wahaPort = 0;
const sendTextCalls: Array<{ session: string; chatId: string; text: string }> = [];
const nextResponsesOfSendText: unknown[] = [];
const startCalls: string[] = [];
const wahaStatusByName: Record<string, string> = { [WAHA_SESSION_NAME]: "WORKING" };
const STOPPED_SESSION = "bbbbbbbb-0000-4000-8000-000000000006";
const STOPPED_NAME = "watchdog-stopped-session";

function watchdogCfg(): WatchdogConfig {
  return {
    wahaBaseUrl: `http://127.0.0.1:${wahaPort}`,
    wahaApiKey: "test-key",
    intervalMs: 1000,
    redriveMinAgeMs: 0,
    redriveBatchSize: 10,
    redriveSpacingMs: 1,
  };
}

beforeAll(async () => {


  wahaMock = http.createServer((req, res) => {
    const start = req.method === "POST" ? req.url?.match(/^\/api\/sessions\/([^/]+)\/start/) : null;
    if (start) {
      const name = decodeURIComponent(start[1] ?? "");
      startCalls.push(name);
      wahaStatusByName[name] = "STARTING";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "STARTING" }));
      return;
    }
    if (req.method === "GET" && req.url?.startsWith("/api/sessions")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify(
          Object.entries(wahaStatusByName).map(([name, status]) => ({ name, status })),
        ),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/api/sendText") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        sendTextCalls.push(JSON.parse(body) as (typeof sendTextCalls)[number]);
        res.writeHead(201, { "content-type": "application/json" });
        res.end(
          JSON.stringify(nextResponsesOfSendText.shift() ?? { id: { id: NOWEB_ID }, timestamp: 1 }),
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolves) => wahaMock.listen(0, "127.0.0.1", resolves));
  const addr = wahaMock.address();
  wahaPort = typeof addr === "object" && addr !== null ? addr.port : 0;

  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'wd-proof', 'Watchdog Proof', 'Watchdog Proof') on conflict (id) do nothing`,
    [ORG],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Carlos Prova', '+5511900000002') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );

  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'STARTING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG, WAHA_SESSION_NAME],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
    [CONV, ORG, CONTACT, SESSION],
  );
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                           type, direction, status, body, sent_via, sent_at, metadata)
     values ($1, $2, $3, $4, $5, 'text', 'outbound', 'queued', 'resposta presa do agente', 'ai', now(),
             '{"queued_reason":"channel_session_not_working"}')
     on conflict (id) do nothing`,
    [QUEUED_MSG, ORG, CONV, SESSION, CONTACT],
  );
  await pool.query(
    `delete from messages where status = 'queued' and sent_via = 'ai' and organization_id <> $1`,
    [ORG],
  );
});

afterAll(async () => {
  await new Promise<void>((resolves) => wahaMock.close(() => resolves()));
  await pool.end();
});

describe("4A-2 — watchdog reconciles mirror and resends queued", () => {
  it("reconciling: mirror STARTING becomes WORKING (source = real WAHA)", async () => {
    const fixed = await reconcileSessions(pool, watchdogCfg(), log);
    expect(fixed).toBeGreaterThanOrEqual(1);

    const { rows } = await pool.query(
      "select status from channel_sessions where id = $1",
      [SESSION],
    );
    expect(rows[0]!.status).toBe("WORKING");
  });

  it("resume session STOPPED — credential on disk, without asking for QR", async () => {
    wahaStatusByName[STOPPED_NAME] = "STOPPED";
    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
       values ($1, $2, $3, 'STOPPED', '\\x00'::bytea) on conflict (id) do nothing`,
      [STOPPED_SESSION, ORG, STOPPED_NAME],
    );
    startCalls.length = 0;

    const fixed = await reconcileSessions(pool, watchdogCfg(), log);
    expect(fixed).toBeGreaterThanOrEqual(1);
    expect(startCalls).toEqual([STOPPED_NAME]);

    const { rows } = await pool.query("select status from channel_sessions where id = $1", [
      STOPPED_SESSION,
    ]);
    expect(rows[0]!.status).toBe("STARTING");
  });

  it("redrive: the queued leaves sent WITH external_id (shape NOWEB parsed)", async () => {
    const redriven = await redriveQueued(pool, watchdogCfg(), log);
    expect(redriven).toBe(1);


    expect(sendTextCalls).toHaveLength(1);
    expect(sendTextCalls[0]).toMatchObject({
      session: WAHA_SESSION_NAME,
      text: "resposta presa do agente",
    });

    const { rows } = await pool.query(
      "select status, external_id, metadata->>'redrive' as redrive from messages where id = $1",
      [QUEUED_MSG],
    );
    expect(rows[0]).toMatchObject({ status: "sent", external_id: NOWEB_ID, redrive: "watchdog" });
  });

  it("idempotence: second tick does not resend (nothing else queued)", async () => {
    const redriven = await redriveQueued(pool, watchdogCfg(), log);
    expect(redriven).toBe(0);
    expect(sendTextCalls).toHaveLength(1);
  });

  it("pre-go-live: tester receives the resubmission, but removing it blocks the next queued", async () => {
    await pool.query(
      `update channel_sessions set metadata = '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live","ai_test_phone_numbers":["+5511900000002"]}'
       where id = $1 and organization_id = $2`,
      [SESSION, ORG],
    );
    await pool.query("update messages set status = 'queued', external_id = null where id = $1", [QUEUED_MSG]);
    sendTextCalls.length = 0;
    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(1);
    expect(sendTextCalls).toHaveLength(1);


    await pool.query("update messages set status = 'queued', external_id = null where id = $1", [QUEUED_MSG]);
    await pool.query(
      `update channel_sessions set metadata = jsonb_set(metadata, '{ai_test_phone_numbers}', '[]')
       where id = $1 and organization_id = $2`,
      [SESSION, ORG],
    );
    sendTextCalls.length = 0;
    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(0);
    expect(sendTextCalls).toHaveLength(0);
    const { rows } = await pool.query("select status, error_code from messages where id = $1", [QUEUED_MSG]);
    expect(rows[0]).toMatchObject({ status: "failed", error_code: "pre_go_live" });


    await pool.query(
      `update channel_sessions set metadata = jsonb_set(metadata, '{ai_gate}', '"open"') where id = $1`,
      [SESSION],
    );
    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(0);
    expect(sendTextCalls).toHaveLength(0);
  });
});

describe("resending does not leave the echo of the message itself duplicated", () => {

  const CHATDOCONTACT = "5511900000002@c.us";
  const PREY_NOWEB = "bbbbbbbb-0000-4000-8000-000000000007";
  const ECO_NOWEB = "bbbbbbbb-0000-4000-8000-000000000008";
  const TYPED_IN_PHONE = "bbbbbbbb-0000-4000-8000-000000000009";
  const CONTACT_2 = "bbbbbbbb-0000-4000-8000-00000000000a";
  const CONV_2 = "bbbbbbbb-0000-4000-8000-00000000000b";
  const PRESAOTHERCONVERSATION = "bbbbbbbb-0000-4000-8000-00000000000c";
  const ROWOTHERCONVERSATION = "bbbbbbbb-0000-4000-8000-00000000000d";
  const PREY_WEBJS = "bbbbbbbb-0000-4000-8000-00000000000e";
  const ECO_WEBJS = "bbbbbbbb-0000-4000-8000-00000000000f";

  async function insertPrey(id: string, body: string): Promise<void> {
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                             type, direction, status, body, sent_via, sent_at, metadata)
       values ($1, $2, $3, $4, $5, 'text', 'outbound', 'queued', $6, 'ai', now(),
               '{"queued_reason":"channel_session_not_working"}')`,
      [id, ORG, CONV, SESSION, CONTACT, body],
    );
  }

  async function insertOfPhone(
    id: string,
    conversation: string,
    contact: string,
    externalId: string,
    body: string,
  ): Promise<void> {
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                             external_id, type, direction, status, body, sent_via, sent_at, metadata)
       values ($1, $2, $3, $4, $5, $6, 'text', 'outbound', 'sent', $7, 'external_device', now(),
               '{"fromMe":true}')`,
      [id, ORG, conversation, SESSION, contact, externalId, body],
    );
  }

  async function rowsWith(conversation: string, body: string) {
    const { rows } = await pool.query<{
      id: string;
      sent_via: string;
      status: string;
      external_id: string | null;
    }>(
      `select id, sent_via, status, external_id from messages
       where organization_id = $1 and conversation_id = $2 and body = $3`,
      [ORG, conversation, body],
    );
    return rows;
  }

  it("NOWEB: the echo that arrived BEFORE the forwarding does not leave the phrase duplicated", async () => {
    const sentence = "o horário das 15h está confirmado";
    const id = "3EB0ECOANTESDOREENVIO";
    await insertPrey(PREY_NOWEB, sentence);
    await insertOfPhone(ECO_NOWEB, CONV, CONTACT, `true_${CHATDOCONTACT}_${id}`, sentence);
    await insertOfPhone(
      TYPED_IN_PHONE,
      CONV,
      CONTACT,
      `true_${CHATDOCONTACT}_3EB0DIGITADANOCELULAR`,
      "já separei o pedido",
    );
    nextResponsesOfSendText.push({ id: { id } });

    const before = sendTextCalls.length;
    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(1);
    expect(sendTextCalls).toHaveLength(before + 1);

    expect(sendTextCalls[sendTextCalls.length - 1]!.chatId).toBe(CHATDOCONTACT);

    const rowsLocal = await rowsWith(CONV, sentence);
    expect(rowsLocal, "a mesma frase ficou duas vezes na conversa").toHaveLength(1);
    expect(rowsLocal[0]).toMatchObject({ id: PREY_NOWEB, sent_via: "ai", status: "sent", external_id: id });

    expect(
      await rowsWith(CONV, "já separei o pedido"),
      "a limpeza apagou a mensagem que o dono digitou no celular",
    ).toHaveLength(1);
  });

  it("the echo is only searched for in the forwarding conversation — line of ANOTHER conversation is not played", async () => {
    const sentence = "segue o orçamento";
    const id = "3EB0OUTRACONVERSA";
    await pool.query(
      `insert into contacts (id, organization_id, name, phone_number)
       values ($1, $2, 'Outra Pessoa', '+5511900000003') on conflict (id) do nothing`,
      [CONTACT_2, ORG],
    );
    await pool.query(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
       values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
      [CONV_2, ORG, CONTACT_2, SESSION],
    );
    await insertPrey(PRESAOTHERCONVERSATION, sentence);
    await insertOfPhone(ROWOTHERCONVERSATION, CONV_2, CONTACT_2, `true_${CHATDOCONTACT}_${id}`, sentence);
    nextResponsesOfSendText.push({ id: { id } });

    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(1);

    expect(await rowsWith(CONV_2, sentence), "o reenvio apagou linha de outra conversa").toHaveLength(1);
  });

  it("WEBJS: echo with the SAME id does not queued the message — and the next tick does not resend", async () => {
    const sentence = "pode passar para retirar amanhã";
    const serializado = `true_${CHATDOCONTACT}_3EB0WEBJSMESMOID`;
    const bare = "3EB0WEBJSMESMOID";
    await insertPrey(PREY_WEBJS, sentence);
    await insertOfPhone(ECO_WEBJS, CONV, CONTACT, bare, sentence);
    nextResponsesOfSendText.push({ id: { _serialized: serializado } });

    const before = sendTextCalls.length;
    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(1);

    const rowsLocal = await rowsWith(CONV, sentence);
    expect(rowsLocal, "a mesma frase ficou duas vezes na conversa").toHaveLength(1);
    expect(rowsLocal[0]).toMatchObject({
      id: PREY_WEBJS,
      sent_via: "ai",
      status: "sent",


      external_id: bare,
    });

    expect(await redriveQueued(pool, watchdogCfg(), log)).toBe(0);
    expect(sendTextCalls, "o cliente recebeu a mesma mensagem de novo").toHaveLength(before + 1);
  });
});
