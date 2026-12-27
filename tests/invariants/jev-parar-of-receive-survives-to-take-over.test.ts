import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_CONV_CLAIM, GOV_CONV_UNASSIGNED, GOV_ORG, seedGov, sql } from "./gov-helpers";

const KINDS = ["jev_pedido_de_humano", "jev_parar_de_receber"] as const;

function open(kind: string, conversation: string): void {
  sql(`insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       values ('${GOV_ORG}', '${kind}', 'warn', 'Um cliente parece pedir', 'corpo', 'conversation', '${conversation}');`);
}


function noticesOf(conversation: string): string[] {
  const output = sql(`select kind || '=' || status || case when resolved_at is not null then '+fim' else '' end
                       from public.agent_inbox_items
                      where organization_id = '${GOV_ORG}' and ref_id = '${conversation}'
                      order by kind;`);
  return output === "" ? [] : output.split("\n");
}

function clear(): void {
  sql(`delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';
       update public.conversations
          set assigned_to_user_id = null, assigned_at = null, assignee_kind = null, status = 'open',
              bot_silenced_until = null, last_handoff_at = null
        where id in ('${GOV_CONV_UNASSIGNED}', '${GOV_CONV_CLAIM}');
       update public.contacts set is_blocked = false
        where id in (select contact_id from public.conversations where id = '${GOV_CONV_UNASSIGNED}');
       delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';`);
}


function assume(conversation: string): void {
  sql(`select count(*) from public.fn_conversation_assign('${GOV_ORG}', '${conversation}', '${GOV_AGENT_A}', 'claim', null, true);`);

  expect(sql(`select assigned_to_user_id || '/' || status from public.conversations where id = '${conversation}';`)).toBe(
    `${GOV_AGENT_A}/claimed`,
  );
}

beforeAll(() => seedGov());

describe("the stop receiving notice remains open until STOP, closure or 'Mark resolved'", () => {
  it("take over through the screen: the point of talking to a person closes, and the point of stopping receiving remains — just the right conversation", () => {
    clear();
    for (const kind of KINDS) open(kind, GOV_CONV_UNASSIGNED);
    open("jev_pedido_de_humano", GOV_CONV_CLAIM);

    assume(GOV_CONV_UNASSIGNED);

    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);
    expect(noticesOf(GOV_CONV_CLAIM), "a vizinha fica").toEqual(["jev_pedido_de_humano=open"]);
  });

  it("the shift passes and then someone takes over: stopping receiving remains open in both steps", () => {
    clear();
    for (const kind of KINDS) open(kind, GOV_CONV_UNASSIGNED);

    sql(`update public.conversations
            set status = case when status = 'ai_handling' then 'pending' else status end,
                bot_silenced_until = 'infinity', last_handoff_at = now(), last_handoff_reason = 'pedido explícito',
                active_ai_agent_id = null, active_intent = null, active_agent_set_at = null
          where organization_id = '${GOV_ORG}' and id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);

    assume(GOV_CONV_UNASSIGNED);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);
  });

  it("the closed conversation closes the two — also after it has been assumed", () => {
    clear();
    for (const kind of KINDS) open(kind, GOV_CONV_UNASSIGNED);
    assume(GOV_CONV_UNASSIGNED);
    expect(noticesOf(GOV_CONV_UNASSIGNED), "assumida, o de parar de receber segue (controle)").toContain(
      "jev_parar_de_receber=open",
    );

    sql(`update public.conversations set status = 'closed' where id = '${GOV_CONV_UNASSIGNED}';`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=resolved+fim", "jev_pedido_de_humano=resolved+fim"]);
  });

  it("the blocked contact (the STOP that the team requested) stops receiving the assumed conversation", () => {
    clear();
    open("jev_parar_de_receber", GOV_CONV_UNASSIGNED);
    assume(GOV_CONV_UNASSIGNED);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open"]);

    sql(`update public.contacts set is_blocked = true
          where organization_id = '${GOV_ORG}'
            and id = (select contact_id from public.conversations where id = '${GOV_CONV_UNASSIGNED}');`);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=resolved+fim"]);
  });
});
