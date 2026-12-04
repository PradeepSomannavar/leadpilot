import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { decidirElegibilidadeDaConversa } from "../../lib/ai/elegibilidade/consulta-pg";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Rode via pnpm test:db");
const pool = new pg.Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres` });
const org = randomUUID(), otherOrg = randomUUID(), channel = randomUUID();
const contact = randomUUID(), conversation = randomUUID();
const phone = "+5511987654321";
const configure = async (modo: string | null, numbers: (string | null)[] | null, tenant = org) =>
  pool.query("select fn_configurar_pre_go_live_canal($1,$2,$3,$4) as n", [tenant, channel, modo, numbers]);
const decide = () => decidirElegibilidadeDaConversa(pool, {
  organizationId: org, conversationId: conversation, agora: new Date(), ttlMs: 86400000,
});

beforeAll(async () => {
  for (const id of [org, otherOrg]) await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Teste','Teste')", [id]);
  await pool.query(
    "insert into channel_sessions(id,organization_id,waha_session_name,webhook_secret_encrypted,metadata) values($1::uuid,$2,$1::text,'\\x00','{\"transport\":{\"keep\":true}}')", [channel, org]);

  await configure("pre_go_live", [phone]);
  await pool.query("insert into contacts(id,organization_id,phone_number,ai_authorized_at) values($1,$2,$3,now())", [contact, org, phone]);
  await pool.query("insert into conversations(id,organization_id,contact_id,channel_session_id) values($1,$2,$3,$4)", [conversation,org,contact,channel]);
});
afterAll(async () => { await pool.end(); });

describe("pre-go-live on the bank that the self-host installs", () => {
  it("authorizes the first inbound, removes the number and opens without changing the history", async () => {
    expect((await decide())?.permite).toBe(true);
    await configure("pre_go_live", []);
    expect(await decide()).toMatchObject({ permite: false, motivo: "fora_da_lista_de_teste" });
    await configure("open", [phone]);
    expect((await decide())?.permite).toBe(true);
    const { rows } = await pool.query("select metadata from channel_sessions where id=$1", [channel]);
    expect(rows[0].metadata.ai_gate_mode).toBe("open");
    expect(rows[0].metadata).toMatchObject({ transport: { keep: true }, ai_gate: "open", ai_test_phone_numbers: [phone] });
  });
  it("does not change another organization's channel", async () => {
    expect((await configure("pre_go_live", [], otherOrg)).rows[0].n).toBe(0);
    expect(await decidirElegibilidadeDaConversa(pool, { organizationId: otherOrg, conversationId: conversation, agora: new Date(), ttlMs: 1 })).toBeNull();
  });
  it("does not expose the PRC to anon or members; service_role only", async () => {
    const { rows } = await pool.query(`select
      has_function_privilege('anon','fn_configurar_pre_go_live_canal(uuid,uuid,text,text[])','execute') as anon,
      has_function_privilege('authenticated','fn_configurar_pre_go_live_canal(uuid,uuid,text,text[])','execute') as membro,
      has_function_privilege('service_role','fn_configurar_pre_go_live_canal(uuid,uuid,text,text[])','execute') as servidor`);
    expect(rows[0]).toEqual({ anon: false, membro: false, servidor: true });
  });
  it("refuses null or invalid entries without opening the channel", async () => {
    await configure("pre_go_live", []);
    for (const [modo, numbers] of [[null, []], ["invalido", []], ["open", null], ["open", [null]], ["open", ["telefone"]]] as const) {
      await expect(configure(modo, numbers === null ? null : [...numbers])).rejects.toMatchObject({ code: "22023" });
    }
    expect((await decide())?.permite).toBe(false);
  });
  it("preserves restriction on reconnection and ignores archived channels", async () => {
    await pool.query("update channel_sessions set status='STOPPED' where id=$1", [channel]);
    expect((await decide())?.permite).toBe(false);
    await pool.query("update channel_sessions set archived_at=now() where id=$1", [channel]);
    expect((await configure("open", [])).rows[0].n).toBe(0);
  });
});
