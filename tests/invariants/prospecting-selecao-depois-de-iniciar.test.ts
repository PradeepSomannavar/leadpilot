import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RAZAO_NAO_SELECIONADA } from "@/lib/prospecting/schema";
import {
  DESCARTAR_DESMARCADAS_SQL,
  FILA_DESMARCAR_SQL,
  descartarDesmarcadas,
  selecionarNaFila,
} from "@/lib/prospecting/store";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});
const db = pool as unknown as pg.Pool;

const ORG = "0b120000-0000-4000-8000-000000000001";
const ORG_B = "0b120000-0000-4000-8000-000000000002";
const PAUSED_IN_SEND = "0b120000-1111-4000-8000-000000000001";
const PAUSED_TO_START = "0b120000-1111-4000-8000-000000000002";
const RUNNING = "0b120000-1111-4000-8000-000000000003";
const DRAFT = "0b120000-1111-4000-8000-000000000004";
const OF_OTHER_ORG = "0b120000-1111-4000-8000-000000000005";

const CONFIG = {
  agent_id: "0b120000-2222-4000-8000-000000000001",
  channel_session_id: "0b120000-2222-4000-8000-000000000002",
  pipeline_id: "0b120000-2222-4000-8000-000000000003",
  stage_id: "0b120000-2222-4000-8000-000000000004",
  qualified_stage_id: "0b120000-2222-4000-8000-000000000005",
  instruction: "Vender consultoria para clínicas.",
  qualification: "Confirmou a necessidade e a decisão.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "LIA-teste",
};

let channel = "";

async function conversation(n: number): Promise<string> {
  const contact = `0b120000-6666-4000-8000-${String(n).padStart(12, "0")}`;
  const conv = `0b120000-4444-4000-8000-${String(n).padStart(12, "0")}`;
  await pool.query(
    "insert into contacts(id,organization_id,display_name) values($1,$2,'Empresa de teste')",
    [contact, ORG],
  );
  await pool.query(
    "insert into conversations(id,organization_id,contact_id,channel_session_id,status) values($1,$2,$3,$4,'open')",
    [conv, ORG, contact, channel],
  );
  return conv;
}

let counter = 0;
const phone = () => `+55119999${String(++counter).padStart(5, "0")}`;
const cand = (n: number) => `0b120000-3333-4000-8000-${String(n).padStart(12, "0")}`;

async function campaign(id: string, org: string, status: string, config: unknown) {
  await pool.query(


    `insert into prospecting_campaigns(id,organization_id,request_id,name,search,status,config,channel_session_id)
     values ($1,$2,gen_random_uuid(),$3,'{}',$4,$5::jsonb,($5::jsonb->>'channel_session_id')::uuid)`,
    [id, org, `c-${id.slice(-3)}`, status, config === null ? null : JSON.stringify(config)],
  );
}
async function candidate(
  n: number,
  camp: string,
  org: string,
  fields: {
    status?: string;
    selected?: boolean;
    error?: string | null;
    conversation?: string | null;
    contact?: string | null;
    salt?: boolean;
  } = {},
) {
  await pool.query(
    `insert into prospecting_candidates(id,organization_id,campaign_id,place_id,phone,data,status,selected,error,conversation_id,contact_id,suppression_salt)
     values ($1,$2,$3,$4,$5,'{}'::jsonb,$6,$7,$8,$9,$10,$11)`,
    [
      cand(n),
      org,
      camp,
      `place-${n}`,
      phone(),
      fields.status ?? "queued",
      fields.selected ?? true,
      fields.error ?? null,
      fields.conversation ?? null,
      fields.contact ?? null,
      fields.salt ? Buffer.alloc(32, 1) : null,
    ],
  );
}
async function state(n: number) {
  const { rows } = await pool.query(
    "select status, selected, error from prospecting_candidates where id = $1",
    [cand(n)],
  );
  return rows[0] as { status: string; selected: boolean; error: string | null } | undefined;
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations(id,slug,legal_name,display_name) values
       ($1,'sel-a','A','A'), ($2,'sel-b','B','B')`,
    [ORG, ORG_B],
  );
  channel = (
    await pool.query(
      "insert into channel_sessions(organization_id,waha_session_name,status,webhook_secret_encrypted) values($1,gen_random_uuid()::text,'WORKING',decode('00','hex')) returning id",
      [ORG],
    )
  ).rows[0].id;
  await campaign(PAUSED_IN_SEND, ORG, "paused", { ...CONFIG, funnel_entry: "on_send" });
  await campaign(PAUSED_TO_START, ORG, "paused", { ...CONFIG, funnel_entry: "on_start" });
  await campaign(RUNNING, ORG, "running", { ...CONFIG, funnel_entry: "on_send" });
  await campaign(DRAFT, ORG, "draft", null);
  await campaign(OF_OTHER_ORG, ORG_B, "paused", { ...CONFIG, funnel_entry: "on_send" });
});
afterAll(() => pool.end());

describe("unmark who is in the queue", () => {
  it("removes only those who are `queued` from the queue, with the operator's reason; Those who have already tried don't change", async () => {
    await candidate(1, PAUSED_IN_SEND, ORG, { status: "queued" });
    await candidate(2, PAUSED_IN_SEND, ORG, { status: "sent" });
    await candidate(3, PAUSED_IN_SEND, ORG, { status: "failed", error: "x" });
    await candidate(4, PAUSED_IN_SEND, ORG, { status: "sending" });
    const r = await selecionarNaFila(
      db,
      ORG,
      PAUSED_IN_SEND,
      [cand(1), cand(2), cand(3), cand(4)],
      false,
    );
    expect(r.changed_ids).toEqual([cand(1)]);
    expect(await state(1)).toEqual({
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
    });
    expect((await state(2))?.status).toBe("sent");
    expect((await state(3))?.status).toBe("failed");
    expect((await state(4))?.status).toBe("sending");
  });
});

describe("mark again", () => {
  it("in `on_send` mode, returns to the queue from which the operator took", async () => {
    const r = await selecionarNaFila(db, ORG, PAUSED_IN_SEND, [cand(1)], true);
    expect(r.changed_ids).toEqual([cand(1)]);
    expect(await state(1)).toEqual({ status: "queued", selected: true, error: null });
  });

  it("DO NOT resuscitate those who have been rejected by the product: no telephone number and contact details that already existed are still out", async () => {
    await candidate(10, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: true,
      error: "Sem telefone brasileiro válido.",
    });
    await candidate(11, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: true,
      error: "Contato já existe no CRM; atendimento preservado.",
    });
    const r = await selecionarNaFila(db, ORG, PAUSED_IN_SEND, [cand(10), cand(11)], true);
    expect(r.changed_ids).toEqual([]);
    expect((await state(10))?.status).toBe("skipped");
    expect((await state(11))?.status).toBe("skipped");
  });

  it("in `on_start` mode, only those who ALREADY have a conversation return: unchecked before starting, never gained contact", async () => {
    await candidate(20, PAUSED_TO_START, ORG, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
      conversation: null,
    });
    await candidate(21, PAUSED_TO_START, ORG, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
      conversation: await conversation(21),
    });
    const r = await selecionarNaFila(db, ORG, PAUSED_TO_START, [cand(20), cand(21)], true);
    expect(r.changed_ids).toEqual([cand(21)]);
    expect((await state(20))?.status).toBe("skipped");
    expect((await state(21))?.status).toBe("queued");
  });
});

describe("those who cannot change the queue do not change anything", () => {
  it("campaign RUNNING: 409, and the line does not change", async () => {
    await candidate(30, RUNNING, ORG, { status: "queued" });
    await expect(selecionarNaFila(db, ORG, RUNNING, [cand(30)], false)).rejects.toMatchObject({
      status: 409,
    });
    expect((await state(30))?.status).toBe("queued");
  });

  it("campaign in draft: 409 (there is value in the `select` of the initial pick)", async () => {
    await expect(selecionarNaFila(db, ORG, DRAFT, [cand(30)], false)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("another organization, with the right ids, receives 404 and nothing changes", async () => {
    await candidate(40, PAUSED_IN_SEND, ORG, { status: "queued" });
    await expect(
      selecionarNaFila(db, ORG_B, PAUSED_IN_SEND, [cand(40)], false),
    ).rejects.toMatchObject({ status: 404 });
    expect((await state(40))?.status).toBe("queued");
  });

  it("raw SQL also refuses the wrong organization — the guard doesn't just reside in reading before", async () => {
    const { rows } = await pool.query(FILA_DESMARCAR_SQL, [
      ORG_B,
      PAUSED_IN_SEND,
      [cand(40)],
      RAZAO_NAO_SELECIONADA,
    ]);
    expect(rows).toHaveLength(0);
    expect((await state(40))?.status).toBe("queued");
  });

  it("raw SQL does not reach candidate from ANOTHER campaign from the same organization", async () => {
    const { rows } = await pool.query(FILA_DESMARCAR_SQL, [
      ORG,
      PAUSED_TO_START,
      [cand(40)],
      RAZAO_NAO_SELECIONADA,
    ]);
    expect(rows).toHaveLength(0);
  });
});

describe("delete unchecked ones", () => {
  beforeAll(async () => {

    await candidate(50, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
    });

    await candidate(51, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
      conversation: await conversation(51),
    });

    await candidate(52, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
      salt: true,
    });

    await candidate(53, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: true,
      error: "Sem telefone brasileiro válido.",
    });

    await candidate(54, PAUSED_IN_SEND, ORG, { status: "queued", selected: true });

    await candidate(55, OF_OTHER_ORG, ORG_B, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
    });
  });

  it("ONLY deletes the search line that the operator took and that never became a CRM record", async () => {
    const r = await descartarDesmarcadas(db, ORG, PAUSED_IN_SEND);
    expect(r.discarded, "só a 50 é descartável neste ponto").toBe(1);
    expect(await state(50)).toBeUndefined();
    expect(await state(51), "já tem conversa: é registro do CRM").toBeDefined();
    expect(await state(52), "linha-tomba de supressão nunca se apaga").toBeDefined();
    expect(await state(53), "recusada pelo produto, não escolhida pelo operador").toBeDefined();
    expect(await state(54), "marcada e na fila").toBeDefined();
  });

  it("company that already has CONTACT, even without conversation or business, is also not deleted", async () => {
    const contact = "0b120000-6666-4000-8000-000000000099";
    await pool.query(
      "insert into contacts(id,organization_id,display_name) values($1,$2,'Empresa com contato')",
      [contact, ORG],
    );
    await candidate(56, PAUSED_IN_SEND, ORG, {
      status: "skipped",
      selected: false,
      error: RAZAO_NAO_SELECIONADA,
      contact: contact,
    });
    const r = await descartarDesmarcadas(db, ORG, PAUSED_IN_SEND);
    expect(r.discarded).toBe(0);
    expect(await state(56)).toBeDefined();
  });

  it("in DRAFT, deletes the unmarked `new` and preserves the marked one", async () => {
    await candidate(60, DRAFT, ORG, { status: "new", selected: false });
    await candidate(61, DRAFT, ORG, { status: "new", selected: true });
    const r = await descartarDesmarcadas(db, ORG, DRAFT);
    expect(r.discarded).toBe(1);
    expect(await state(60)).toBeUndefined();
    expect(await state(61)).toBeDefined();
  });

  it("the other organization loses nothing", async () => {
    expect(await state(55)).toBeDefined();
  });

  it("raw SQL also respects organization and campaign", async () => {
    const { rows } = await pool.query(DESCARTAR_DESMARCADAS_SQL, [
      ORG,
      OF_OTHER_ORG,
      RAZAO_NAO_SELECIONADA,
    ]);
    expect(rows).toHaveLength(0);
    expect(await state(55)).toBeDefined();
  });

  it("campaign running: 409", async () => {
    await expect(descartarDesmarcadas(db, ORG, RUNNING)).rejects.toMatchObject({ status: 409 });
  });

  it("other organization: 404", async () => {
    await expect(descartarDesmarcadas(db, ORG_B, PAUSED_IN_SEND)).rejects.toMatchObject({
      status: 404,
    });
  });
});
