import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_CONV_CLAIM, GOV_CONV_UNASSIGNED, GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

const KINDS = ["jev_pedido_de_humano", "jev_parar_de_receber"] as const;

const CONTACTQUEPARA = "cccccccc-0426-4000-8000-000000000001";
const OTHERNUMERO = "cccccccc-0426-4000-8000-000000000021";
const CONVERSATION_1 = "cccccccc-0426-4000-8000-000000000011";
const CONVERSATION_2 = "cccccccc-0426-4000-8000-000000000012";

function open(kind: string, conversation: string, status = "open"): void {
  sql(`insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id, status)
       values ('${GOV_ORG}', '${kind}', 'warn', 'Um cliente parece pedir', 'corpo', 'conversation', '${conversation}', '${status}');`);
}


function noticesOf(conversation: string): string[] {
  const output = sql(`select kind || '=' || status || case when resolved_at is not null then '+fim' else '' end
                       from public.agent_inbox_items
                      where organization_id = '${GOV_ORG}' and ref_id = '${conversation}'
                      order by kind, created_at;`);
  return output === "" ? [] : output.split("\n");
}

function clear(): void {
  sql(`delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';
       update public.conversations
          set assigned_to_user_id = null, assignee_kind = null, status = 'open',
              bot_silenced_until = null, last_handoff_at = null
        where id in ('${GOV_CONV_UNASSIGNED}', '${GOV_CONV_CLAIM}', '${CONVERSATION_1}', '${CONVERSATION_2}');
       update public.contacts set is_blocked = false where id = '${CONTACTQUEPARA}';
       delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';`);
}

beforeAll(() => {
  seedGov();
  sql(`insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
         values ('${OTHERNUMERO}', '${GOV_ORG}', 'gov-inv-0426', '\\x00'::bytea);
       insert into public.contacts (id, organization_id, display_name)
         values ('${CONTACTQUEPARA}', '${GOV_ORG}', 'Contato que pede para parar');
       insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
         values ('${CONVERSATION_1}', '${GOV_ORG}', '${CONTACTQUEPARA}', '${GOV_SESSION}', 'open'),
                ('${CONVERSATION_2}', '${GOV_ORG}', '${CONTACTQUEPARA}', '${OTHERNUMERO}', 'open');`);

  expect(sql(`select count(*) from public.conversations where contact_id = '${CONTACTQUEPARA}';`)).toBe("2");
});

describe("the person notice closes when the conversation is passed to a person, by any path", () => {
  it("the change of turn (performHumanHandoff): closes the person's turn, and the one to stop receiving remains", () => {
    clear();
    for (const kind of KINDS) open(kind, GOV_CONV_UNASSIGNED);
    open("jev_pedido_de_humano", GOV_CONV_CLAIM);
    sql(`update public.conversations
            set status = case when status = 'ai_handling' then 'pending' else status end,
                bot_silenced_until = 'infinity', last_handoff_at = now(), last_handoff_reason = 'pedido explícito',
                active_ai_agent_id = null, active_intent = null, active_agent_set_at = null
          where organization_id = '${GOV_ORG}' and id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);
    expect(noticesOf(GOV_CONV_CLAIM), "a vizinha fica").toEqual(["jev_pedido_de_humano=open"]);
  });

  it("manual pause (only silence and last_handoff_at, no status): closes the person", () => {
    clear();
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED);
    sql(`update public.conversations
            set bot_silenced_until = now() + interval '2 hours', last_handoff_at = now(), last_handoff_reason = 'manual'
          where id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_pedido_de_humano=resolved+fim"]);
  });

  it("the weather orchestrator (pending status + silence): closes the person", () => {
    clear();
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED);
    sql(`update public.conversations
            set status = 'pending', bot_silenced_until = 'infinity', last_handoff_at = now(), status_changed_at = now()
          where id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_pedido_de_humano=resolved+fim"]);
  });

  it("the reactivated robot (clean silence) and a silence that does not change do not close anything", () => {
    clear();
    sql(`update public.conversations set bot_silenced_until = 'infinity' where id = '${GOV_CONV_UNASSIGNED}';`);
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED);

    sql(`update public.conversations set bot_silenced_until = 'infinity' where id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_pedido_de_humano=open"]);
    sql(`update public.conversations set bot_silenced_until = null, last_handoff_at = null where id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_pedido_de_humano=open"]);
  });
});

describe("the stop receiving warning closes when the contact is blocked", () => {
  it("blocked (according to the rule, when the customer responds STOP): closes both of his conversations; that of the person and that of another contact are", () => {
    clear();
    open("jev_parar_de_receber", CONVERSATION_1);
    open("jev_parar_de_receber", CONVERSATION_2);
    open("jev_pedido_de_humano", CONVERSATION_1);
    open("jev_parar_de_receber", GOV_CONV_UNASSIGNED);

    sql(`update public.contacts set is_blocked = true where organization_id = '${GOV_ORG}' and id = '${CONTACTQUEPARA}';`);

    expect(noticesOf(CONVERSATION_1)).toEqual(["jev_parar_de_receber=resolved+fim", "jev_pedido_de_humano=open"]);
    expect(noticesOf(CONVERSATION_2)).toEqual(["jev_parar_de_receber=resolved+fim"]);
    expect(noticesOf(GOV_CONV_UNASSIGNED), "outro contato").toEqual(["jev_parar_de_receber=open"]);
  });

  it("the contact already blocked, updated again: does not close the notice reopened by someone", () => {
    clear();
    sql(`update public.contacts set is_blocked = true where id = '${CONTACTQUEPARA}';`);
    open("jev_parar_de_receber", CONVERSATION_1);
    sql(`update public.contacts set is_blocked = true where id = '${CONTACTQUEPARA}';`);
    expect(noticesOf(CONVERSATION_1)).toEqual(["jev_parar_de_receber=open"]);
  });
});

describe("a warning from Jev by conversation and request, at the bank", () => {
  it("the second of the same kind and conversation is refused any status; another kind, another conversation and the handoff come in", () => {
    clear();
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED, "resolved");
    expect(() => open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED)).toThrow(/agent_inbox_jev_pedido_unico/);
    open("jev_parar_de_receber", GOV_CONV_UNASSIGNED);
    open("jev_pedido_de_humano", GOV_CONV_CLAIM);
    open("handoff", GOV_CONV_UNASSIGNED);
    open("handoff", GOV_CONV_UNASSIGNED);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual([
      "handoff=open",
      "handoff=open",
      "jev_parar_de_receber=open",
      "jev_pedido_de_humano=resolved",
    ]);
  });


  it("reopening the resolved is a single line update", () => {
    clear();
    sql(`insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id, status, resolved_at)
         values ('${GOV_ORG}', 'jev_pedido_de_humano', 'warn', 't', 'c', 'conversation', '${GOV_CONV_UNASSIGNED}', 'resolved', now());`);
    sql(`update public.agent_inbox_items set status = 'open', resolved_at = null
          where organization_id = '${GOV_ORG}' and kind = 'jev_pedido_de_humano' and ref_kind = 'conversation'
            and ref_id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_pedido_de_humano=open"]);
  });

  it("with duplicates in the database, the migration deduplicates (it remains open) and creates the index", () => {
    clear();
    const migration = readFileSync("supabase/migrations/20260930170000_0500_avisos_do_jev_na_central.sql", "utf8");
    const start = migration.indexOf("delete from public.agent_inbox_items a");
    const end = migration.indexOf("-- 3. O AVISO FECHA");
    expect(start, "o trecho da deduplicação mudou de forma — atualize o caso").toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const segment = migration.slice(start, end);
    expect(segment).toContain("create unique index if not exists agent_inbox_jev_pedido_unico");

    sql(`drop index public.agent_inbox_jev_pedido_unico;`);
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED, "resolved");
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED, "open");
    open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED, "resolved");
    open("jev_parar_de_receber", GOV_CONV_UNASSIGNED);
    sql(segment);

    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=open"]);
    expect(() => open("jev_pedido_de_humano", GOV_CONV_UNASSIGNED)).toThrow(/agent_inbox_jev_pedido_unico/);
  });
});
