import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { randomUUID } from "node:crypto";

import { prospectingConversationContext } from "@/lib/prospecting/context";
import { gravarPrevia, previaDoAgente, type DadosDaPrevia } from "@/lib/prospecting/previa";
import {
  EDICAO_DO_BRIEFING_SQL,
  editBriefing,
  MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR,
} from "@/lib/prospecting/store";
import { campaignConfigSchema } from "@/lib/prospecting/schema";
import {
  criarFixtureDeOfertas,
  limparFixtureDeOfertas,
  type FixtureDeOfertas,
} from "../support/prospeccao-ofertas-fixture";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Esta prova exige o Postgres efêmero de test:db.");

const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 4,
  statement_timeout: 5000,
});

const TEXT_OLD = "Converse com empresas que responderam à campanha.";
const CRITERION_OLD = "Confirmar como a empresa atende os pedidos de seus clientes.";

const NEW = {
  instruction: "Ofereça a auditoria do site e proponha uma conversa de quinze minutos.",
  qualification: "Confirmou que os pedidos chegam pelo WhatsApp e quer responder mais rápido.",
  ofertas: ["site", "automacao_crm"] as const,
};

let f: FixtureDeOfertas;

let running: FixtureDeOfertas;
let orgAlheia: string;

const inQueue = { candidate: randomUUID(), contact: randomUUID(), conversation: "" };
const PREVIEW_OLD = "Olá! Rascunho escrito com o texto antigo da campanha.";

const ORG = "0a130000-0000-4000-8000-000000000001";
const ORG_B = "0a130000-0000-4000-8000-000000000002";

async function configOf(id: string): Promise<Record<string, unknown> | null> {
  const { rows } = await pool.query("select config from prospecting_campaigns where id=$1", [id]);
  return rows[0]?.config ?? null;
}

async function historyOf(conversation: string) {
  const { rows: messages } = await pool.query(
    "select id, body, direction, sent_at from messages where conversation_id=$1 order by id",
    [conversation],
  );
  const { rows: candidates } = await pool.query(
    "select id, status, conversation_id, message_id, contact_id, data from prospecting_candidates where conversation_id=$1 order by id",
    [conversation],
  );
  return { mensagens: messages, candidatos: candidates };
}

beforeAll(async () => {
  orgAlheia = "0a130000-0000-4000-8000-000000000099";
  for (const [org, slug] of [
    [ORG, "edicao-qa-a"],
    [ORG_B, "edicao-qa-b"],
    [orgAlheia, "edicao-qa-alheia"],
  ] as const) {
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Edição QA','Edição QA')",
      [org, slug],
    );
  }
  f = await criarFixtureDeOfertas(pool, ORG);
  running = await criarFixtureDeOfertas(pool, ORG_B);


  const phone = `+5511988${String(parseInt(inQueue.contact.slice(0, 8), 16)).slice(-6).padStart(6, "0")}`;
  await pool.query(
    "insert into contacts(id,organization_id,name,display_name,phone_number) values($1,$2,'Na fila QA','Na fila QA',$3)",
    [inQueue.contact, ORG, phone],
  );
  const { rows } = await pool.query<{ boundary: { conversation_id: string } }>(
    "select fn_service_begin($1,$2,$3) as boundary",
    [ORG, inQueue.contact, f.channel],
  );
  inQueue.conversation = rows[0]!.boundary.conversation_id;
  const verificado = "2026-11-01T00:00:00.000Z";
  await pool.query(
    "insert into prospecting_candidates(id,organization_id,campaign_id,place_id,phone,data,status,contact_id) values($1,$2,$3,$4,$5,$6::jsonb,'queued',$7)",
    [
      inQueue.candidate, ORG, f.campaign, `na-fila-${inQueue.candidate}`, phone,
      JSON.stringify({
        key: inQueue.candidate, name: "Na fila QA", phone: phone, website: null,
        category: "Clínicas", address: null, maps_url: null, rating: null, reviews: 0,
        emails: [], socials: [],
        site: {
          ver: 1, classe: "sem-site", problemas: [], checklist: { tem: [], falta: [] },
          final_url: null, http_status: null, tempo_ms: null, conteudo_resumo: null,
          pagespeed: null, verificado_em: verificado, provisorio: false, tentativas: 0,
        },
        previa: {
          texto: PREVIEW_OLD, baseada_em: `sem-site@${verificado}`,
          gerada_em: verificado, agente_id: f.agent,
        },
      }),
      inQueue.contact,
    ],
  );
  await pool.query(
    "update prospecting_campaigns set status='running', channel_session_id=(config->>'channel_session_id')::uuid where id=$1",
    [running.campaign],
  );
});

afterAll(async () => {
  try {

    if (inQueue.conversation)
      await pool.query("delete from conversations where id=$1", [inQueue.conversation]);
    if (f) await limparFixtureDeOfertas(pool, f);
    await pool.query("delete from contacts where id=$1", [inQueue.contact]);
    if (running) await limparFixtureDeOfertas(pool, running);
    for (const org of [ORG, ORG_B, orgAlheia]) {
      await pool.query("delete from organizations where id=$1", [org]);
    }
  } finally {
    await pool.end();
  }
});

describe("the paused campaign starts speaking the new text, and only it", () => {
  it("before editing the context of the conversation brings the old text", async () => {
    const text = await prospectingConversationContext(pool, f.org, f.conversation);
    expect(text).toContain(`Objetivo definido pelo operador: ${TEXT_OLD}`);
    expect(text).toContain(`Critérios de qualificação a confirmar com a pessoa: ${CRITERION_OLD}`);
  });

  it("edit instruction, criteria and offers and preserve the rest of the configuration", async () => {
    const before = (await configOf(f.campaign)) ?? {};
    const result = await editBriefing(pool as unknown as pg.Pool, f.org, f.campaign, {
      ...NEW,
      ofertas: [...NEW.ofertas],
    });
    expect(result.previous).toEqual({
      instruction: TEXT_OLD,
      qualification: CRITERION_OLD,
      ofertas: ["site", "automacao_crm", "automacao_n8n"],
    });
    const after = (await configOf(f.campaign)) ?? {};
    expect(after).toEqual({
      ...before,
      instruction: NEW.instruction,
      qualification: NEW.qualification,
      ofertas: [...NEW.ofertas],
      briefing_editado_em: expect.any(String),
    });

    for (const key of [
      "agent_id",
      "channel_session_id",
      "pipeline_id",
      "stage_id",
      "qualified_stage_id",
      "legal_basis_ref",
      "daily_limit",
      "interval_minutes",
    ]) {
      expect(after[key], `a chave ${key} não pode mudar na edição do briefing`).toEqual(
        before[key],
      );
    }

    expect(campaignConfigSchema.safeParse(after).success).toBe(true);
  });

  it("the ALREADY OPEN conversation continues with the text it started with", async () => {
    const text = await prospectingConversationContext(pool, f.org, f.conversation);
    expect(text).toContain(`Objetivo definido pelo operador: ${TEXT_OLD}`);
    expect(text).toContain(`Critérios de qualificação a confirmar com a pessoa: ${CRITERION_OLD}`);
    expect(text).not.toContain(NEW.instruction);
  });

  it("the preview written with the old text leaves the queue", async () => {
    const { rows } = await pool.query<{ data: Record<string, unknown> }>(
      "select data from prospecting_candidates where id=$1",
      [inQueue.candidate],
    );
    expect(rows[0]?.data).not.toHaveProperty("previa");

    expect(rows[0]?.data).toHaveProperty("site");
  });

  it("the preview that the preparation ended with the old text DURING the edition is expired", async () => {

    await gravarPrevia(pool, {
      organizationId: f.org,
      campaignId: f.campaign,
      candidateId: inQueue.candidate,
      previa: {
        texto: PREVIEW_OLD,
        baseada_em: "sem-site@2026-11-01T00:00:00.000Z",
        gerada_em: new Date().toISOString(),
        agente_id: f.agent,
      },
    });
    const cfg = campaignConfigSchema.parse(await configOf(f.campaign));
    const { rows } = await pool.query<{ data: DadosDaPrevia }>(
      "select data from prospecting_candidates where id=$1",
      [inQueue.candidate],
    );
    expect(previaDoAgente(rows[0]!.data, cfg.agent_id, cfg.briefing_editado_em)).toBeNull();

    await gravarPrevia(pool, {
      organizationId: f.org,
      campaignId: f.campaign,
      candidateId: inQueue.candidate,
      previa: {
        texto: "Olá! Rascunho com o texto novo.",
        baseada_em: "sem-site@2026-11-01T00:00:00.000Z",
        gerada_em: new Date().toISOString(),
        agente_id: f.agent,
        briefing_editado_em: cfg.briefing_editado_em,
      },
    });
    const { rows: after } = await pool.query<{ data: DadosDaPrevia }>(
      "select data from prospecting_candidates where id=$1",
      [inQueue.candidate],
    );
    expect(previaDoAgente(after[0]!.data, cfg.agent_id, cfg.briefing_editado_em)?.texto).toBe(
      "Olá! Rascunho com o texto novo.",
    );
  });

  it("the company approached AFTER editing talks to the new text, without the old one", async () => {

    await pool.query(
      "update prospecting_candidates set status='sent', conversation_id=$2, attempted_at=now() where id=$1",
      [inQueue.candidate, inQueue.conversation],
    );
    const text = await prospectingConversationContext(pool, f.org, inQueue.conversation);
    expect(text).toContain(`Objetivo definido pelo operador: ${NEW.instruction}`);
    expect(text).toContain(
      `Critérios de qualificação a confirmar com a pessoa: ${NEW.qualification}`,
    );
    expect(text).not.toContain(TEXT_OLD);
    expect(text).not.toContain(CRITERION_OLD);

    expect(text).toContain(
      "O que esta campanha vende, em ordem: Site profissional; Automação do atendimento (CRM).",
    );
  });

  it("the campaign remains paused after editing", async () => {
    const { rows } = await pool.query("select status from prospecting_campaigns where id=$1", [
      f.campaign,
    ]);
    expect(rows[0]?.status).toBe("paused");
  });
});

describe("the conversation already in progress is not rewritten", () => {
  it("messages and candidate remain as they were: no history re-recorded", async () => {

    const before = await historyOf(f.conversation);
    await editBriefing(pool as unknown as pg.Pool, f.org, f.campaign, {
      instruction: `${NEW.instruction} Peça permissão antes de falar de preço.`,
      qualification: NEW.qualification,
      ofertas: ["automacao_crm"],
    });
    const after = await historyOf(f.conversation);
    expect(after).toEqual(before);
    expect(after.mensagens).toHaveLength(1);
  });

  it("not even the second edition reaches the NEXT round of already open conversations", async () => {

    const text = await prospectingConversationContext(pool, f.org, f.conversation);
    expect(text).toContain(`Objetivo definido pelo operador: ${TEXT_OLD}`);
    expect(text).not.toContain("Peça permissão antes de falar de preço.");

    const ofQueue = await prospectingConversationContext(pool, f.org, inQueue.conversation);
    expect(ofQueue).toContain(`Objetivo definido pelo operador: ${NEW.instruction}`);
    expect(ofQueue).not.toContain("Peça permissão antes de falar de preço.");

    const { rows } = await pool.query<{ body: string }>(
      "select body from messages where conversation_id=$1",
      [f.conversation],
    );
    expect(rows[0]?.body).toContain("Este é o histórico sintético da prova");
  });
});

describe("those who can't edit don't change anything", () => {
  it("campaign running: 409 with the sisters' message, and the line doesn't change", async () => {
    const before = await configOf(running.campaign);
    await expect(
      editBriefing(pool as unknown as pg.Pool, running.org, running.campaign, {
        ...NEW,
        ofertas: [...NEW.ofertas],
      }),
    ).rejects.toMatchObject({ status: 409, message: MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR });
    expect(await configOf(running.campaign)).toEqual(before);
  });

  it("the raw update also refuses the campaign to run — the guard doesn’t just reside in reading", async () => {
    const before = await configOf(running.campaign);
    const { rows } = await pool.query(EDICAO_DO_BRIEFING_SQL, [
      running.org,
      running.campaign,
      "Qualquer texto novo.",
      "Qualquer critério novo.",
      JSON.stringify(["site"]),
      new Date().toISOString(),
    ]);
    expect(rows).toHaveLength(0);
    expect(await configOf(running.campaign)).toEqual(before);
  });

  it("another organization, with the right campaign id, receives 404 and the line does not change", async () => {
    const before = await configOf(f.campaign);
    await expect(
      editBriefing(pool as unknown as pg.Pool, orgAlheia, f.campaign, {
        ...NEW,
        ofertas: [...NEW.ofertas],
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await configOf(f.campaign)).toEqual(before);
  });

  it("the raw update also refuses the wrong organization", async () => {
    const before = await configOf(f.campaign);
    const { rows } = await pool.query(EDICAO_DO_BRIEFING_SQL, [
      orgAlheia,
      f.campaign,
      "Qualquer texto novo.",
      "Qualquer critério novo.",
      JSON.stringify(["site"]),
      new Date().toISOString(),
    ]);
    expect(rows).toHaveLength(0);
    expect(await configOf(f.campaign)).toEqual(before);
  });

  it("campaign paused WITHOUT configuration refuses: `null || jsonb` would delete everything", async () => {
    const empty = await criarFixtureDeOfertas(pool, f.org);
    try {
      await pool.query("update prospecting_campaigns set config=null where id=$1", [empty.campaign]);
      await expect(
        editBriefing(pool as unknown as pg.Pool, f.org, empty.campaign, {
          ...NEW,
          ofertas: [...NEW.ofertas],
        }),
      ).rejects.toMatchObject({ status: 409 });
      expect(await configOf(empty.campaign)).toBeNull();
    } finally {
      await limparFixtureDeOfertas(pool, empty);
    }
  });
});
