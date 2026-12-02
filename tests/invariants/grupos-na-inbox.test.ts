import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  seedGov,
  GOV_ORG as org,
  GOV_MANAGER as manager,
  GOV_AGENT_A as agente,
  GOV_SESSION as sessao,
} from "./gov-helpers";

const pool = new Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`, max: 4 });
const q = (t: string, a: unknown[] = []) => pool.query(t, a);
async function userLocal(user: string, text: string, args: unknown[] = []) {
  const c = await pool.connect();
  try {
    await c.query("begin"); await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, aal: "aal1" })]);
    const r = await c.query(text, args); await c.query("commit"); return r;
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
const OTHER_ORG = "dddddddd-0000-4000-8000-000000000001";
const OTHERSESSION = "dddddddd-0000-4000-8000-000000000002";
const GROUP = "120363000000000001@g.us";
const GROUPDAOTHER = "120363000000000099@g.us";

let idsPreExisting: string[] = [];

beforeAll(async () => {
  await seedGov();
  idsPreExisting = (await q("select id from contacts")).rows.map((r) => r.id as string);
  await q(
    "insert into organizations(id,legal_name,display_name,slug) values($1,'Outra','Outra','outra-grupos') on conflict do nothing",
    [OTHER_ORG],
  );
  await q(
    "insert into channel_sessions(id,organization_id,waha_session_name,status,webhook_secret_encrypted) values($1,$2,'outra-grupos-session','WORKING',decode('00','hex')) on conflict do nothing",
    [OTHERSESSION, OTHER_ORG],
  );
  await q(
    "insert into channel_session_groups(organization_id,channel_session_id,group_chat_id,subject) values($1,$2,$3,'Grupo da Outra Org')",
    [OTHER_ORG, OTHERSESSION, GROUPDAOTHER],
  );
});
afterAll(() => pool.end());

describe("contacts.kind", () => {
  it("pre-existing contacts (seed) are born 'person'; value outside the vocabulary is refused", async () => {
    const r = await q("select count(*)::int n from contacts where id = any($1) and kind <> 'person'", [idsPreExisting]);
    expect(r.rows[0].n).toBe(0);
    await expect(q("update contacts set kind='outro' where organization_id=$1", [org])).rejects.toThrow(/check/i);
  });
});

describe("channel_session_groups", () => {
  async function serviceRole(text: string, args: unknown[] = []) {
    const c = await pool.connect();
    try {
      await c.query("begin"); await c.query("set local role service_role");
      const r = await c.query(text, args); await c.query("commit"); return r;
    } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  async function anon(text: string, args: unknown[] = []) {
    const c = await pool.connect();
    try {
      await c.query("begin"); await c.query("set local role anon");
      const r = await c.query(text, args); await c.query("commit"); return r;
    } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  }
  const REFUSAL = /permission denied|row-level security/i;

  it("isolates by organization (RLS), member only READS and only the service role writes", async () => {
    await q("delete from channel_session_groups where organization_id=$1", [org]);


    const recorded = await serviceRole(
      "insert into channel_session_groups(organization_id,channel_session_id,group_chat_id,subject) values($1,$2,$3,'Teste') returning id",
      [org, sessao, GROUP],
    );
    expect(recorded.rowCount).toBe(1);
    const amended = await serviceRole("update channel_session_groups set enabled=true where organization_id=$1 and group_chat_id=$2 returning id", [org, GROUP]);
    expect(amended.rowCount).toBe(1);



    await expect(
      userLocal(manager, "insert into channel_session_groups(organization_id,channel_session_id,group_chat_id) values($1,$2,'y@g.us')", [org, sessao]),
    ).rejects.toThrow(REFUSAL);
    await expect(
      userLocal(manager, "update channel_session_groups set enabled=false, conversation_id=null where organization_id=$1", [org]),
    ).rejects.toThrow(REFUSAL);
    await expect(
      userLocal(manager, "delete from channel_session_groups where organization_id=$1", [org]),
    ).rejects.toThrow(REFUSAL);
    await expect(
      userLocal(agente, "insert into channel_session_groups(organization_id,channel_session_id,group_chat_id) values($1,$2,'x@g.us')", [org, sessao]),
    ).rejects.toThrow(REFUSAL);
    await expect(
      anon("insert into channel_session_groups(organization_id,channel_session_id,group_chat_id) values($1,$2,'z@g.us')", [org, sessao]),
    ).rejects.toThrow(REFUSAL);


    const state = await q("select count(*)::int n, bool_and(enabled) ligada from channel_session_groups where organization_id=$1", [org]);
    expect(state.rows[0]).toEqual({ n: 1, ligada: true });

    const thereSame = await q("select count(*)::int n from channel_session_groups where organization_id=$1", [OTHER_ORG]);
    expect(thereSame.rows[0].n).toBe(1);



    const ofOther = await userLocal(manager, "select count(*)::int n from channel_session_groups where organization_id=$1", [OTHER_ORG]);
    expect(ofOther.rows[0].n).toBe(0);
    const ofAgent = await userLocal(agente, "select count(*)::int n from channel_session_groups where organization_id=$1", [org]);
    expect(ofAgent.rows[0].n).toBe(1);
  });

  it("no write granted to anon/authenticated (grant, not just policy)", async () => {
    const r = await q(
      `select grantee, privilege_type from information_schema.role_table_grants
        where table_schema='public' and table_name='channel_session_groups'
          and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')
          and grantee in ('anon','authenticated','PUBLIC')`,
    );
    expect(r.rows).toEqual([]);
  });
});

describe("group chat on the bench", () => {
  async function conversationOfGroup() {
    const c = await q(
      "insert into contacts(organization_id,name,display_name,kind,source) values($1,'Grupo Teste','Grupo Teste','whatsapp_group','whatsapp_group') returning id",
      [org],
    );
    const conv = await q(
      "insert into conversations(organization_id,contact_id,channel_session_id,channel,status,is_group,group_chat_id) values($1,$2,$3,'whatsapp','open',true,$4) returning id",
      [org, c.rows[0].id, sessao, GROUP],
    );
    return { contato: c.rows[0].id as string, conversa: conv.rows[0].id as string };
  }

  it("new group conversation DOES NOT ask for routing", async () => {
    const { conversa: conversation } = await conversationOfGroup();
    const r = await q("select count(*)::int n from event_log where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'", [org, conversation]);
    expect(r.rows[0].n).toBe(0);
  });

  it("message received in group emits message.group_received and never message.received", async () => {
    const { contato: contact, conversa: conversation } = await conversationOfGroup();
    const m = await q(
      "insert into messages(organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,body) values($1,$2,$3,$4,$5,'text','inbound','delivered','oi') returning id",
      [org, conversation, sessao, contact, `grp-${Date.now()}`],
    );
    const types = await q("select event_type from event_log where organization_id=$1 and payload->>'message_id'=$2", [org, m.rows[0].id]);
    const names = types.rows.map((r) => r.event_type);
    expect(names).toContain("message.group_received");
    expect(names).not.toContain("message.received");
  });

  it("I3: group without owner is 'waiting' in the calculated field (human queue), never 'automatic'", async () => {
    const { conversa: conversation } = await conversationOfGroup();
    const withoutOwner = await q("select public.comando_da_conversa(c) v from conversations c where c.id=$1", [conversation]);
    expect(withoutOwner.rows[0].v).toBe("aguardando");
    await q("update conversations set assigned_to_user_id=$2 where id=$1", [conversation, manager]);
    const withOwner = await q("select public.comando_da_conversa(c) v from conversations c where c.id=$1", [conversation]);
    expect(withOwner.rows[0].v).toBe("humano");

    const oneToOne = await q(
      "select public.fn_comando_da_conversa('open', null, null, false, false, now(), false) v",
    );
    expect(oneToOne.rows[0].v).toBe("automatico");
  });

  it("I2: reopening the group entry (even UPDATE) takes the conversation out of closed, without asking for routing", async () => {
    const { conversa: conversation } = await conversationOfGroup();
    await q("update conversations set status='closed' where id=$1", [conversation]);
    const c = await pool.connect();
    try {
      await c.query("begin"); await c.query("set local role service_role");
      const r = await c.query(
        "update conversations set status='open', status_changed_at=now() where organization_id=$1 and id=$2 and is_group=true and status = any($3) returning status",
        [org, conversation, ["closed", "resolved", "archived"]],
      );
      await c.query("commit");
      expect(r.rows).toEqual([{ status: "open" }]);
    } finally { c.release(); }
    const route = await q("select count(*)::int n from event_log where organization_id=$1 and entity_id=$2 and event_type='conversation.routing_requested'", [org, conversation]);
    expect(route.rows[0].n).toBe(0);
  });

  it("individual conversation keeps issuing message.received (control)", async () => {
    const conv = await q("select id, contact_id from conversations where organization_id=$1 and is_group=false limit 1", [org]);
    const m = await q(
      "insert into messages(organization_id,conversation_id,channel_session_id,contact_id,external_id,type,direction,status,body) values($1,$2,$3,$4,$5,'text','inbound','delivered','oi') returning id",
      [org, conv.rows[0].id, sessao, conv.rows[0].contact_id, `ind-${Date.now()}`],
    );
    const types = await q("select event_type from event_log where organization_id=$1 and payload->>'message_id'=$2", [org, m.rows[0].id]);
    expect(types.rows.map((r) => r.event_type)).toContain("message.received");
  });
});

describe("uq_contacts_group", () => {
  it("a second group contact with the same group_chat_id in the same organization is declined", async () => {
    await q(
      "insert into contacts(organization_id,name,display_name,kind,source,source_metadata) values($1,'Grupo Dup','Grupo Dup','whatsapp_group','whatsapp_group',jsonb_build_object('group_chat_id',$2::text))",
      [org, GROUP],
    );
    await expect(
      q(
        "insert into contacts(organization_id,name,display_name,kind,source,source_metadata) values($1,'Grupo Dup 2','Grupo Dup 2','whatsapp_group','whatsapp_group',jsonb_build_object('group_chat_id',$2::text))",
        [org, GROUP],
      ),
    ).rejects.toThrow(/duplicate key|unique/i);
  });

  it("MERGED group card does not hold the group_chat_id — a new placeholder can occupy it", async () => {
    const GROUPMESCLADO = "120363000000000077@g.us";
    const perdedor = await q(
      "insert into contacts(organization_id,name,display_name,kind,source,source_metadata) values($1,'Grupo Perdedor','Grupo Perdedor','whatsapp_group','whatsapp_group',jsonb_build_object('group_chat_id',$2::text)) returning id",
      [org, GROUPMESCLADO],
    );


    await q("update contacts set is_merged_into=$1 where id=$2", [idsPreExisting[0], perdedor.rows[0].id]);
    const vencedor = await q(
      "insert into contacts(organization_id,name,display_name,kind,source,source_metadata) values($1,'Grupo Vencedor','Grupo Vencedor','whatsapp_group','whatsapp_group',jsonb_build_object('group_chat_id',$2::text)) returning id",
      [org, GROUPMESCLADO],
    );
    expect(vencedor.rows[0].id).not.toEqual(perdedor.rows[0].id);
  });
});
