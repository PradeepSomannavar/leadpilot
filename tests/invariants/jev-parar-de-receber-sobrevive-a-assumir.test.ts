import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_CONV_CLAIM, GOV_CONV_UNASSIGNED, GOV_ORG, seedGov, sql } from "./gov-helpers";

const KINDS = ["jev_pedido_de_humano", "jev_parar_de_receber"] as const;

function abrir(kind: string, conversa: string): void {
  sql(`insert into public.agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       values ('${GOV_ORG}', '${kind}', 'warn', 'Um cliente parece pedir', 'corpo', 'conversation', '${conversa}');`);
}

/** `kind=status` (e `+fim` quando `resolved_at` foi preenchido), em ordem de kind. */
function avisosDa(conversa: string): string[] {
  const saida = sql(`select kind || '=' || status || case when resolved_at is not null then '+fim' else '' end
                       from public.agent_inbox_items
                      where organization_id = '${GOV_ORG}' and ref_id = '${conversa}'
                      order by kind;`);
  return saida === "" ? [] : saida.split("\n");
}

function limpar(): void {
  sql(`delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';
       update public.conversations
          set assigned_to_user_id = null, assigned_at = null, assignee_kind = null, status = 'open',
              bot_silenced_until = null, last_handoff_at = null
        where id in ('${GOV_CONV_UNASSIGNED}', '${GOV_CONV_CLAIM}');
       update public.contacts set is_blocked = false
        where id in (select contact_id from public.conversations where id = '${GOV_CONV_UNASSIGNED}');
       delete from public.agent_inbox_items where organization_id = '${GOV_ORG}';`);
}

/** O que o "Assumir" da tela faz (`app/api/v1/conversations/[id]/claim/route.ts`). */
function assumir(conversa: string): void {
  sql(`select count(*) from public.fn_conversation_assign('${GOV_ORG}', '${conversa}', '${GOV_AGENT_A}', 'claim', null, true);`);
  // Controle: assumiu de verdade (a função devolve vazio, sem erro, quando não assume).
  expect(sql(`select assigned_to_user_id || '/' || status from public.conversations where id = '${conversa}';`)).toBe(
    `${GOV_AGENT_A}/claimed`,
  );
}

beforeAll(() => seedGov());

describe("o aviso de parar de receber segue aberto até o PARAR, o encerramento ou 'Marcar resolvido'", () => {
  it("assumir pela tela: fecha o de falar com uma pessoa, e o de parar de receber fica — só o da conversa certa", () => {
    limpar();
    for (const kind of KINDS) abrir(kind, GOV_CONV_UNASSIGNED);
    abrir("jev_pedido_de_humano", GOV_CONV_CLAIM);

    assumir(GOV_CONV_UNASSIGNED);

    expect(avisosDa(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);
    expect(avisosDa(GOV_CONV_CLAIM), "a vizinha fica").toEqual(["jev_pedido_de_humano=open"]);
  });

  it("a passagem do turno e, depois, alguém assume: o de parar de receber segue aberto nos dois passos", () => {
    limpar();
    for (const kind of KINDS) abrir(kind, GOV_CONV_UNASSIGNED);
    // A escrita de `performHumanHandoff` (lib/agent-engine/agent/human-handoff.ts).
    sql(`update public.conversations
            set status = case when status = 'ai_handling' then 'pending' else status end,
                bot_silenced_until = 'infinity', last_handoff_at = now(), last_handoff_reason = 'pedido explícito',
                active_ai_agent_id = null, active_intent = null, active_agent_set_at = null
          where organization_id = '${GOV_ORG}' and id = '${GOV_CONV_UNASSIGNED}';`);
    expect(avisosDa(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);

    assumir(GOV_CONV_UNASSIGNED);
    expect(avisosDa(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open", "jev_pedido_de_humano=resolved+fim"]);
  });

  it("a conversa encerrada fecha os dois — também depois de assumida", () => {
    limpar();
    for (const kind of KINDS) abrir(kind, GOV_CONV_UNASSIGNED);
    assumir(GOV_CONV_UNASSIGNED);
    expect(avisosDa(GOV_CONV_UNASSIGNED), "assumida, o de parar de receber segue (controle)").toContain(
      "jev_parar_de_receber=open",
    );

    sql(`update public.conversations set status = 'closed' where id = '${GOV_CONV_UNASSIGNED}';`);
    expect(avisosDa(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=resolved+fim", "jev_pedido_de_humano=resolved+fim"]);
  });

  it("o contato bloqueado (o PARAR que a equipe pediu) fecha o de parar de receber da conversa assumida", () => {
    limpar();
    abrir("jev_parar_de_receber", GOV_CONV_UNASSIGNED);
    assumir(GOV_CONV_UNASSIGNED);
    expect(avisosDa(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=open"]);

    sql(`update public.contacts set is_blocked = true
          where organization_id = '${GOV_ORG}'
            and id = (select contact_id from public.conversations where id = '${GOV_CONV_UNASSIGNED}');`);
    expect(avisosDa(GOV_CONV_UNASSIGNED)).toEqual(["jev_parar_de_receber=resolved+fim"]);
  });
});
