import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_AGENT_B, GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";


const CONV_NEW = "cccccccc-4040-4000-8000-000000000001";

const CONV_ASSIGNED = "cccccccc-4040-4000-8000-000000000002";

const CONV_AI = "cccccccc-4040-4000-8000-000000000003";

const CONV_SAME = "cccccccc-4040-4000-8000-000000000004";

const CONTACT = (n: number) => `cccccccc-3040-4000-8000-00000000000${n}`;

function routingEventCount(conversationId: string): number {
  return Number(
    sql(
      `select count(*) from public.event_log
        where event_type = 'conversation.routing_requested'
          and (payload->>'conversation_id') = '${conversationId}';`,
    ),
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT(1)}', '${GOV_ORG}', 'Routing Contact 1'),
      ('${CONTACT(2)}', '${GOV_ORG}', 'Routing Contact 2'),
      ('${CONTACT(3)}', '${GOV_ORG}', 'Routing Contact 3'),
      ('${CONTACT(4)}', '${GOV_ORG}', 'Routing Contact 4')
      on conflict do nothing;

    -- Nova, sem dono, fila aberta ⇒ trigger emite.
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_NEW}', '${GOV_ORG}', '${CONTACT(1)}', '${GOV_SESSION}', 'open')
      on conflict do nothing;

    -- Criada JÁ com dono ⇒ WHEN do trigger falso ⇒ não emite.
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assignee_kind, assigned_at)
      values ('${CONV_ASSIGNED}', '${GOV_ORG}', '${CONTACT(2)}', '${GOV_SESSION}', 'claimed', '${GOV_AGENT_B}', 'user', now())
      on conflict do nothing;

    -- Nova sob a IA (ai_handling) ⇒ não é fila humana ⇒ não emite.
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_AI}', '${GOV_ORG}', '${CONTACT(3)}', '${GOV_SESSION}', 'ai_handling')
      on conflict do nothing;

    -- Conversa do fluxo idempotência/anti-eco: nasce na fila (emite 1x).
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_SAME}', '${GOV_ORG}', '${CONTACT(4)}', '${GOV_SESSION}', 'open')
      on conflict do nothing;

    -- Assign do worker: 2x o MESMO evento (replay). expected=null + enforce ⇒ só
    -- atribui enquanto sem dono; a 2ª chamada (já com dono) retorna 0 rows.
    select 1 from public.fn_conversation_assign('${GOV_ORG}', '${CONV_SAME}', '${GOV_AGENT_A}', 'routing', null, true);
    select 1 from public.fn_conversation_assign('${GOV_ORG}', '${CONV_SAME}', '${GOV_AGENT_A}', 'routing', null, true);
  `);
});

describe("G5-02 — emission (AFTER INSERT trigger, without HTTP)", () => {
  it("new unowned conversation in open queue ⇒ emits conversation.routing_requested (1)", () => {
    expect(routingEventCount(CONV_NEW)).toBe(1);
  });

  it("payload carries conversation_id + organization_id (trusted source for the worker)", () => {
    const out = sql(
      `select count(*) from public.event_log
        where event_type = 'conversation.routing_requested'
          and (payload->>'conversation_id') = '${CONV_NEW}'
          and (payload->>'organization_id') = '${GOV_ORG}';`,
    );
    expect(Number(out)).toBe(1);
  });

  it("conversation ALREADY created with owner ⇒ DOES NOT issue (0) — does not enter the queue", () => {
    expect(routingEventCount(CONV_ASSIGNED)).toBe(0);
  });

  it("new conversation under AI (ai_handling) ⇒ DOES NOT emit (0) — not human queue", () => {
    expect(routingEventCount(CONV_AI)).toBe(0);
  });
});

describe("G5-02 — assign do worker (fn_conversation_assign reason='routing')", () => {
  it("assigns the conversation to the agent (assigned_to_user_id = eligible agent)", () => {
    const out = sql(
      `select (assigned_to_user_id = '${GOV_AGENT_A}')::int
         from public.conversations where id = '${CONV_SAME}';`,
    );
    expect(out).toBe("1");
  });

  it("writes conversation_assignment_events reason=routing in the SAME transaction — exactly 1 (idempotence: replay does not duplicate)", () => {
    const out = sql(
      `select count(*) from public.conversation_assignment_events
        where conversation_id = '${CONV_SAME}' and reason = 'routing' and to_user_id = '${GOV_AGENT_A}';`,
    );
    expect(Number(out)).toBe(1);
  });

  it("ANTI-ECHO: assignment UPDATE did NOT re-issue routing_requested (follows 1, not 2/3)", () => {
    expect(routingEventCount(CONV_SAME)).toBe(1);
  });
});
