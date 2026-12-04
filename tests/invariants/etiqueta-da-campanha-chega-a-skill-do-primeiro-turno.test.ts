import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { etiquetasParaOMatcher } from "@/lib/agent-engine/agent/etiquetas-do-matcher";
import { matchSkills, type LoadedSkill } from "@/lib/agent-engine/agent/skills";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});
afterAll(() => pool.end());

const ORG = randomUUID();
const OTHER_ORG = randomUUID();
const SESSION = randomUUID();
const PIPELINE = randomUUID();
const STAGE = randomUUID();


function logThatNotes() {
  const notices: string[] = [];
  return {
    avisos: notices,
    log: {
      info: () => {},
      warn: (msg: string) => {
        notices.push(msg);
      },
      error: (msg: string) => {
        notices.push(msg);
      },
    },
  };
}

const skillOfLaw: LoadedSkill = {
  versionId: randomUUID(),
  name: "abordagem-advocacia",
  description: "abordagem para escritórios",
  body: "corpo",
  matcher: { any_keywords: ["processo"], any_tags: ["advocacia"] },
  manifest: [],
};

const skillOfAesthetics: LoadedSkill = {
  versionId: randomUUID(),
  name: "abordagem-estetica",
  description: "abordagem para clínicas de estética",
  body: "corpo",
  matcher: { any_keywords: ["botox"], any_tags: ["estetica"] },
  manifest: [],
};

async function contact(tags: string[] = []): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into contacts(id, organization_id, name, tags) values ($1, $2, 'Clínica Teste', $3)`,
    [id, ORG, tags],
  );
  return id;
}

async function conversation(contactId: string): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `insert into conversations(id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false)`,
    [id, ORG, contactId, SESSION],
  );
  return id;
}

async function deal(contactId: string, tags: string[]): Promise<void> {
  await pool.query(
    `insert into crm_leads(id, organization_id, pipeline_id, stage_id, title, contact_id, status, tags)
     values ($1, $2, $3, $4, 'Negócio', $5, 'open', $6)`,
    [randomUUID(), ORG, PIPELINE, STAGE, contactId, tags],
  );
}


async function campaignBrand(contactId: string, labels: string[]) {
  const { rows } = await pool.query(
    `select public.fn_contato_adicionar_etiquetas($1, $2, $3) as r`,
    [ORG, contactId, labels],
  );
  return rows[0].r as { tags: string[]; adicionadas: string[] };
}

async function readLabels(org: string, conversationId: string) {
  const { avisos: notices, log } = logThatNotes();
  const tags = await etiquetasParaOMatcher(
    pool,
    org,
    conversationId,
    [skillOfAesthetics],
    undefined,
    log,
  );
  return { tags, avisos: notices };
}

beforeAll(async () => {
  for (const [id, name] of [
    [ORG, "etiqueta-da-campanha-a"],
    [OTHER_ORG, "etiqueta-da-campanha-b"],
  ]) {
    await pool.query(
      `insert into organizations(id, slug, legal_name, display_name) values ($1::uuid, $2::text, $2::text, $2::text)`,
      [id, name],
    );
  }
  await pool.query(
    `insert into channel_sessions(id, organization_id, provider, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'waha', 'etiqueta-da-campanha', 'WORKING', '\\x00'::bytea)`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into crm_pipelines(id, organization_id, name, slug) values ($1::uuid, $2, 'Funil', $1::text)`,
    [PIPELINE, ORG],
  );
  await pool.query(
    `insert into crm_stages(id, organization_id, pipeline_id, name, slug, position)
     values ($1, $2, $3, 'Entrada', 'entrada', 1)`,
    [STAGE, ORG, PIPELINE],
  );
});

describe("the campaign tag reaches the first round skill", () => {
  it("the contact marked by the campaign pulls the skill with the customer just saying 'Hello'", async () => {
    const id = await contact();
    const conv = await conversation(id);


    const before = await readLabels(ORG, conv);
    expect(before.avisos).toEqual([]);
    expect(matchSkills([skillOfAesthetics], "Olá", before.tags).matched).toHaveLength(0);

    const marked = await campaignBrand(id, ["estetica"]);
    expect(marked.adicionadas).toEqual(["estetica"]);

    const after = await readLabels(ORG, conv);
    expect(after.avisos).toEqual([]);
    expect(after.tags).toContain("estetica");
    const result = matchSkills([skillOfAesthetics], "Olá", after.tags);
    expect(result.matched.map((s) => s.name)).toEqual(["abordagem-estetica"]);
    expect(result.motivos.get(result.matched[0]!)).toBe("etiqueta");
  });

  it("the tag that is not from the skill does not pull it", async () => {
    const id = await contact();
    const conv = await conversation(id);
    await campaignBrand(id, ["advocacia"]);

    const { tags, avisos: notices } = await readLabels(ORG, conv);
    expect(notices).toEqual([]);
    expect(tags).toContain("advocacia");
    expect(matchSkills([skillOfAesthetics], "Olá", tags).matched).toHaveLength(0);
  });

  it("removing the tag from the token removes the skill the next turn (nothing is cached)", async () => {
    const id = await contact();
    const conv = await conversation(id);
    await campaignBrand(id, ["estetica"]);
    expect(
      matchSkills([skillOfAesthetics], "Olá", (await readLabels(ORG, conv)).tags).matched,
    ).toHaveLength(1);

    await pool.query(`update contacts set tags = '{}' where id = $1`, [id]);

    expect(
      matchSkills([skillOfAesthetics], "Olá", (await readLabels(ORG, conv)).tags).matched,
    ).toHaveLength(0);
  });

  it("with two skills, only the one from the campaign tag enters", async () => {
    const id = await contact();
    const conv = await conversation(id);
    await campaignBrand(id, ["advocacia"]);

    const { tags } = await readLabels(ORG, conv);
    const { matched } = matchSkills([skillOfAesthetics, skillOfLaw], "Olá", tags);
    expect(matched.map((s) => s.name)).toEqual(["abordagem-advocacia"]);
  });

  it("the business tag does not activate skill: the selection by business does not have an approved rule", async () => {
    const id = await contact();
    const conv = await conversation(id);
    await deal(id, ["estetica"]);

    const { tags, avisos: notices } = await readLabels(ORG, conv);
    expect(notices).toEqual([]);
    expect(tags).toEqual([]);
  });

  it("one organization's campaign does not tag another's contact", async () => {
    const id = await contact();
    await pool.query(`select public.fn_contato_adicionar_etiquetas($1, $2, $3)`, [
      OTHER_ORG,
      id,
      ["estetica"],
    ]);

    const { rows } = await pool.query(`select tags from contacts where id = $1`, [id]);
    expect(rows[0].tags).toEqual([]);
  });

  it("one organization's conversation is not read with another's id", async () => {
    const id = await contact(["estetica"]);
    const conv = await conversation(id);

    const { tags, avisos: notices } = await readLabels(OTHER_ORG, conv);
    expect(notices).toEqual([]);
    expect(tags).toEqual([]);
  });
});
