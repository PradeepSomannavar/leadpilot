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
       update public.conversations set assigned_to_user_id = null, assignee_kind = null, status = 'open'
        where id in ('${GOV_CONV_UNASSIGNED}', '${GOV_CONV_CLAIM}');
       delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';`);
}

beforeAll(() => seedGov());

describe("Jev's warning at Central", () => {
  it("the bank accepts both types — and continues to refuse an invented one", () => {
    clear();
    for (const kind of KINDS) open(kind, GOV_CONV_UNASSIGNED);
    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=open"]);
    expect(() => open("jev_pedido_inventado", GOV_CONV_UNASSIGNED)).toThrow(/agent_inbox_items_kind_check/);
  });

  it("one person takes over the conversation: the warning about talking to one of HER person closes; stop receiving, the handoff and the neighbor are", () => {
    clear();
    for (const kind of KINDS) open(kind, GOV_CONV_UNASSIGNED);
    open("handoff", GOV_CONV_UNASSIGNED);
    open("jev_pedido_de_humano", GOV_CONV_CLAIM);

    sql(`update public.conversations
            set assigned_to_user_id = '${GOV_AGENT_A}', assignee_kind = 'user', status = 'claimed'
          where id = '${GOV_CONV_UNASSIGNED}';`);

    expect(noticesOf(GOV_CONV_UNASSIGNED)).toEqual([
      "handoff=open",
      "jev_parar_de_receber=open",
      "jev_pedido_de_humano=resolved+fim",
    ]);
    expect(noticesOf(GOV_CONV_CLAIM)).toEqual(["jev_pedido_de_humano=open"]);
  });

  it("the closed conversation closes the warning; the AI continuing to respond does not close anything", () => {
    clear();
    open("jev_parar_de_receber", GOV_CONV_CLAIM);


    sql(`update public.conversations set status = 'ai_handling' where id = '${GOV_CONV_CLAIM}';`);
    expect(noticesOf(GOV_CONV_CLAIM)).toEqual(["jev_parar_de_receber=open"]);

    sql(`update public.conversations set status = 'closed' where id = '${GOV_CONV_CLAIM}';`);
    expect(noticesOf(GOV_CONV_CLAIM)).toEqual(["jev_parar_de_receber=resolved+fim"]);
  });
});
