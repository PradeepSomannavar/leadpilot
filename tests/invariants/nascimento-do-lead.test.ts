import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import { funilDeEntrada, garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";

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


const ORG_LIVE = "1ead7e00-0000-4000-8000-000000000001";

const ORGWITHOUTPIPELINE = "1ead7e00-0000-4000-8000-000000000002";

const ORG_ONLY_CLOSED = "1ead7e00-0000-4000-8000-000000000003";

const ORG_GAIN_FIRST = "1ead7e00-0000-4000-8000-000000000004";

const ORG_ENTRY_CONFIGURED = "1ead7e00-0000-4000-8000-000000000005";

const CONVERSATION = "1ead7e00-0000-4000-8000-00000000c001";


let pipelineConfigured: string;
let pipelineNeighbor: string;
let stageStarted: string;
let stageInService: string;
let stageProposal: string;
let stageOfNeighbor: string;

async function createOrg(id: string, slug: string): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Nascimento LTDA', 'Nascimento') on conflict (id) do nothing`,
    [id, slug],
  );
}

async function createContact(org: string, name: string | null): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, display_name, source) values ($1, $2, 'whatsapp') returning id`,
    [org, name],
  );
  return rows[0]!.id;
}

beforeAll(async () => {
  await createOrg(ORG_LIVE, "org-nascimento-viva");
  await createOrg(ORGWITHOUTPIPELINE, "org-nascimento-sem-funil");
  await createOrg(ORG_ONLY_CLOSED, "org-nascimento-so-fechadas");
  await createOrg(ORG_GAIN_FIRST, "org-nascimento-ganho-primeiro");



  await pool.query("delete from crm_stages where organization_id = $1", [ORGWITHOUTPIPELINE]);
  await pool.query("delete from crm_pipelines where organization_id = $1", [ORGWITHOUTPIPELINE]);


  await pool.query(
    "delete from crm_stages where organization_id = $1 and is_won = false and is_lost = false",
    [ORG_ONLY_CLOSED],
  );


  await pool.query("delete from crm_stages where organization_id = $1", [ORG_GAIN_FIRST]);
  await pool.query("delete from crm_pipelines where organization_id = $1", [ORG_GAIN_FIRST]);
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, is_default, position)
     values ($1, 'Funil torto', 'funil-torto', true, 1000) returning id`,
    [ORG_GAIN_FIRST],
  );
  const pipelineTorto = rows[0]!.id;
  await pool.query(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position, is_won, is_lost) values
       ($1, $2, 'Ganho',   'ganho-torto',   0, true,  false),
       ($1, $2, 'Perdido', 'perdido-torto', 1, false, true),
       ($1, $2, 'Entrada', 'entrada-torta', 2, false, false)`,
    [ORG_GAIN_FIRST, pipelineTorto],
  );

  await createOrg(ORG_ENTRY_CONFIGURED, "org-nascimento-entrada-configurada");
  await pool.query("delete from crm_stages where organization_id = $1", [ORG_ENTRY_CONFIGURED]);
  await pool.query("delete from crm_pipelines where organization_id = $1", [
    ORG_ENTRY_CONFIGURED,
  ]);

  const { rows: pipelines } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, is_default, position) values
       ($1, 'Funil de captação', 'funil-de-captacao', true,  1000),
       ($1, 'Funil vizinho',     'funil-vizinho',     false, 2000)
     returning id`,
    [ORG_ENTRY_CONFIGURED],
  );
  pipelineConfigured = pipelines[0]!.id;
  pipelineNeighbor = pipelines[1]!.id;

  const { rows: stages } = await pool.query<{ id: string; slug: string }>(
    `insert into crm_stages (organization_id, pipeline_id, name, slug, position, is_won, is_lost) values
       ($1, $2, 'Conversas iniciadas', 'conversas-iniciadas', 0, false, false),
       ($1, $2, 'Em atendimento',      'em-atendimento',      1, false, false),
       ($1, $2, 'Proposta',            'proposta',            2, false, false),
       ($1, $3, 'Entrada do vizinho',  'entrada-do-vizinho',  0, false, false)
     returning id, slug`,
    [ORG_ENTRY_CONFIGURED, pipelineConfigured, pipelineNeighbor],
  );
  const bySlug = new Map(stages.map((e) => [e.slug, e.id]));
  stageStarted = bySlug.get("conversas-iniciadas")!;
  stageInService = bySlug.get("em-atendimento")!;
  stageProposal = bySlug.get("proposta")!;
  stageOfNeighbor = bySlug.get("entrada-do-vizinho")!;
});

afterAll(async () => {
  await pool.query("delete from organizations where id = any($1)", [
    [ORG_LIVE, ORGWITHOUTPIPELINE, ORG_ONLY_CLOSED, ORG_GAIN_FIRST, ORG_ENTRY_CONFIGURED],
  ]);
  await pool.end();
});

describe("the lead is BORN", () => {
  it("the organization is born with a standard funnel — without it, every happy path down is empty", async () => {
    const destination = await funilDeEntrada(db, ORG_LIVE);
    expect(destination, "org recém-criada tem de ter funil de entrada").not.toHaveProperty("erro");
  });

  it("enters the first stage of the standard funnel, linked to the contact", async () => {
    const contact = await createContact(ORG_LIVE, "Joana da Silva");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Joana da Silva",
    });

    expect(r.criado, `esperava criar, veio ${JSON.stringify(r)}`).toBe(true);
    if (!r.criado) return;

    const { rows } = await pool.query<{
      title: string;
      contact_id: string | null;
      status: string;
      stage_name: string;
      stage_position: string;
      pipeline_is_default: boolean;
    }>(
      `select l.title, l.contact_id, l.status, s.name as stage_name, s.position as stage_position,
              p.is_default as pipeline_is_default
         from crm_leads l
         join crm_stages s on s.id = l.stage_id
         join crm_pipelines p on p.id = l.pipeline_id
        where l.id = $1`,
      [r.leadId],
    );
    const lead = rows[0]!;


    expect(lead.contact_id, "o lead tem de apontar para o contato").toBe(contact);
    expect(lead.title).toBe("Joana da Silva");
    expect(lead.status).toBe("open");
    expect(lead.pipeline_is_default, "tem de nascer no funil de entrada").toBe(true);


    const { rows: first } = await pool.query<{ name: string }>(
      `select name from crm_stages
        where pipeline_id = (select pipeline_id from crm_leads where id = $1)
          and is_archived = false and is_won = false and is_lost = false
        order by position asc limit 1`,
      [r.leadId],
    );
    expect(lead.stage_name).toBe(first[0]!.name);
  });

  it("emits system activity — card that appears alone destroys confidence in automation", async () => {
    const contact = await createContact(ORG_LIVE, "Registro Silva");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Registro Silva",
    });
    expect(r.criado).toBe(true);
    if (!r.criado) return;

    const { rows } = await pool.query<{
      type: string;
      actor_kind: string | null;
      source_module: string;
      source_id: string | null;
      contact_id: string | null;
      reason: string | null;
    }>(
      `select type, actor_kind, source_module, source_id, contact_id, reason
         from crm_lead_activities where lead_id = $1`,
      [r.leadId],
    );
    expect(rows, "uma linha na timeline, exatamente").toHaveLength(1);
    const at = rows[0]!;
    expect(at.type).toBe("lead_created");


    expect(at.actor_kind).toBe("system");
    expect(at.source_module).toBe("canal.ingest");
    expect(at.source_id, "a conversa que originou fica registrada").toBe(CONVERSATION);
    expect(at.contact_id).toBe(contact);
    expect(at.reason).toBeTruthy();
  });

  it("the title comes from the REGISTER, not the payload — known contact does not become 'New contact'", async () => {
    const contact = await createContact(ORG_LIVE, "Conhecido Andrade");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: null,
    });
    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const { rows } = await pool.query<{ title: string }>("select title from crm_leads where id = $1", [
      r.leadId,
    ]);
    expect(rows[0]!.title).toBe("Conhecido Andrade");
  });

  it("TECHNICAL label in the registration does not leak into the card title", async () => {
    const contact = await createContact(ORG_LIVE, "Contato 543134@lid");
    await pool.query("update contacts set phone_number = '+5531955554444' where id = $1", [contact]);
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Contato 543134@lid",
    });
    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const { rows } = await pool.query<{ title: string }>("select title from crm_leads where id = $1", [
      r.leadId,
    ]);
    expect(rows[0]!.title).not.toMatch(/@lid|@c\.us/);

    expect(rows[0]!.title).toBe("+5531955554444");
  });

  it("no contact name, title is still readable — never technical identifier", async () => {
    const contact = await createContact(ORG_LIVE, null);
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "   ",
    });
    expect(r.criado).toBe(true);
    if (!r.criado) return;

    const { rows } = await pool.query<{ title: string }>("select title from crm_leads where id = $1", [
      r.leadId,
    ]);
    expect(rows[0]!.title).toBe("Novo contato pelo WhatsApp");
  });
});

describe("ONE lead per DEMAND, not one per message", () => {
  it("the second message does not open a second card", async () => {
    const contact = await createContact(ORG_LIVE, "Repetido Souza");
    const date = {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Repetido Souza",
    };

    const first = await garantirLeadDaConversa(db, date);
    const second = await garantirLeadDaConversa(db, date);

    expect(first.criado).toBe(true);
    expect(second.criado).toBe(false);
    if (second.criado) return;
    expect(second.motivo).toBe("ja_existe");

    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where contact_id = $1",
      [contact],
    );
    expect(rows[0]!.n, "um contato, um card").toBe("1");
  });

  it("after CLOSED, anyone who writes again opens a new demand", async () => {
    const contact = await createContact(ORG_LIVE, "Voltou Pereira");
    const date = {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Voltou Pereira",
    };

    const first = await garantirLeadDaConversa(db, date);
    expect(first.criado).toBe(true);
    if (!first.criado) return;

    await pool.query(
      "update crm_leads set status = 'won', closed_at = now() where id = $1",
      [first.leadId],
    );

    const second = await garantirLeadDaConversa(db, date);


    expect(second.criado, "negócio fechado não bloqueia negócio novo").toBe(true);

    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where contact_id = $1",
      [contact],
    );
    expect(rows[0]!.n).toBe("2");
  });
});

describe("when the lead is NOT born — and each refusal tells you why", () => {
  it("whoever asked to leave didn't see an opportunity", async () => {
    const contact = await createContact(ORG_LIVE, "Saiu Lima");
    await pool.query(
      "update contacts set is_blocked = true, blocked_reason = 'stop_keyword' where id = $1",
      [contact],
    );

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_LIVE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Saiu Lima",
    });

    expect(r.criado).toBe(false);
    if (r.criado) return;
    expect(r.motivo).toBe("contato_bloqueado");

    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where contact_id = $1",
      [contact],
    );
    expect(rows[0]!.n, "nenhum card para quem pediu para sair").toBe("0");
  });

  it("organization without a standard funnel refuses for its own reason — and doesn’t take the neighbor’s", async () => {
    const contact = await createContact(ORGWITHOUTPIPELINE, "Órfão Costa");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORGWITHOUTPIPELINE,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Órfão Costa",
    });

    expect(r.criado).toBe(false);
    if (r.criado) return;
    expect(r.motivo).toBe("sem_funil_de_entrada");

    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where contact_id = $1",
      [contact],
    );
    expect(rows[0]!.n).toBe("0");
  });

  it("funnel with only gain/loss stages refusal due to LACK OF STAGE, not lack of funnel", async () => {
    const contact = await createContact(ORG_ONLY_CLOSED, "Sem Etapa Dias");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_ONLY_CLOSED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Sem Etapa Dias",
    });

    expect(r.criado).toBe(false);
    if (r.criado) return;
    expect(r.motivo).toBe("sem_etapa");
  });
});

describe("the entry stage is never a closing stage", () => {
  it("funnel with 'Gain' in position 0 still causes the lead to be born in 'Entry'", async () => {
    const contact = await createContact(ORG_GAIN_FIRST, "Torto Alves");
    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_GAIN_FIRST,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Torto Alves",
    });

    expect(r.criado, `esperava criar, veio ${JSON.stringify(r)}`).toBe(true);
    if (!r.criado) return;

    const { rows } = await pool.query<{ name: string; is_won: boolean; is_lost: boolean }>(
      `select s.name, s.is_won, s.is_lost from crm_stages s
         join crm_leads l on l.stage_id = s.id where l.id = $1`,
      [r.leadId],
    );
    expect(rows[0]!.name).toBe("Income");
    expect(rows[0]!.is_won).toBe(false);
    expect(rows[0]!.is_lost).toBe(false);
  });
});

describe("three messages in a row DO NOT turn into three deals", () => {
  it("three SIMULTANEOUS entries from the same contact create ONE lead", async () => {
    const contact = await createContact(ORG_LIVE, "Ana Simultânea");

    const results = await Promise.all(
      [1, 2, 3].map(() =>
        garantirLeadDaConversa(db, {
          organizationId: ORG_LIVE,
          contactId: contact,
          conversationId: CONVERSATION,
          nomeDoContato: "Ana Simultânea",
        }),
      ),
    );

    const created = results.filter((r) => r.criado).length;
    expect(created, `esperava 1 criação, veio ${JSON.stringify(results)}`).toBe(1);



    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where organization_id = $1 and contact_id = $2",
      [ORG_LIVE, contact],
    );
    expect(Number(rows[0]!.n), "mais de um card para o mesmo contato").toBe(1);
  });

  it("the two that didn't create say `ja_existe`, not `erro`", async () => {


    const contact = await createContact(ORG_LIVE, "Bia Simultânea");
    const results = await Promise.all(
      [1, 2].map(() =>
        garantirLeadDaConversa(db, {
          organizationId: ORG_LIVE,
          contactId: contact,
          conversationId: CONVERSATION,
          nomeDoContato: "Bia Simultânea",
        }),
      ),
    );
    const notCreated = results.filter((r) => !r.criado);
    expect(notCreated).toHaveLength(1);
    expect(notCreated[0] && "motivo" in notCreated[0] ? notCreated[0].motivo : "?").toBe(
      "ja_existe",
    );
  });
});

describe("the entry stage declared in the funnel (#3011, slice 1)", () => {

  async function declararEntry(block: Record<string, unknown> | null): Promise<void> {
    await pool.query(
      `update crm_pipelines
          set settings = case
                when $2::jsonb is null then coalesce(settings, '{}'::jsonb) - 'entrada_do_inbox'
                else coalesce(settings, '{}'::jsonb) || jsonb_build_object('entrada_do_inbox', $2::jsonb)
              end
        where id = $1`,
      [pipelineConfigured, block === null ? null : JSON.stringify(block)],
    );
  }

  async function whereWasborn(
    leadId: string,
  ): Promise<{ stage_id: string; pipeline_id: string; stage_name: string; padrao: boolean }> {
    const { rows } = await pool.query<{
      stage_id: string;
      pipeline_id: string;
      stage_name: string;
      padrao: boolean;
    }>(
      `select l.stage_id, l.pipeline_id, s.name as stage_name, p.is_default as padrao
         from crm_leads l
         join crm_stages s on s.id = l.stage_id
         join crm_pipelines p on p.id = l.pipeline_id
        where l.id = $1`,
      [leadId],
    );
    return rows[0]!;
  }

  it("WITHOUT configuration, the card is born in the FIRST stage of the entry funnel — today's behavior", async () => {
    await declararEntry(null);
    const contact = await createContact(ORG_ENTRY_CONFIGURED, "Sem Config Silva");

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_ENTRY_CONFIGURED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Sem Config Silva",
    });

    expect(r.criado, `esperava criar, veio ${JSON.stringify(r)}`).toBe(true);
    if (!r.criado) return;

    const destination = await whereWasborn(r.leadId);
    expect(destination.pipeline_id, "o funil continua sendo o marcado como padrão").toBe(
      pipelineConfigured,
    );
    expect(destination.padrao).toBe(true);
    expect(destination.stage_name, "sem configuração, a primeira etapa aberta").toBe(
      "Conversations started",
    );
    expect(destination.stage_id).toBe(stageStarted);


    expect(r.stageId).toBe(stageStarted);
    expect(r.pipelineId).toBe(pipelineConfigured);
  });

  it("with the key on, the card is born at the DECLARED STAGE — and the second message does not open the second card", async () => {
    await declararEntry({ ativa: true, stage_id: stageInService });
    const contact = await createContact(ORG_ENTRY_CONFIGURED, "Declarada Dias");
    const date = {
      organizationId: ORG_ENTRY_CONFIGURED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Declarada Dias",
    };

    const first = await garantirLeadDaConversa(db, date);
    expect(first.criado, `esperava criar, veio ${JSON.stringify(first)}`).toBe(true);
    if (!first.criado) return;

    const destination = await whereWasborn(first.leadId);
    expect(destination.stage_name, "a etapa declarada vence a primeira do funil").toBe(
      "In progress",
    );
    expect(destination.stage_id).toBe(stageInService);
    expect(destination.stage_id).not.toBe(stageStarted);

    expect(destination.pipeline_id).toBe(pipelineConfigured);
    expect(destination.padrao).toBe(true);



    const second = await garantirLeadDaConversa(db, date);
    expect(second.criado).toBe(false);
    if (second.criado) return;
    expect(second.motivo).toBe("ja_existe");
    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where contact_id = $1",
      [contact],
    );
    expect(rows[0]!.n, "um contato, um card").toBe("1");
  });

  it("declared stage of ANOTHER funnel is not followed — the card is born in the first, and is born", async () => {
    await declararEntry({ ativa: true, stage_id: stageOfNeighbor });
    const contact = await createContact(ORG_ENTRY_CONFIGURED, "Vizinho Rocha");

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_ENTRY_CONFIGURED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Vizinho Rocha",
    });

    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const destination = await whereWasborn(r.leadId);
    expect(destination.pipeline_id, "o card não vai para o funil do vizinho").toBe(pipelineConfigured);
    expect(destination.stage_id).toBe(stageStarted);
  });

  it("step declared by ANOTHER organization is not followed — the tenant also applies in the configuration", async () => {
    const { rows } = await pool.query<{ id: string }>(
      "select id from crm_stages where organization_id = $1 order by position asc limit 1",
      [ORG_LIVE],
    );
    const stageAlheia = rows[0]!.id;
    await declararEntry({ ativa: true, stage_id: stageAlheia });
    const contact = await createContact(ORG_ENTRY_CONFIGURED, "Alheia Prado");

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_ENTRY_CONFIGURED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Alheia Prado",
    });

    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const destination = await whereWasborn(r.leadId);
    expect(destination.stage_id, "nada nasce em etapa de outra empresa").toBe(stageStarted);
  });

  it("step declared ARCHIVED is not followed — archiving is getting it out of the way", async () => {
    await declararEntry({ ativa: true, stage_id: stageProposal });
    await pool.query("update crm_stages set is_archived = true where id = $1", [stageProposal]);
    const contact = await createContact(ORG_ENTRY_CONFIGURED, "Arquivada Nunes");

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_ENTRY_CONFIGURED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Arquivada Nunes",
    });

    await pool.query("update crm_stages set is_archived = false where id = $1", [stageProposal]);

    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const destination = await whereWasborn(r.leadId);
    expect(destination.stage_id).toBe(stageStarted);
  });

  it("key OFF returns to the first step, even with the declared step still recorded", async () => {
    await declararEntry({ ativa: false, stage_id: stageInService });
    const contact = await createContact(ORG_ENTRY_CONFIGURED, "Desligada Freitas");

    const r = await garantirLeadDaConversa(db, {
      organizationId: ORG_ENTRY_CONFIGURED,
      contactId: contact,
      conversationId: CONVERSATION,
      nomeDoContato: "Desligada Freitas",
    });

    expect(r.criado).toBe(true);
    if (!r.criado) return;
    const destination = await whereWasborn(r.leadId);
    expect(destination.stage_name).toBe("Conversations started");
    expect(destination.stage_id).toBe(stageStarted);

    const { rows } = await pool.query<{ settings: { entrada_do_inbox?: unknown } }>(
      "select settings from crm_pipelines where id = $1",
      [pipelineConfigured],
    );
    expect(rows[0]!.settings.entrada_do_inbox).toEqual({
      ativa: false,
      stage_id: stageInService,
    });
  });
});
