import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});
const db = pgComoSupabase(pool);


const ORG_REOPENS = "4076a000-0000-4000-8000-000000000001";

const ORG_DEFAULT = "4076a000-0000-4000-8000-000000000002";

const ORG_RESUMES_NEW = "4076a000-0000-4000-8000-000000000003";

const ORGNEIGHBOR = "4076a000-0000-4000-8000-000000000004";

const CONVERSATION = "4076a000-0000-4000-8000-00000000c001";
const OWNER = "4076a000-0000-4000-8000-00000000d001";

interface pipeline {
  pipelineId: string;

  entrada: string;

  meio: string;

  perdido: string;
}

let pipelineReopens: pipeline;
let pipelinePadrao: pipeline;
let pipelineResumesNew: pipeline;
let pipelineNeighbor: pipeline;

async function createOrg(id: string, slug: string): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Reabertura LTDA', 'Reabertura') on conflict (id) do nothing`,
    [id, slug],
  );
}

async function createContact(org: string, name: string, phone: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source, phone_number)
     values ($1, $2, 'whatsapp', $3) returning id`,
    [org, name, phone],
  );
  return rows[0]!.id;
}


async function readPipeline(org: string): Promise<pipeline> {
  const { rows: pipelines } = await pool.query<{ id: string }>(
    `select id from crm_pipelines
      where organization_id = $1 and is_default = true
      order by position asc limit 1`,
    [org],
  );
  const pipelineId = pipelines[0]!.id;
  const { rows: stages } = await pool.query<{ id: string; is_lost: boolean }>(
    `select id, is_lost from crm_stages
      where organization_id = $1 and pipeline_id = $2
      order by position asc`,
    [org, pipelineId],
  );
  const open = stages.filter((e) => !e.is_lost);
  const lost = stages.find((e) => e.is_lost);
  if (open.length < 2 || !lost) {
    throw new Error(`funil semeado de ${org} precisa de 2 etapas abertas e 1 de perda`);
  }
  return { pipelineId, entrada: open[0]!.id, meio: open[1]!.id, perdido: lost.id };
}


async function configure(pipeline: pipeline, settings: Record<string, unknown>): Promise<void> {
  await pool.query(
    `update crm_pipelines set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`,
    [pipeline.pipelineId, JSON.stringify(settings)],
  );
}

interface LostOfTeste {
  org: string;
  contato: string;
  funil: pipeline;

  quando: string;
  descricao?: string | null;
  campos?: Record<string, unknown>;
  motivo?: string;

  deEtapa?: string;
  dono?: string;
}

async function createLost(p: LostOfTeste): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads
       (organization_id, pipeline_id, stage_id, contact_id, title, status, lost_reason,
        closed_at, lost_from_stage_id, description, custom_fields, owner_user_id, assigned_at)
     values ($1, $2, $3, $4, 'Negócio que morreu', 'lost', $5, now() - $6::interval, $7, $8, $9::jsonb, $10,
             case when $10::uuid is null then null else now() - interval '3 hours' end)
     returning id`,
    [
      p.org,
      p.funil.pipelineId,
      p.funil.perdido,
      p.contato,
      p.motivo ?? "price",
      p.quando,
      p.deEtapa ?? p.funil.meio,
      p.descricao ?? "Pedido de 3 portas de correr, medida 2,10 x 0,90",
      JSON.stringify(p.campos ?? { origem_do_contato: "site", ambientes: 4 }),
      p.dono ?? null,
    ],
  );
  return rows[0]!.id;
}

interface rowOfCard {
  id: string;
  status: string;
  stage_id: string;
  description: string | null;
  custom_fields: Record<string, unknown>;
  lost_reason: string | null;
  closed_at: Date | null;
  lost_from_stage_id: string | null;
  owner_user_id: string | null;
  assigned_at: Date | null;
}

async function cardsOfContact(contact: string): Promise<rowOfCard[]> {
  const { rows } = await pool.query<rowOfCard>(
    `select id, status, stage_id, description, custom_fields, lost_reason, closed_at,
            lost_from_stage_id, owner_user_id, assigned_at
       from crm_leads where contact_id = $1 order by created_at asc`,
    [contact],
  );
  return rows;
}

async function cardById(id: string): Promise<rowOfCard> {
  const { rows } = await pool.query<rowOfCard>(
    `select id, status, stage_id, description, custom_fields, lost_reason, closed_at,
            lost_from_stage_id, owner_user_id, assigned_at
       from crm_leads where id = $1`,
    [id],
  );
  return rows[0]!;
}


async function messageArrived(org: string, contact: string, name: string) {
  return garantirLeadDaConversa(db, {
    organizationId: org,
    contactId: contact,
    conversationId: CONVERSATION,
    nomeDoContato: name,
  });
}

beforeAll(async () => {
  await createOrg(ORG_REOPENS, "org-4076-reabre");
  await createOrg(ORG_DEFAULT, "org-4076-padrao");
  await createOrg(ORG_RESUMES_NEW, "org-4076-retoma-novo");
  await createOrg(ORGNEIGHBOR, "org-4076-vizinho");

  await pool.query("insert into auth.users (id, email) values ($1, $2)", [
    OWNER,
    "dono-do-negocio@invariant.test",
  ]);


  await pool.query(
    `insert into user_organizations (user_id, organization_id, role, accepted_at)
     values ($1, $2, 'agent', now())`,
    [OWNER, ORG_REOPENS],
  );

  pipelineReopens = await readPipeline(ORG_REOPENS);
  pipelinePadrao = await readPipeline(ORG_DEFAULT);
  pipelineResumesNew = await readPipeline(ORG_RESUMES_NEW);
  pipelineNeighbor = await readPipeline(ORGNEIGHBOR);

  await configure(pipelineReopens, { reabrir_perdido_dias: 30 });
  await configure(pipelineNeighbor, { reabrir_perdido_dias: 30 });
  await configure(pipelineResumesNew, { reabrir_perdido_dias: 30, reabertura: "novo_negocio" });

});

afterAll(async () => {
  await pool.end();
});

describe("#4076 · the one lost a few minutes ago is once again the SAME card", () => {
  it("GREEN · option on: reopens lost card, same id, history intact, ONE card", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Que Voltou", "+5511990000001");
    const lostId = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "5 minutes",
      motivo: "price",
      deEtapa: pipelineReopens.meio,
    });

    const r = await messageArrived(ORG_REOPENS, contact, "Cliente Que Voltou");

    const cards = await cardsOfContact(contact);
    expect(
      r.criado,
      `esperava reabrir. Nascimento: ${JSON.stringify(r)}. Cards do contato: ${JSON.stringify(cards)}`,
    ).toBe(false);
    if (r.criado) return;
    expect(r.motivo).toBe("reaberto");

    expect(r.leadId).toBe(lostId);


    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.id).toBe(lostId);


    expect(card.status).toBe("open");
    expect(card.closed_at, "aberto não tem data de fechamento").toBeNull();
    expect(card.stage_id, "volta para a etapa de onde saiu").toBe(pipelineReopens.meio);

    expect(card.description).toBe("Pedido de 3 portas de correr, medida 2,10 x 0,90");
    expect(card.custom_fields).toMatchObject({ origem_do_contato: "site", ambientes: 4 });


    expect(card.lost_reason).toBe("price");


    expect(card.lost_from_stage_id).toBeNull();
  });

  it("RED literal · option off (today's default): a SECOND card is born, empty", async () => {
    const contact = await createContact(ORG_DEFAULT, "Cliente Sem Opção", "+5511990000002");
    const lostId = await createLost({
      org: ORG_DEFAULT,
      contato: contact,
      funil: pipelinePadrao,
      quando: "5 minutes",
    });

    const r = await messageArrived(ORG_DEFAULT, contact, "Cliente Sem Opção");

    expect(r.criado, "sem a opção, o comportamento é o de hoje").toBe(true);
    if (!r.criado) return;
    expect(r.leadId).not.toBe(lostId);

    const cards = await cardsOfContact(contact);
    expect(cards, "dois cards do mesmo contato — o defeito da issue").toHaveLength(2);

    const newValue = cards.find((c) => c.id !== lostId)!;
    const old = cards.find((c) => c.id === lostId)!;


    expect(newValue.status).toBe("open");
    expect(newValue.stage_id).toBe(pipelinePadrao.entrada);
    expect(newValue.description, "o card novo nasce sem a descrição do negócio").toBeNull();
    expect(
      newValue.custom_fields.origem_do_contato,
      "os campos comerciais ficam no card perdido",
    ).toBeUndefined();
    expect(old.status, "o histórico continua no fantasma").toBe("lost");
    expect(old.description).not.toBeNull();
    expect(old.lost_reason).toBe("price");
  });

  it("outside the window: lost for 60 days, window of 30 — new card, and the lost one remains lost", async () => {
    const contact = await createContact(
      ORG_REOPENS,
      "Cliente Do Trimestre Passado",
      "+5511990000003",
    );
    const lostId = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "60 days",
    });
    const before = await cardById(lostId);

    const r = await messageArrived(ORG_REOPENS, contact, "Cliente Do Trimestre Passado");

    expect(r.criado, "reabrir um morto antigo esconderia a rotatividade").toBe(true);
    const cards = await cardsOfContact(contact);
    expect(cards).toHaveLength(2);
    const old = await cardById(lostId);
    expect(old.status).toBe("lost");
    expect(old.closed_at, "a perda continua registrada na data dela").toEqual(before.closed_at);
    expect(old.lost_from_stage_id, "e a etapa de origem continua lá").toBe(pipelineReopens.meio);
  });

  it("contact WITHOUT any business: it is born normal (the option does not create a card)", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Novo", "+5511990000004");

    const r = await messageArrived(ORG_REOPENS, contact, "Cliente Novo");

    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const cards = await cardsOfContact(contact);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.stage_id).toBe(pipelineReopens.entrada);
    expect(cards[0]!.status).toBe("open");
  });

  it("two lost from the same contact: reopens the MOST RECENT one, just one, and the other is lost", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Com Duas Perdas", "+5511990000005");
    const old = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "20 days",
      motivo: "no_response",
      descricao: "Primeira tentativa",
    });
    const recent = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "5 minutes",
      motivo: "price",
      descricao: "Segunda tentativa",
    });

    const r = await messageArrived(ORG_REOPENS, contact, "Cliente Com Duas Perdas");

    expect(r.criado).toBe(false);
    if (r.criado) return;
    expect(r.leadId, "o mais recente, e não o mais antigo").toBe(recent);
    const cards = await cardsOfContact(contact);
    expect(cards, "um card aberto só").toHaveLength(2);
    expect(cards.find((c) => c.id === old)!.status, "o antigo não é tocado").toBe("lost");
    expect(cards.filter((c) => c.status === "open")).toHaveLength(1);
    expect((await cardById(recent)).stage_id).toBe(pipelineReopens.meio);
  });

  it("another organization: the neighbor's lost card is NEVER used, not even with the same phone", async () => {
    const phone = "+5511990000006";
    const contactOfNeighbor = await createContact(ORGNEIGHBOR, "Mesma Pessoa", phone);
    const ofNeighbor = await createLost({
      org: ORGNEIGHBOR,
      contato: contactOfNeighbor,
      funil: pipelineNeighbor,
      quando: "5 minutes",
    });
    const contactOfStore = await createContact(ORG_REOPENS, "Mesma Pessoa", phone);
    const ofStore = await createLost({
      org: ORG_REOPENS,
      contato: contactOfStore,
      funil: pipelineReopens,
      quando: "5 minutes",
    });

    const r = await messageArrived(ORG_REOPENS, contactOfStore, "Mesma Pessoa");

    expect(r.criado).toBe(false);
    if (r.criado) return;


    expect(r.leadId).toBe(ofStore);
    expect(r.leadId).not.toBe(ofNeighbor);
    const cardOfNeighbor = await cardById(ofNeighbor);
    expect(cardOfNeighbor.status).toBe("lost");
    expect(cardOfNeighbor.stage_id).toBe(pipelineNeighbor.perdido);
    expect(cardOfNeighbor.closed_at).not.toBeNull();
  });

  it("preserved motif and record of WHO reopened and WHEN — a line, not a creation event", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Com Timeline", "+5511990000007");
    const lostId = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "10 minutes",
      motivo: "no_response",
      deEtapa: pipelineReopens.meio,
    });

    await messageArrived(ORG_REOPENS, contact, "Cliente Com Timeline");

    const { rows } = await pool.query<{
      type: string;
      actor_kind: string | null;
      source_module: string;
      source_id: string | null;
      contact_id: string | null;
      reason: string | null;
      payload: Record<string, unknown>;
      performed_at: Date;
    }>(
      `select type, actor_kind, source_module, source_id, contact_id, reason, payload, performed_at
         from crm_lead_activities where lead_id = $1 order by performed_at asc`,
      [lostId],
    );
    expect(rows, "uma linha na timeline — a reabertura, e só ela").toHaveLength(1);
    const at = rows[0]!;
    expect(at.type).toBe("lead_reopened");


    expect(at.actor_kind).toBe("system");
    expect(at.source_module).toBe("canal.ingest");
    expect(at.source_id, "a conversa que reabriu fica registrada").toBe(CONVERSATION);
    expect(at.contact_id).toBe(contact);
    expect(at.reason).toContain("janela de 30 dias");


    expect(at.performed_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(at.payload).toMatchObject({
      etapa_da_perda: pipelineReopens.meio,
      etapa_de_volta: pipelineReopens.meio,
      lost_reason: "no_response",
      janela_dias: 30,
    });
    expect(at.payload.perdido_em).toBeTruthy();

    const { rows: nascidos } = await pool.query<{ event_type: string }>(
      `select event_type from event_log where entity_id = $1 and event_type = 'lead.created'`,
      [lostId],
    );
    expect(nascidos, "a reabertura não é criação").toHaveLength(0);

    const { rows: reabertos } = await pool.query<{ event_type: string }>(
      `select event_type from event_log
        where entity_kind = 'lead' and entity_id = $1 and event_type = 'lead.reopened'`,
      [lostId],
    );
    expect(reabertos).toHaveLength(1);
  });

  it("no loop: three messages in a row = ONE card, ONE reopening, ONE event", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Que Escreve Muito", "+5511990000008");
    const lostId = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "2 minutes",
    });

    const first = await messageArrived(ORG_REOPENS, contact, "Cliente Que Escreve Muito");
    const second = await messageArrived(ORG_REOPENS, contact, "Cliente Que Escreve Muito");
    const third = await messageArrived(ORG_REOPENS, contact, "Cliente Que Escreve Muito");

    expect(first.criado).toBe(false);
    if (first.criado) return;
    expect(first.motivo).toBe("reaberto");


    expect(second).toMatchObject({ criado: false, motivo: "ja_existe" });
    expect(third).toMatchObject({ criado: false, motivo: "ja_existe" });

    expect(await cardsOfContact(contact)).toHaveLength(1);
    const { rows: activities } = await pool.query<{ type: string }>(
      `select type from crm_lead_activities where lead_id = $1`,
      [lostId],
    );
    expect(activities.filter((a) => a.type === "lead_reopened")).toHaveLength(1);
    const { rows: reabertos } = await pool.query<{ event_type: string }>(
      `select event_type from event_log
        where entity_kind = 'lead' and entity_id = $1 and event_type = 'lead.reopened'`,
      [lostId],
    );
    expect(reabertos).toHaveLength(1);
  });

  it("owner intact: reopening does not change the owner of the business or the attendant in the conversation", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Com Dono", "+5511990000009");
    const lostId = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "3 minutes",
      dono: OWNER,
    });
    const { rows: sessions } = await pool.query<{ id: string }>(
      `insert into channel_sessions (organization_id, waha_session_name, status, webhook_secret_encrypted)
       values ($1, 'sessao-4076', 'WORKING', '\\x00'::bytea) returning id`,
      [ORG_REOPENS],
    );
    const { rows: conversations } = await pool.query<{ id: string }>(
      `insert into conversations (organization_id, contact_id, channel_session_id, assigned_to_user_id, assigned_at)
       values ($1, $2, $3, $4, now() - interval '2 hours') returning id`,
      [ORG_REOPENS, contact, sessions[0]!.id, OWNER],
    );
    const conversation = conversations[0]!.id;
    const beforeOfCard = await cardById(lostId);

    await garantirLeadDaConversa(db, {
      organizationId: ORG_REOPENS,
      contactId: contact,
      conversationId: conversation,
      nomeDoContato: "Cliente Com Dono",
    });

    const afterOfCard = await cardById(lostId);
    expect(afterOfCard.owner_user_id, "o dono do negócio não muda ao reabrir").toBe(OWNER);
    expect(afterOfCard.assigned_at, "e a data de atribuição menos ainda").toEqual(
      beforeOfCard.assigned_at,
    );

    const { rows: after } = await pool.query<{
      assigned_to_user_id: string | null;
      assigned_at: Date | null;
    }>(`select assigned_to_user_id, assigned_at from conversations where id = $1`, [conversation]);
    expect(after[0]!.assigned_to_user_id, "o atendimento segue com quem já atendia").toBe(OWNER);
    expect(after[0]!.assigned_at).not.toBeNull();
  });

  it("choosing RESUME wins the window: funnel in `novo_negocio` creates new card", async () => {
    const contact = await createContact(
      ORG_RESUMES_NEW,
      "Cliente Do Funil De Retomada",
      "+5511990000010",
    );
    await createLost({
      org: ORG_RESUMES_NEW,
      contato: contact,
      funil: pipelineResumesNew,
      quando: "5 minutes",
    });

    const r = await messageArrived(ORG_RESUMES_NEW, contact, "Cliente Do Funil De Retomada");

    expect(r.criado).toBe(true);
    expect(await cardsOfContact(contact)).toHaveLength(2);
  });

  it("ARCHIVED source step: reopens in the input step, instead of disappearing from the frame", async () => {
    const contact = await createContact(ORG_REOPENS, "Cliente Da Etapa Arquivada", "+5511990000011");
    const lostId = await createLost({
      org: ORG_REOPENS,
      contato: contact,
      funil: pipelineReopens,
      quando: "5 minutes",
      deEtapa: pipelineReopens.meio,
    });

    await pool.query("update crm_stages set is_archived = true where id = $1", [pipelineReopens.meio]);

    try {
      const r = await messageArrived(ORG_REOPENS, contact, "Cliente Da Etapa Arquivada");
      expect(r.criado).toBe(false);
      if (r.criado) return;
      expect(r.leadId).toBe(lostId);


      expect((await cardById(lostId)).stage_id).toBe(pipelineReopens.entrada);
    } finally {
      await pool.query("update crm_stages set is_archived = false where id = $1", [
        pipelineReopens.meio,
      ]);
    }
  });
});
