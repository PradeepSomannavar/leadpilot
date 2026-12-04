import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { performHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { registrarNomeInformado } from "@/lib/contacts/nome-informado";

import { GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

const OTHER_ORG = "dddddddd-3784-4000-8000-0000000000f1";
const C_EMPTY = "dddddddd-3784-4000-8000-0000000000a1";
const C_FULL = "dddddddd-3784-4000-8000-0000000000a2";
const V_EMPTY = "dddddddd-3784-4000-8000-0000000000b1";
const V_FULL = "dddddddd-3784-4000-8000-0000000000b2";
const M_EMPTY = "dddddddd-3784-4000-8000-0000000000c1";
const M_FULL = "dddddddd-3784-4000-8000-0000000000c2";
const C_H = "dddddddd-3784-4000-8000-0000000000a3";
const V_H = "dddddddd-3784-4000-8000-0000000000b3";
const C_H_2 = "dddddddd-3784-4000-8000-0000000000a4";
const V_H_2 = "dddddddd-3784-4000-8000-0000000000b4";
const C_H_3 = "dddddddd-3784-4000-8000-0000000000a5";
const V_H_3 = "dddddddd-3784-4000-8000-0000000000b5";

const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({ connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`, max: 2 });
const logMudo = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Parameters<typeof performHumanHandoff>[2]["log"];
const nothing = async () => undefined;

function flag(v: boolean, key = "nome_informado_no_atendimento") {
  sql(`update public.organizations set settings = coalesce(settings,'{}'::jsonb) || jsonb_build_object('crm', coalesce(settings->'crm','{}'::jsonb) || jsonb_build_object('${key}', ${v})) where id = '${GOV_ORG}';`);
}
const NOTICE_ENABLED = `insert into public.config_aviso_de_caso (organization_id, channel_session_id, telefone_destino, ligado) values ('${GOV_ORG}','${GOV_SESSION}','+5531998966398',true) on conflict (organization_id) do update set ligado=true;`;
async function name(id: string) {
  const { rows } = await pool.query<{ name: string | null }>(`select name from contacts where id=$1`, [id]);
  return rows[0]?.name ?? null;
}
async function audits(id: string) {
  const { rows } = await pool.query<{ n: string }>(`select count(*)::text n from api_audit_log where action='contact.field_auto_applied' and resource_id=$1`, [id]);
  return Number(rows[0]?.n);
}
const ids = (contactId: string, conversationId: string, messageId: string, organizationId = GOV_ORG) =>
  ({ organizationId, contactId, conversationId, messageId, serviceRevision: 1 });

let settingsBefore: unknown = {};
let noticeBefore: unknown = null;

beforeAll(async () => {
  seedGov();
  settingsBefore = (await pool.query(`select coalesce(settings,'{}'::jsonb) s from organizations where id=$1`, [GOV_ORG])).rows[0]?.s ?? {};
  noticeBefore = (await pool.query(`select row_to_json(a) r from config_aviso_de_caso a where organization_id=$1`, [GOV_ORG])).rows[0]?.r ?? null;
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values ('${OTHER_ORG}','tri-3784-viz','Viz','Viz') on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name, name) values
      ('${C_EMPTY}','${GOV_ORG}','Apelido WA',null), ('${C_FULL}','${GOV_ORG}','Apelido WA','Ana Humana'),
      ('${C_H}','${GOV_ORG}','H',null), ('${C_H_2}','${GOV_ORG}','H2',null), ('${C_H_3}','${GOV_ORG}','H3',null) on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${V_EMPTY}','${GOV_ORG}','${C_EMPTY}','${GOV_SESSION}','ai_handling'),
      ('${V_FULL}','${GOV_ORG}','${C_FULL}','${GOV_SESSION}','ai_handling'),
      ('${V_H}','${GOV_ORG}','${C_H}','${GOV_SESSION}','ai_handling'),
      ('${V_H_2}','${GOV_ORG}','${C_H_2}','${GOV_SESSION}','ai_handling'),
      ('${V_H_3}','${GOV_ORG}','${C_H_3}','${GOV_SESSION}','ai_handling') on conflict do nothing;
    insert into public.messages (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body, service_revision) values
      ('${M_EMPTY}','${GOV_ORG}','${V_EMPTY}','${GOV_SESSION}','${C_EMPTY}','text','inbound','Meu nome é Maria Silva',1),
      ('${M_FULL}','${GOV_ORG}','${V_FULL}','${GOV_SESSION}','${C_FULL}','text','inbound','Maria Silva',1);
  `);
  const { rows } = await pool.query(`select service_revision from messages where id=$1`, [M_EMPTY]);
  if (rows[0]?.service_revision == null) throw new Error("sonda: messages.service_revision não ficou 1 — instrumento inválido");
});
afterAll(async () => {

  await pool.query(`update organizations set settings=$2::jsonb where id=$1`, [GOV_ORG, JSON.stringify(settingsBefore)]);
  await pool.query(`delete from config_aviso_de_caso where organization_id=$1`, [GOV_ORG]);
  if (noticeBefore) {
    await pool.query(`insert into config_aviso_de_caso select * from json_populate_record(null::config_aviso_de_caso, $1::json)`, [JSON.stringify(noticeBefore)]);
  }
  await pool.end();
});

describe("name reported against Postgres", () => {
  it("option off: nothing records", async () => {
    flag(false);
    const r = await registrarNomeInformado(pool, ids(C_EMPTY, V_EMPTY, M_EMPTY), "Maria Silva", nothing);
    expect(r.aplicado).toBe(false);
    expect(await name(C_EMPTY)).toBeNull();
  });
  it("another organization in the id: does not record in the contact here", async () => {
    flag(true);
    const r = await registrarNomeInformado(pool, ids(C_EMPTY, V_EMPTY, M_EMPTY, OTHER_ORG), "Maria Silva", nothing);
    expect(r.aplicado).toBe(false);
    expect(await name(C_EMPTY)).toBeNull();
    expect(await audits(C_EMPTY)).toBe(0);
  });
  it("name already filled in by human: never overwrite", async () => {
    flag(true);
    const r = await registrarNomeInformado(pool, ids(C_FULL, V_FULL, M_FULL), "Maria Silva", nothing);
    expect(r.aplicado).toBe(false);
    expect(await name(C_FULL)).toBe("Ana Humana");
    expect(await audits(C_FULL)).toBe(0);
  });
  it("empty name: writes once, with 1 audit; replay does not record again", async () => {
    flag(true);
    const r = await registrarNomeInformado(pool, ids(C_EMPTY, V_EMPTY, M_EMPTY), "Maria Silva", nothing);
    expect(r).toEqual({ aplicado: true, nome: "Maria Silva" });
    expect(await name(C_EMPTY)).toBe("Maria Silva");
    expect(await audits(C_EMPTY)).toBe(1);
    const r2 = await registrarNomeInformado(pool, ids(C_EMPTY, V_EMPTY, M_EMPTY), "Maria Silva", nothing);
    expect(r2.aplicado).toBe(false);
    expect(await audits(C_EMPTY)).toBe(1);
  });
});

async function events(conv: string) {
  const { rows } = await pool.query<{ id: string }>(`select id from event_log where event_type='ai.handoff_aviso_solicitado' and entity_id=$1`, [conv]);
  return rows.map((r) => r.id);
}
async function centrais(conv: string) {
  const { rows } = await pool.query<{ n: string }>(`select count(*)::text n from agent_inbox_items where kind='handoff' and ref_id=$1`, [conv]);
  return Number(rows[0]?.n);
}
const passes = (contact: string, conversation: string) => performHumanHandoff(pool,
  { tenantId: GOV_ORG, leadId: contact, conversationId: conversation },
  { reason: "requested_human", conversationSummary: "resumo", log: logMudo });

describe("handoff warning against Postgres", () => {
  it("without warning on: Central is born, no event", async () => {
    sql(`delete from public.config_aviso_de_caso where organization_id='${GOV_ORG}';`);
    await passes(C_H_2, V_H_2);
    expect(await centrais(V_H_2)).toBe(1);
    expect(await events(V_H_2)).toHaveLength(0);
  });
  it("with warning on: 1 event per episode, even with 2 handoffs; new episode after resume", async () => {
    flag(true, "avisar_transferencia_no_whatsapp");
    sql(NOTICE_ENABLED);
    await passes(C_H, V_H);
    await passes(C_H, V_H);
    const ev = await events(V_H);
    expect(ev).toHaveLength(1);
    expect(await centrais(V_H)).toBe(1);
    const { rows } = await pool.query(`select metadata->>'aviso_handoff_episodio' ep, metadata->>'aviso_handoff_solicitado' sol from conversations where id=$1`, [V_H]);
    expect(rows[0]).toEqual({ ep: ev[0], sol: ev[0] });

    await pool.query(`delete from event_log where id=$1`, [ev[0]]);
    await passes(C_H, V_H);
    expect(await events(V_H)).toHaveLength(0);

    await pool.query(`update conversations set bot_silenced_until=null where id=$1`, [V_H]);
    await passes(C_H, V_H);
    expect(await events(V_H)).toHaveLength(1);
    sql(`delete from public.config_aviso_de_caso where organization_id='${GOV_ORG}';`);
  });
  it("warning on but transfers off: Central is born, no event", async () => {
    sql(NOTICE_ENABLED);
    flag(false, "avisar_transferencia_no_whatsapp");
    await passes(C_H_3, V_H_3);
    expect(await centrais(V_H_3)).toBe(1);
    expect(await events(V_H_3)).toHaveLength(0);
    flag(true, "avisar_transferencia_no_whatsapp");
    sql(`delete from public.config_aviso_de_caso where organization_id='${GOV_ORG}';`);
  });
});
