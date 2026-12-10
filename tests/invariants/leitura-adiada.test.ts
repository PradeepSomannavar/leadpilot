import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { drainTick } from "@/lib/agent-engine/edge/crm/drain";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { hasSessionCoverage } from "@/lib/ai/agents/who-serves-to-session";
import {
  ISO_8601_ANCHOR,
  hasDescriptionReader,
  organizationsWithDeferredReads,
  reopenDeferredRead,
} from "@/lib/messaging/media/leitura-adiada";

import { indexExists } from "./gov-helpers";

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

afterAll(async () => {
  await pool.end();
});

async function newOrg(settings: Record<string, unknown> = {}): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, settings)
     values ($1, $2, 'Leitura Adiada', 'Leitura Adiada', $3::jsonb)`,
    [id, `leitura-adiada-${id.slice(0, 8)}`, JSON.stringify(settings)],
  );
  return id;
}

interface conversation {
  session: string;
  contact: string;
  conv: string;
}

async function newConversation(org: string): Promise<conversation> {
  const session = randomUUID();
  const contact = randomUUID();
  const conv = randomUUID();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [session, org, `leitura-${session.slice(0, 8)}`],
  );
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number) values ($1, $2, 'Cliente', $3)`,
    [contact, org, `+55119${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false)`,
    [conv, org, contact, session],
  );
  return { session, contact, conv };
}

async function newAgent(
  org: string,
  opts: {
    publicadoNa?: string;
    arquivado?: boolean;
    pausado?: boolean;

    visao?: boolean;

    rascunho?: { visao: boolean };
  } = {},
): Promise<string> {
  const agent = randomUUID();
  await pool.query(
    `insert into ai_agents (id, organization_id, name, system_prompt, kind)
     values ($1, $2, $3, 'você é um atendente', 'mcp_agent')`,
    [agent, org, `Agente ${agent.slice(0, 8)}`],
  );
  if (opts.publicadoNa) {
    const version = randomUUID();
    await pool.query(
      `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt,
                                      provider, model, channel_session_id, status, published_at,
                                      image_vision_enabled)
       values ($1, $2, $3, 1, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', $4, 'published', now(),
               coalesce($5::boolean, true))`,
      [version, org, agent, opts.publicadoNa, opts.visao ?? null],
    );
    await pool.query(`update ai_agents set published_version_id = $1 where id = $2`, [version, agent]);
  }
  if (opts.rascunho) {
    await pool.query(
      `insert into ai_agent_versions (organization_id, agent_id, version_number, system_prompt,
                                      provider, model, status, image_vision_enabled)
       values ($1, $2, $3, 'você é um atendente', 'anthropic', 'claude-sonnet-4-6', 'draft', $4)`,
      [org, agent, opts.publicadoNa ? 2 : 1, opts.rascunho.visao],
    );
  }
  if (opts.arquivado) await pool.query(`update ai_agents set archived_at = now() where id = $1`, [agent]);
  if (opts.pausado) await pool.query(`update ai_agents set paused_at = now() where id = $1`, [agent]);
  return agent;
}

async function newToken(org: string, state: "vivo" | "revogado" | "vencido"): Promise<void> {
  const user = randomUUID();
  await pool.query(`insert into auth.users (id, email) values ($1, $2)`, [user, `${user}@invariant.test`]);
  await pool.query(
    `insert into api_tokens (organization_id, created_by, name, prefix, token_hash, scopes, revoked_at, expires_at)
     values ($1, $2, 'integração', $3, decode(md5(random()::text), 'hex'), '[]'::jsonb,
             case when $4 = 'revogado' then now() end,
             case when $4 = 'vencido' then now() - interval '1 day' end)`,
    [org, user, `tok_${user.slice(0, 8)}`, state],
  );
}

async function newFlow(org: string, status: "active" | "draft"): Promise<{ pointer: string; version: string }> {
  const { rows: v } = await pool.query<{ id: string }>(
    `insert into followup_flow_versions (organization_id, graph) values ($1, '{}'::jsonb) returning id`,
    [org],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into followup_flow_pointers (organization_id, name, status, active_version_id)
     values ($1, $2, $3, $4) returning id`,
    [org, `fluxo-${randomUUID().slice(0, 8)}`, status, v[0]!.id],
  );
  return { pointer: p[0]!.id, version: v[0]!.id };
}


async function photoPostponed(
  org: string,
  c: conversation,
  opts: { path?: string | null; criadaHa?: string } = {},
): Promise<string> {
  const id = randomUUID();
  const path = opts.path === undefined ? `${org}/${c.conv}/${id}.jpg` : opts.path;
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id, type,
                           direction, status, body, sent_via, sent_at, created_at, media_url, media_mime,
                           media_storage_path, media_derived_status, metadata)
     values ($1, $2, $3, $4, $5, 'image', 'inbound', 'delivered', null, 'external_device',
             now() - $7::interval, now() - $7::interval, 'http://waha/files/x.jpg', 'image/jpeg', $6,
             'skipped', jsonb_build_object('media_status', 'stored', 'derivacao_adiada', 'sem_leitor',
                                           'media_derived_motivo', 'sem leitor'))`,
    [id, org, c.conv, c.session, c.contact, path, opts.criadaHa ?? "0 seconds"],
  );
  return id;
}

async function row(id: string): Promise<{ media_derived_status: string | null; metadata: Record<string, unknown> }> {
  const { rows } = await pool.query(`select media_derived_status, metadata from messages where id = $1`, [id]);
  return rows[0];
}

async function eventsOfDerivation(messageId: string): Promise<Array<{ payload: { message_id: string }; metadata: { source?: string } }>> {
  const { rows } = await pool.query(
    `select payload, metadata from event_log where event_type = 'media.derive_requested' and entity_id = $1`,
    [messageId],
  );
  return rows;
}

describe("(a) haLeitorDaDescricao — each component alone", () => {
  it("empty company: no reader", async () => {
    expect(await hasDescriptionReader(pool, await newOrg())).toBe(false);
  });

  it("agent only ARCHIVED: no reader", async () => {
    const org = await newOrg();
    await newAgent(org, { arquivado: true });
    expect(await hasDescriptionReader(pool, org)).toBe(false);
  });

  it.each(["revogado", "vencido"] as const)("only token %s: no reader (does not authenticate)", async (state) => {
    const org = await newOrg();
    await newToken(org, state);
    expect(await hasDescriptionReader(pool, org)).toBe(false);
  });

  it("organization that does not exist: when in doubt, there is a reader (drift)", async () => {
    expect(await hasDescriptionReader(pool, randomUUID())).toBe(true);
  });

  const caseItem = async (org: string, agentId: string | null = null) => {
    const c = await newConversation(org);
    await pool.query(
      `insert into agent_cases (organization_id, conversation_id, agent_id, title, summary, blocker, status)
       values ($1, $2, $3, 'caso', 'resumo', 'bloqueio', 'awaiting_human')`,
      [org, c.conv, agentId],
    );
  };
  const enrollment = async (org: string, agentId: string | null) => {
    const c = await newConversation(org);
    const f = await newFlow(org, "draft");
    await pool.query(
      `insert into followup_enrollments (organization_id, pointer_id, version_id, contact_id, conversation_id,
                                         current_node_id, status, agent_id)
       values ($1, $2, $3, $4, $5, 't1', 'waiting_reply', $6)`,
      [org, f.pointer, f.version, c.contact, c.conv, agentId],
    );
  };

  const components: Array<[string, (org: string) => Promise<unknown>]> = [

    ["agente sem versão", (org) => newAgent(org)],
    ["agente pausado sem versão", (org) => newAgent(org, { pausado: true })],
    ["agente só em rascunho, com a opção ligada", (org) => newAgent(org, { rascunho: { visao: true } })],
    ["agente publicado com o padrão do banco (ligado)", async (org) => newAgent(org, { publicadoNa: (await newConversation(org)).session })],
    ["agente pausado, publicado ligado", async (org) => newAgent(org, { publicadoNa: (await newConversation(org)).session, pausado: true })],
    [
      "um agente desligado e outro ligado",
      async (org) => {
        const c = await newConversation(org);
        await newAgent(org, { publicadoNa: c.session, visao: false });
        await newAgent(org, { publicadoNa: c.session, visao: true });
      },
    ],

    ["inscrição esperando resposta SEM agente (fluxo em rascunho)", (org) => enrollment(org, null)],
    ["token vivo", (org) => newToken(org, "vivo")],
    [
      "conexão de anúncio",
      (org) =>
        pool.query(`insert into ad_platform_connections (organization_id, platform) values ($1, 'meta_ads')`, [org]),
    ],
  ];

  it.each(components)("%s: has a reader", async (name, seed) => {
    const org = await newOrg();
    expect(await hasDescriptionReader(pool, org), "controle: a empresa nasceu sem leitor").toBe(false);
    await seed(org);
    expect(await hasDescriptionReader(pool, org)).toBe(true);
  });

  const withoutView: Array<[string, (org: string, view: boolean) => Promise<unknown>]> = [
    ["agente publicado", async (org, view) => newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: view })],
    [
      "agente pausado",
      async (org, view) => newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: view, pausado: true }),
    ],
    ["agente só em rascunho", (org, view) => newAgent(org, { rascunho: { visao: view } })],
    [

      "agente publicado com a opção no rascunho invertida",
      async (org, view) =>
        newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: view, rascunho: { visao: !view } }),
    ],
    [
      "caso aberto do agente",
      async (org, view) => caseItem(org, await newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: view })),
    ],
    [
      "fluxo de follow-up ativo",
      async (org, view) => {
        await newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: view });
        await newFlow(org, "active");
      },
    ],
    [
      "inscrição conduzida pelo agente",
      async (org, view) =>
        enrollment(org, await newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: view })),
    ],
  ];

  it.each(withoutView)("%s with option OFF: without reader", async (name, seed) => {
    const org = await newOrg();
    await seed(org, false);
    expect(await hasDescriptionReader(pool, org)).toBe(false);
  });

  it.each(withoutView)("control — %s with the option turned on: has a reader", async (name, seed) => {
    const org = await newOrg();
    await seed(org, true);
    expect(await hasDescriptionReader(pool, org)).toBe(true);
  });

  const caseOutOfAr: Array<[string, (org: string) => Promise<string | null>]> = [
    ["sem agente", async () => null],
    ["de agente arquivado", async (org) => newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: false, arquivado: true })],
    ["de agente pausado", async (org) => newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: false, pausado: true })],
    ["de agente sem versão publicada", (org) => newAgent(org, { rascunho: { visao: false } })],
  ];

  it.each(caseOutOfAr)("open case %s: has a reader (the default persona sees the photo)", async (name, agentLocal) => {
    const org = await newOrg();
    const agentId = await agentLocal(org);
    expect(await hasDescriptionReader(pool, org), "controle: sem o caso, sem leitor").toBe(false);
    await caseItem(org, agentId);
    expect(await hasDescriptionReader(pool, org)).toBe(true);
  });

  it("active flow without any agent does not count alone (read through registration)", async () => {
    const org = await newOrg();
    await newFlow(org, "active");
    expect(await hasDescriptionReader(pool, org)).toBe(false);
  });

  it("disconnected agent does not silence the reader without an agent: with a live token, there is a reader", async () => {
    const org = await newOrg();
    await newAgent(org, { publicadoNa: (await newConversation(org)).session, visao: false });
    await newToken(org, "vivo");
    expect(await hasDescriptionReader(pool, org)).toBe(true);
  });

  it("external mode: has reader", async () => {
    expect(await hasDescriptionReader(pool, await newOrg({ ai_dispatch_mode: "external" }))).toBe(true);
  });

  it("sales through the connected channel: there is a reader", async () => {
    expect(await hasDescriptionReader(pool, await newOrg({ conversions: { report_via_channel: true } }))).toBe(true);
  });
});

describe("(b) parity with drain gate", () => {
  it("where the drain would let the shift run, the company HAS a reader", async () => {
    const withAgent = await newOrg();
    const c1 = await newConversation(withAgent);
    await newAgent(withAgent, { publicadoNa: c1.session });

    const withRouter = await newOrg();
    const c2 = await newConversation(withRouter);
    const longe = await newConversation(withRouter);
    const member = await newAgent(withRouter, { publicadoNa: longe.session });
    const router = randomUUID();
    await pool.query(
      `insert into ai_routers (id, organization_id, name, channel_session_id, is_active)
       values ($1, $2, 'Roteador', $3, true)`,
      [router, withRouter, c2.session],
    );
    await pool.query(
      `insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description)
       values ($1, $2, $3, 'suporte', 'dúvidas')`,
      [withRouter, router, member],
    );

    for (const [org, session] of [
      [withAgent, c1.session],
      [withRouter, c2.session],
    ] as const) {
      expect(await hasSessionCoverage(pool, org, session), "controle: o portão abre neste cenário").toBe(true);
      expect(await hasDescriptionReader(pool, org), "o dreno atenderia, mas a trava adiaria a foto").toBe(true);
    }
  });
});

describe("(c) reabrirLeituraAdiada", () => {
  it("reopens just the photo of the conversation, once, with an anchor and an event — and doesn't touch the rest", async () => {
    const org = await newOrg();
    const c1 = await newConversation(org);
    const c2 = await newConversation(org);
    const otherOrg = await newOrg();
    const cx = await newConversation(otherOrg);

    const target = await photoPostponed(org, c1);
    const zerada = await photoPostponed(org, c1, { path: null });
    const ofOtherConversation = await photoPostponed(org, c2);
    const ofOtherOrg = await photoPostponed(otherOrg, cx);

    expect(await reopenDeferredRead(pool, org, { conversationId: c1.conv, limite: 100 })).toBe(1);

    const reopened = await row(target);
    expect(reopened.media_derived_status).toBeNull();
    expect(reopened.metadata).not.toHaveProperty("derivacao_adiada");
    expect(reopened.metadata).not.toHaveProperty("media_derived_motivo");
    expect(reopened.metadata.media_status, "o resto do metadata fica").toBe("stored");
    const requested = new Date(String(reopened.metadata.derivacao_pedida_em)).getTime();
    expect(Math.abs(Date.now() - requested)).toBeLessThan(5_000);

    const events = await eventsOfDerivation(target);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload.message_id).toBe(target);
    expect(events[0]!.metadata.source).toBe("leitura_adiada");


    expect(await reopenDeferredRead(pool, org, { conversationId: c1.conv, limite: 100 })).toBe(0);
    expect(await eventsOfDerivation(target)).toHaveLength(1);

    for (const intocada of [zerada, ofOtherConversation, ofOtherOrg]) {
      const l = await row(intocada);
      expect(l.media_derived_status).toBe("skipped");
      expect(l.metadata.derivacao_adiada).toBe("sem_leitor");
      expect(await eventsOfDerivation(intocada)).toHaveLength(0);
    }


    expect(await reopenDeferredRead(pool, org, { limite: 100 })).toBe(1);
    expect((await row(ofOtherConversation)).media_derived_status).toBeNull();
    expect((await row(ofOtherOrg)).metadata.derivacao_adiada, "outra organização segue adiada").toBe("sem_leitor");
  });

  it("with maxAgeDays, the photo older than the window is postponed; without it, it is reopened", async () => {
    const org = await newOrg();
    const c = await newConversation(org);
    const recent = await photoPostponed(org, c, { criadaHa: "6 days" });
    const old = await photoPostponed(org, c, { criadaHa: "8 days" });

    expect(await reopenDeferredRead(pool, org, { limite: 100, maxIdadeDias: 7 })).toBe(1);
    expect((await row(recent)).media_derived_status).toBeNull();
    expect((await row(old)).metadata.derivacao_adiada, "a de 8 dias pagaria visão que ninguém lê").toBe("sem_leitor");
    expect(await eventsOfDerivation(old)).toHaveLength(0);


    expect(await reopenDeferredRead(pool, org, { limite: 100 })).toBe(1);
    expect((await row(old)).media_derived_status).toBeNull();
  });

  it("the cron scan only lists an operating company with a reopenable photo", async () => {
    const active = await newOrg();
    await photoPostponed(active, await newConversation(active));
    const stopped = await newOrg();
    await photoPostponed(stopped, await newConversation(stopped));
    await pool.query(
      `update organizations set status = 'suspended', suspended_kind = 'administrativa', suspended_at = now()
        where id = $1`,
      [stopped],
    );
    const onlyZerada = await newOrg();
    await photoPostponed(onlyZerada, await newConversation(onlyZerada), { path: null });

    const list = await organizationsWithDeferredReads(pool);
    expect(list).toContain(active);
    expect(list).not.toContain(stopped);
    expect(list).not.toContain(onlyZerada);
  });
});

describe("(d) the partial index", () => {
  it("idx_messages_derivacao_adiada exists", () => {
    expect(indexExists("idx_messages_derivacao_adiada")).toBe(true);
  });
});

describe("(e) the actual drain", () => {
  it("old photo postponed: the shift reopens, asks for the description and POSTPONES — the anchor is the request", async () => {
    const org = await newOrg();
    const c = await newConversation(org);
    await newAgent(org, { publicadoNa: c.session });
    const photo = await photoPostponed(org, c, { criadaHa: "3 days" });
    const text = randomUUID();
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                             type, direction, status, body, sent_via, sent_at)
       values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', 'é isso aqui', 'external_device', now())`,
      [text, org, c.conv, c.session, c.contact],
    );
    const { rows } = await pool.query<{ id: string }>(
      `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status)
       values ($1::uuid, 'ai_agent.dispatch_requested', 'message', $2::uuid,
               jsonb_build_object('organization_id', $1::text, 'conversation_id', $3::text,
                                  'contact_id', $4::text, 'channel_session_id', $5::text,
                                  'inbound_message_id', $2::text),
               'pending')
       returning id`,
      [org, text, c.conv, c.contact, c.session],
    );

    await drainTick(
      pool,
      { batchSize: 20, intervalMs: 100, idleIntervalMs: 100, debounceMs: 0, reapTimeoutMs: 300_000 },
      log,
    );

    const reopened = await row(photo);
    expect(reopened.media_derived_status).toBeNull();
    expect(reopened.metadata).toHaveProperty("derivacao_pedida_em");
    expect(await eventsOfDerivation(photo)).toHaveLength(1);
    const { rows: jobs } = await pool.query<{ n: number }>(
      `select count(*)::int as n from job_queue where source_event_id = $1`,
      [rows[0]!.id],
    );
    expect(jobs[0]!.n, "o turno saiu sem esperar a descrição da foto de 3 dias atrás").toBe(0);
  });
});

describe("(e2) the drain of truth, an agent who does not see images", () => {
  it("photo postponed in the agent's conversation with the option turned off: does not reopen and the shift ends", async () => {
    const org = await newOrg();
    const c = await newConversation(org);
    await newAgent(org, { publicadoNa: c.session, visao: false });
    const photo = await photoPostponed(org, c, { criadaHa: "1 minute" });
    const text = randomUUID();
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                             type, direction, status, body, sent_via, sent_at)
       values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', 'é isso aqui', 'external_device', now())`,
      [text, org, c.conv, c.session, c.contact],
    );
    const { rows } = await pool.query<{ id: string }>(
      `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status)
       values ($1::uuid, 'ai_agent.dispatch_requested', 'message', $2::uuid,
               jsonb_build_object('organization_id', $1::text, 'conversation_id', $3::text,
                                  'contact_id', $4::text, 'channel_session_id', $5::text,
                                  'inbound_message_id', $2::text),
               'pending')
       returning id`,
      [org, text, c.conv, c.contact, c.session],
    );

    await drainTick(
      pool,
      { batchSize: 20, intervalMs: 100, idleIntervalMs: 100, debounceMs: 0, reapTimeoutMs: 300_000 },
      log,
    );

    expect((await row(photo)).metadata.derivacao_adiada, "pediu visão para quem não vê").toBe("sem_leitor");
    expect(await eventsOfDerivation(photo)).toHaveLength(0);
    const { rows: jobs } = await pool.query<{ n: number }>(
      `select count(*)::int as n from job_queue where source_event_id = $1`,
      [rows[0]!.id],
    );
    expect(jobs[0]!.n, "o turno ficou esperando uma foto que ele não vai ver").toBe(1);
  });
});


async function shiftOfDreno(org: string, c: conversation): Promise<number> {
  const text = randomUUID();
  await pool.query(
    `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                           type, direction, status, body, sent_via, sent_at)
     values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', 'já paguei e vocês estão me cobrando',
             'external_device', now())`,
    [text, org, c.conv, c.session, c.contact],
  );
  const { rows } = await pool.query<{ id: string }>(
    `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status)
     values ($1::uuid, 'ai_agent.dispatch_requested', 'message', $2::uuid,
             jsonb_build_object('organization_id', $1::text, 'conversation_id', $3::text,
                                'contact_id', $4::text, 'channel_session_id', $5::text,
                                'inbound_message_id', $2::text),
             'pending')
     returning id`,
    [org, text, c.conv, c.contact, c.session],
  );
  await drainTick(
    pool,
    { batchSize: 20, intervalMs: 100, idleIntervalMs: 100, debounceMs: 0, reapTimeoutMs: 300_000 },
    log,
  );
  const { rows: jobs } = await pool.query<{ n: number }>(
    `select count(*)::int as n from job_queue where source_event_id = $1`,
    [rows[0]!.id],
  );
  return jobs[0]!.n;
}


async function router(org: string, session: string, members: string[]): Promise<void> {
  const router = randomUUID();
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, is_active)
     values ($1, $2, 'Roteador', $3, true)`,
    [router, org, session],
  );
  for (const [i, agentLocal] of members.entries()) {
    await pool.query(
      `insert into ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description)
       values ($1, $2, $3, $4, 'assunto')`,
      [org, router, agentLocal, `assunto-${i}`],
    );
  }
}

describe("(e3) the real drain, the person responding may not be the session agent", () => {
  it("session agent off and router member on: reopen the photo and POSTPON the shift", async () => {
    const org = await newOrg();
    const c = await newConversation(org);
    await newAgent(org, { publicadoNa: c.session, visao: false });
    const longe = await newConversation(org);
    await router(org, c.session, [await newAgent(org, { publicadoNa: longe.session, visao: true })]);
    const photo = await photoPostponed(org, c, { criadaHa: "1 minute" });

    const jobs = await shiftOfDreno(org, c);

    expect(await eventsOfDerivation(photo), "o agente que vê, escolhido depois, ficou sem a descrição").toHaveLength(1);
    expect(jobs, "o turno saiu antes da descrição do comprovante").toBe(0);
  });

  it("number only with router and all members disconnected: does not reopen and the shift ends", async () => {
    const org = await newOrg();
    const c = await newConversation(org);
    const longe = await newConversation(org);
    await router(org, c.session, [
      await newAgent(org, { publicadoNa: longe.session, visao: false }),
      await newAgent(org, { publicadoNa: longe.session, visao: false }),
    ]);
    const photo = await photoPostponed(org, c, { criadaHa: "1 minute" });

    const jobs = await shiftOfDreno(org, c);

    expect(await eventsOfDerivation(photo), "pagou visão sem ninguém que a leia").toHaveLength(0);
    expect((await row(photo)).metadata.derivacao_adiada).toBe("sem_leitor");
    expect(jobs, "o turno ficou esperando uma foto que ninguém vai ver").toBe(1);
  });
});

describe("(f) forged anchor does not silence the AI", () => {


  it.each([
    ["texto que o Postgres não converte", "lixo"],
    ["data que não existe no calendário", "2026-02-31T10:00:00+00:00"],
    ["29 de fevereiro de ano não bissexto", "2027-02-29T10:00:00+00:00"],
    ["infinity", "infinity"],
    ["data futura", new Date(Date.now() + 365 * 86_400_000).toISOString()],
  ])("%s: conversation turn leaves (anchor drops upon arrival)", async (label, anchor) => {
    const org = await newOrg();
    const c = await newConversation(org);
    await newAgent(org, { publicadoNa: c.session });
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id, type,
                             direction, status, body, sent_via, sent_at, created_at, media_url, media_mime,
                             metadata)
       values ($1, $2, $3, $4, $5, 'image', 'outbound', 'sent', null, 'system',
               now() - interval '3 days', now() - interval '3 days', 'https://cdn.exemplo/x.jpg', 'image/jpeg',
               jsonb_build_object('derivacao_pedida_em', $6::text))`,
      [randomUUID(), org, c.conv, c.session, c.contact, anchor],
    );
    const text = randomUUID();
    await pool.query(
      `insert into messages (id, organization_id, conversation_id, channel_session_id, contact_id,
                             type, direction, status, body, sent_via, sent_at)
       values ($1, $2, $3, $4, $5, 'text', 'inbound', 'delivered', 'oi', 'external_device', now())`,
      [text, org, c.conv, c.session, c.contact],
    );
    const { rows } = await pool.query<{ id: string }>(
      `insert into event_log (organization_id, event_type, entity_kind, entity_id, payload, status)
       values ($1::uuid, 'ai_agent.dispatch_requested', 'message', $2::uuid,
               jsonb_build_object('organization_id', $1::text, 'conversation_id', $3::text,
                                  'contact_id', $4::text, 'channel_session_id', $5::text,
                                  'inbound_message_id', $2::text),
               'pending')
       returning id`,
      [org, text, c.conv, c.contact, c.session],
    );

    await drainTick(
      pool,
      { batchSize: 20, intervalMs: 100, idleIntervalMs: 100, debounceMs: 0, reapTimeoutMs: 300_000 },
      log,
    );

    const { rows: jobs } = await pool.query<{ n: number }>(
      `select count(*)::int as n from job_queue where source_event_id = $1`,
      [rows[0]!.id],
    );
    expect(jobs[0]!.n, "a âncora forjada segurou ou derrubou o turno").toBe(1);
  });
});

describe("(g) the anchor pattern in the Postgres engine", () => {
  it("matches what jsonb_build_object(now()) writes, in any zone", async () => {
    const customer = await pool.connect();
    try {
      for (const timezone of ["UTC", "America/Sao_Paulo", "Asia/Kolkata", "Pacific/Chatham", "Pacific/Kiritimati"]) {
        await customer.query(`select set_config('TimeZone', $1, false)`, [timezone]);
        const { rows } = await customer.query<{ ancora: string; casa: boolean }>(
          `select a as ancora, a ~ $1 as casa
             from (select jsonb_build_object('k', now()) ->> 'k' as a) x`,
          [ISO_8601_ANCHOR],
        );
        expect(rows[0]!.casa, `${timezone}: ${rows[0]!.ancora}`).toBe(true);
      }
    } finally {
      await customer.query(`reset timezone`);
      customer.release();
    }
  });

  it("everything that marries converts without error; what doesn't exist on the calendar doesn't match", async () => {
    const sample = [
      "2026-10-31T18:01:00.123456+00:00",
      "2026-10-31T18:01:00Z",
      "2028-02-29T00:00:00-03:00",
      "2000-02-29T23:59:59.999999+14:00",
      "2099-12-31T23:59:59-14:59",
      "2026-01-31T00:00:00+00:00",
      "2026-04-30T00:00:00+00:00",
      "2026-02-28T00:00:00+00:00",
      "2026-02-29T00:00:00+00:00",
      "2026-02-30T00:00:00+00:00",
      "2026-04-31T00:00:00+00:00",
      "2100-02-29T00:00:00+00:00",
      "infinity",
      "lixo",
    ];
    const { rows } = await pool.query<{ texto: string; casa: boolean }>(
      `select t as texto, t ~ $2 as casa from unnest($1::text[]) with ordinality u(t, i) order by i`,
      [sample, ISO_8601_ANCHOR],
    );
    const match = rows.filter((r) => r.casa).map((r) => r.texto);
    expect(match).toEqual(sample.slice(0, 8));

    await pool.query(`select t::timestamptz from unnest($1::text[]) t`, [match]);
  });
});
