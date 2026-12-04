import http from "node:http";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelSendResult } from "@/lib/agent-engine/channel-adapter";
import { pgSendLedger, sendWithLedger } from "@/lib/agent-engine/edge/crm/send-ledger";
import { redriveQueued } from "@/lib/agent-engine/edge/crm/session-reconciler";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { audit } from "@/lib/audit";
import {
  contarEnvioAutomatico,
  desfazerContagem,
  enviarComSaidaConfiguravel,
} from "@/lib/prospecting/saida-configuravel";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const auditMock = vi.mocked(audit);

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
});
afterAll(() => pool.end());

type Modo = "first_message" | "second_message";

async function newOrganization(): Promise<string> {
  const org = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Saída','Saída')",
    [org, `saida-cfg-${org.slice(0, 8)}`],
  );
  return org;
}


async function candidate(org: string, modo: Modo) {
  const contact = randomUUID();
  const session = randomUUID();
  const conversation = randomUUID();
  const campaign = randomUUID();
  const id = randomUUID();
  await pool.query(
    "insert into contacts(id,organization_id,name,phone_number) values($1,$2,'Contato',$3)",
    [contact, org, `+55119${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await pool.query(
    "insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted) values($1,$2,$3,'\\x00'::bytea)",
    [session, org, `saida-${session.slice(0, 8)}`],
  );
  await pool.query(
    "insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')",
    [conversation, org, contact, session],
  );


  await pool.query(
    "insert into prospecting_campaigns(id,organization_id,request_id,name,search,config,status) values($1,$2,$3,'c','{}',$4,'paused')",
    [campaign, org, randomUUID(), JSON.stringify({ exit_offer: modo })],
  );
  await pool.query(
    `insert into prospecting_candidates(id,organization_id,campaign_id,conversation_id,contact_id,status,place_id,data,automatic_sends)
     values($1,$2,$3,$4,$5,'sent',$6,'{"name":"Empresa"}',1)`,
    [id, org, campaign, conversation, contact, `place-${id.slice(0, 8)}`],
  );
  return { id, conversa: conversation, contato: contact, sessao: session };
}

async function state(org: string, id: string) {
  const { rows } = await pool.query<{ automatic_sends: number; exit_offered_at: Date | null }>(
    "select automatic_sends, exit_offered_at from prospecting_candidates where organization_id=$1 and id=$2",
    [org, id],
  );
  return rows[0]!;
}

describe("configurable output — count and reserve (real bank)", () => {
  it("2nd message: the 1st sending after opening leads to the output; the following no", async () => {
    const org = await newOrganization();
    const c = await candidate(org, "second_message");
    const r1 = await contarEnvioAutomatico(pool, org, c.conversa);
    expect(r1).toMatchObject({ candidatoId: c.id, levaASaida: true, numeroDaMensagem: 2 });
    expect(r1!.reservadaEm).not.toBeNull();
    const r2 = await contarEnvioAutomatico(pool, org, c.conversa);
    expect(r2).toMatchObject({ levaASaida: false, numeroDaMensagem: 3, reservadaEm: null });
  });

  it("undoing the count you reserved returns the reservation and the count", async () => {
    const org = await newOrganization();
    const c = await candidate(org, "second_message");
    const r = await contarEnvioAutomatico(pool, org, c.conversa);
    expect(r!.levaASaida).toBe(true);
    await desfazerContagem(pool, org, c.id, r!.reservadaEm);
    expect(await state(org, c.id)).toEqual({ automatic_sends: 1, exit_offered_at: null });

    expect((await contarEnvioAutomatico(pool, org, c.conversa))!.levaASaida).toBe(true);
  });

  it("Undoing a count that you did NOT reserve does not erase the reservation for another shipment", async () => {
    const org = await newOrganization();
    const c = await candidate(org, "second_message");
    await contarEnvioAutomatico(pool, org, c.conversa);
    const r2 = await contarEnvioAutomatico(pool, org, c.conversa);
    await desfazerContagem(pool, org, c.id, r2!.reservadaEm);
    const e = await state(org, c.id);
    expect(e.automatic_sends).toBe(2);
    expect(e.exit_offered_at).not.toBeNull();
  });

  it("organization B does not count or touch the candidate from organization A", async () => {
    const orgLocal = await newOrganization();
    const orgB = await newOrganization();
    const c = await candidate(orgLocal, "second_message");
    const before = await state(orgLocal, c.id);
    expect(await contarEnvioAutomatico(pool, orgB, c.conversa)).toBeNull();
    await desfazerContagem(pool, orgB, c.id, null);
    expect(await state(orgLocal, c.id)).toEqual(before);
  });

  it("campaign in standard mode (1st message) never counts", async () => {
    const org = await newOrganization();
    const c = await candidate(org, "first_message");
    expect(await contarEnvioAutomatico(pool, org, c.conversa)).toBeNull();
    expect((await state(org, c.id)).automatic_sends).toBe(1);
  });
});

describe("configurable output — once per message, from send to delivery (real bank)", () => {
  const log = createLogger();
  let waha: http.Server;
  let wahaPort = 0;
  const deliveredByWatchdog: Array<{ session: string; text: string }> = [];

  beforeAll(async () => {
    waha = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        if (req.method === "POST" && req.url === "/api/sendText") {
          deliveredByWatchdog.push(JSON.parse(body) as { session: string; text: string });
          res.writeHead(201, { "content-type": "application/json" });
          res.end(JSON.stringify({ id: { id: `3EB0${randomUUID().slice(0, 8)}` }, timestamp: 1 }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise<void>((resolves) => waha.listen(0, "127.0.0.1", resolves));
    const addr = waha.address();
    wahaPort = typeof addr === "object" && addr !== null ? addr.port : 0;
  });
  afterAll(() => new Promise<void>((resolves) => waha.close(() => resolves())));
  beforeEach(() => auditMock.mockClear());

  const watchdog = () =>
    redriveQueued(
      pool,
      {
        wahaBaseUrl: `http://127.0.0.1:${wahaPort}`,
        wahaApiKey: "k",
        intervalMs: 1000,
        redriveMinAgeMs: 0,
        redriveBatchSize: 50,
        redriveSpacingMs: 1,
      },
      log,
    );

  type Candidate = Awaited<ReturnType<typeof candidate>>;

  async function scenario() {
    const org = await newOrganization();
    const c = await candidate(org, "second_message");

    await pool.query(
      "update channel_sessions set status='WORKING' where organization_id=$1 and id=$2",
      [org, c.sessao],
    );
    return { org, c };
  }

  async function job(org: string, c: Candidate, kind: "inbound_turn" | "followup_turn") {
    const { rows } = await pool.query<{ id: string }>(
      "insert into job_queue(organization_id,kind,contact_id) values($1,$2,$3) returning id",
      [org, kind, c.contato],
    );
    return rows[0]!.id;
  }


  async function attempt(
    org: string,
    c: Candidate,
    jobId: string,
    outcome: "sent" | "queued" | "failed",
    text: string,
    via: "inbound_turn" | "followup",
  ): Promise<{ resultado: ChannelSendResult; transmitido: string | null }> {
    let transmitido: string | null = null;
    const result = await enviarComSaidaConfiguravel(
      { db: pool, organizationId: org, conversationId: c.conversa, via, mensagem: { jobId, seq: 1 }, avisar: () => {} },
      text,
      async (body) => {
        const r = await sendWithLedger(
          pgSendLedger(pool),
          { tenantId: org, leadId: c.contato, jobId, seq: 1, body: body },
          async (key, messageId) => {
            const { rows } = await pool.query<{ id: string; status: string }>(
              `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                                     type, direction, status, body, sent_via, sent_at)
               values ($1, $2, $3, $4, $5, 'text', 'outbound', $6, $7, 'ai', now())
               on conflict (id) do update set status = excluded.status
               returning id, status`,
              [messageId, org, c.conversa, c.sessao, c.contato, outcome, body],
            );
            if (outcome === "sent") transmitido = body;
            return rows[0]!;
          },
        );
        return r.kind === "sent"
          ? { kind: "sent", idempotencyKey: r.idempotencyKey, messageId: r.crmMessageId }
          : r.kind === "blocked"
            ? r
            : { kind: r.kind, idempotencyKey: r.idempotencyKey, messageId: r.crmMessageId };
      },
    );
    return { resultado: result, transmitido };
  }

  const auditoriasOfOutput = (candidateId: string) =>
    auditMock.mock.calls.filter(
      ([e]) => e.action === "prospecting.exit_offered" && e.resourceId === candidateId,
    ).length;


  async function compensacoes(org: string, candidateId: string): Promise<number> {
    const { rows } = await pool.query<{ n: number }>(
      "select count(*)::int as n from api_audit_log where organization_id=$1 and action='prospecting.exit_offer_withdrawn' and resource_id=$2",
      [org, candidateId],
    );
    return rows[0]!.n;
  }

  async function pointer(org: string, candidateId: string): Promise<string | null> {
    const { rows } = await pool.query<{ exit_offer_message_id: string | null }>(
      "select exit_offer_message_id from prospecting_candidates where organization_id=$1 and id=$2",
      [org, candidateId],
    );
    return rows[0]!.exit_offer_message_id;
  }

  it("inbound_turn: the 2nd message comes back queued, the watchdog delivers it with STOP, and the count remains — the 3rd does not take STOP", async () => {
    const { org, c } = await scenario();
    const j1 = await job(org, c, "inbound_turn");
    const r1 = await attempt(org, c, j1, "queued", "Que bom que respondeu!", "inbound_turn");
    expect(r1.resultado.kind).toBe("queued");
    const reserved = await state(org, c.id);
    expect(reserved.automatic_sends).toBe(2);
    expect(reserved.exit_offered_at).not.toBeNull();
    expect(auditoriasOfOutput(c.id)).toBe(1);


    await watchdog();
    const ofSession = deliveredByWatchdog.filter((e) => e.text.startsWith("Que bom que respondeu!"));
    expect(ofSession).toHaveLength(1);
    expect(ofSession[0]!.text).toContain("responda PARAR");
    expect(await state(org, c.id)).toEqual(reserved);
    expect(auditoriasOfOutput(c.id)).toBe(1);
    expect(await compensacoes(org, c.id)).toBe(0);

    const j2 = await job(org, c, "inbound_turn");
    const r2 = await attempt(org, c, j2, "sent", "Posso te mostrar como funciona?", "inbound_turn");
    expect(r2.transmitido).toBe("Posso te mostrar como funciona?");
    expect(await state(org, c.id)).toEqual({ ...reserved, automatic_sends: 3 });
    expect(auditoriasOfOutput(c.id)).toBe(1);
  });

  it("followup_turn: queued and retrying the same job with the channel back — counts once and the retry transmits the STOP", async () => {
    const { org, c } = await scenario();
    const j = await job(org, c, "followup_turn");
    await attempt(org, c, j, "queued", "Passando para lembrar", "followup");
    const reserved = await state(org, c.id);
    expect(reserved.automatic_sends).toBe(2);
    expect(reserved.exit_offered_at).not.toBeNull();

    const r = await attempt(org, c, j, "sent", "Passando para lembrar", "followup");
    expect(r.resultado.kind).toBe("sent");
    expect(r.transmitido).toContain("responda PARAR");
    expect(await state(org, c.id)).toEqual(reserved);
    expect(auditoriasOfOutput(c.id)).toBe(1);
  });

  it("followup_turn: queued, watchdog delivers first, and retry does not count or transmit", async () => {
    const { org, c } = await scenario();
    const j = await job(org, c, "followup_turn");
    await attempt(org, c, j, "queued", "Lembrete do watchdog", "followup");
    const reserved = await state(org, c.id);
    await watchdog();
    expect(deliveredByWatchdog.some((e) => e.text.startsWith("Lembrete do watchdog") && e.text.includes("PARAR"))).toBe(true);

    const r = await attempt(org, c, j, "sent", "Lembrete do watchdog", "followup");
    expect(r.resultado.kind).toBe("sent");
    expect(r.transmitido).toBeNull();
    expect(await state(org, c.id)).toEqual(reserved);
    expect(auditoriasOfOutput(c.id)).toBe(1);
  });

  it("failed undo; the new attempt (rotated key) counts and leads to output", async () => {
    const { org, c } = await scenario();
    const j = await job(org, c, "followup_turn");
    const r1 = await attempt(org, c, j, "failed", "Oi de novo", "followup");
    expect(r1.resultado.kind).toBe("failed");
    expect(await state(org, c.id)).toEqual({ automatic_sends: 1, exit_offered_at: null });
    expect(auditoriasOfOutput(c.id)).toBe(0);

    const r2 = await attempt(org, c, j, "sent", "Oi de novo", "followup");
    expect(r2.transmitido).toContain("responda PARAR");
    expect((await state(org, c.id)).automatic_sends).toBe(2);
    expect(auditoriasOfOutput(c.id)).toBe(1);
  });

  it("already_sent (the same job re-run after exiting) does not count again", async () => {
    const { org, c } = await scenario();
    const j = await job(org, c, "inbound_turn");
    await attempt(org, c, j, "sent", "Primeira resposta", "inbound_turn");
    const counted = await state(org, c.id);
    expect(counted.automatic_sends).toBe(2);

    const r = await attempt(org, c, j, "sent", "Primeira resposta", "inbound_turn");
    expect(r.resultado.kind).toBe("already_sent");
    expect(r.transmitido).toBeNull();
    expect(await state(org, c.id)).toEqual(counted);
    expect(auditoriasOfOutput(c.id)).toBe(1);
  });

  it("inbound_turn: queued, the channel is paused and the watchdog fails the message — the reservation returns and the next one takes STOP", async () => {
    const { org, c } = await scenario();
    const j1 = await job(org, c, "inbound_turn");
    await attempt(org, c, j1, "queued", "Cetico A guardada", "inbound_turn");
    expect((await state(org, c.id)).automatic_sends).toBe(2);
    expect(await pointer(org, c.id)).not.toBeNull();

    await pool.query(
      `update channel_sessions set metadata = coalesce(metadata,'{}'::jsonb) || '{"disabled":true}'::jsonb where organization_id=$1 and id=$2`,
      [org, c.sessao],
    );
    await watchdog();
    expect(deliveredByWatchdog.some((e) => e.text.startsWith("Cetico A guardada"))).toBe(false);
    const { rows: msg } = await pool.query<{ status: string; error_code: string | null }>(
      "select m.status, m.error_code from messages m join send_ledger l on l.organization_id=m.organization_id and l.crm_message_id=m.id where l.organization_id=$1 and l.job_id=$2",
      [org, j1],
    );
    expect(msg).toEqual([{ status: "failed", error_code: "channel_disabled" }]);
    expect(await state(org, c.id)).toEqual({ automatic_sends: 1, exit_offered_at: null });
    expect(await pointer(org, c.id)).toBeNull();
    expect(await compensacoes(org, c.id)).toBe(1);

    await pool.query(
      `update channel_sessions set metadata = metadata - 'disabled' where organization_id=$1 and id=$2`,
      [org, c.sessao],
    );
    const j2 = await job(org, c, "inbound_turn");
    const r2 = await attempt(org, c, j2, "sent", "Cetico A seguinte", "inbound_turn");
    expect(r2.transmitido).toContain("responda PARAR");
    expect((await state(org, c.id)).automatic_sends).toBe(2);
    expect(auditoriasOfOutput(c.id)).toBe(2);
    expect(await compensacoes(org, c.id)).toBe(1);
  });

  it("followup_turn: queued and retrying the SAME job returns failed — undoes it once, and the next one (key rotated) takes STOP", async () => {
    const { org, c } = await scenario();
    const j = await job(org, c, "followup_turn");
    await attempt(org, c, j, "queued", "Cetico B", "followup");
    expect((await state(org, c.id)).automatic_sends).toBe(2);

    const r2 = await attempt(org, c, j, "failed", "Cetico B", "followup");
    expect(r2.resultado.kind).toBe("failed");
    expect(await state(org, c.id)).toEqual({ automatic_sends: 1, exit_offered_at: null });
    expect(await compensacoes(org, c.id)).toBe(1);

    const r3 = await attempt(org, c, j, "sent", "Cetico B", "followup");
    expect(r3.transmitido).toContain("responda PARAR");
    expect((await state(org, c.id)).automatic_sends).toBe(2);
    expect((await state(org, c.id)).exit_offered_at).not.toBeNull();
    expect(await compensacoes(org, c.id)).toBe(1);
  });

  it("the failure arrives BEFORE the reservation is tied — the person who undoes it is the attempt itself, not the audit", async () => {
    const { org, c } = await scenario();
    const j = await job(org, c, "inbound_turn");
    const result = await enviarComSaidaConfiguravel(
      { db: pool, organizationId: org, conversationId: c.conversa, via: "inbound_turn", mensagem: { jobId: j, seq: 1 }, avisar: () => {} },
      "Corrida",
      async (body) => {
        const r = await sendWithLedger(
          pgSendLedger(pool),
          { tenantId: org, leadId: c.contato, jobId: j, seq: 1, body: body },
          async (key, messageId) => {
            const { rows } = await pool.query<{ id: string; status: string }>(
              `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                                     type, direction, status, body, sent_via, sent_at)
               values ($1, $2, $3, $4, $5, 'text', 'outbound', 'queued', $6, 'ai', now())
               returning id, status`,
              [messageId, org, c.conversa, c.sessao, c.contato, body],
            );
            return rows[0]!;
          },
        );
        if (r.kind === "blocked") return r;

        await pool.query("update messages set status='failed' where organization_id=$1 and id=$2", [org, r.crmMessageId]);
        return { kind: "queued", idempotencyKey: r.idempotencyKey, messageId: r.crmMessageId };
      },
    );
    expect(result.kind).toBe("queued");
    expect(await state(org, c.id)).toEqual({ automatic_sends: 1, exit_offered_at: null });
    expect(auditoriasOfOutput(c.id)).toBe(0);
    expect(await compensacoes(org, c.id)).toBe(0);
  });
});
