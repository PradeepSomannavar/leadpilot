import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";


const CONV_STALE = "cccccccc-4050-4000-8000-000000000001";
const CONTACT = "cccccccc-3050-4000-8000-000000000001";


const CONV_OLD = "cccccccc-4050-4000-8000-000000000002";
const CONV_MID = "cccccccc-4050-4000-8000-000000000003";
const CONV_NEW = "cccccccc-4050-4000-8000-000000000004";
const CONTACT_N = (n: number) => `cccccccc-3050-4000-8000-00000000000${n}`;


const QUEUE_PREDICATE = `assigned_to_user_id is null and status = 'open'`;

function unreadOf(id: string): number {
  return Number(
    sql(`select unread_count_for_assignee from public.conversations where id = '${id}';`),
  );
}
function inQueue(id: string): boolean {
  return (
    sql(
      `select count(*) from public.conversations where id = '${id}' and ${QUEUE_PREDICATE};`,
    ) === "1"
  );
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${GOV_ORG}', 'Queue Stale Contact')
      on conflict do nothing;

    -- Entra na fila (sem dono, open) MAS carregando unread=7 de um dono anterior.
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status,
       unread_count_for_assignee, last_inbound_at)
      values ('${CONV_STALE}', '${GOV_ORG}', '${CONTACT}', '${GOV_SESSION}', 'open', 7, now())
      on conflict do nothing;

    insert into public.contacts (id, organization_id, display_name)
      values
        ('${CONTACT_N(2)}', '${GOV_ORG}', 'Queue Order Contact Old'),
        ('${CONTACT_N(3)}', '${GOV_ORG}', 'Queue Order Contact Mid'),
        ('${CONTACT_N(4)}', '${GOV_ORG}', 'Queue Order Contact New')
      on conflict do nothing;

    -- Tempos de espera conhecidos — e a coluna da espera é o awaiting_since,
    -- a régua da Fila desde o #1036: quanto MAIS antigo, mais cedo na fila.
    --
    -- O CONV_OLD é o caso que SEPARA as duas réguas: esperando há 30 min e, ao
    -- mesmo tempo, com o last_inbound_at mais NOVO dos três (ele é quem
    -- insistiu). Pela régua antiga (last_inbound_at, que reiniciava a espera a
    -- cada mensagem do cliente) ele seria o ÚLTIMO da fila; pela viva, é o
    -- primeiro. Fixture em que as duas colunas contam a MESMA história fica
    -- verde nos dois mundos — e o caso abaixo passaria sem medir a régua que o
    -- produto usa.
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, awaiting_since, last_inbound_at)
      values
        ('${CONV_OLD}', '${GOV_ORG}', '${CONTACT_N(2)}', '${GOV_SESSION}', 'open', now() - interval '30 minutes', now()),
        ('${CONV_MID}', '${GOV_ORG}', '${CONTACT_N(3)}', '${GOV_SESSION}', 'open', now() - interval '10 minutes', now() - interval '10 minutes'),
        ('${CONV_NEW}', '${GOV_ORG}', '${CONTACT_N(4)}', '${GOV_SESSION}', 'open', now() - interval '2 minutes', now() - interval '2 minutes')
      on conflict do nothing;
  `);
});

describe("G5-03 — order↔position coherence (acceptance 1)", () => {
  it("queue ordered by awaiting_since ASC, ASC id (the SAME order that generates the position) ⇒ oldest in waiting = position 1", () => {
    const ordered = sql(
      `select string_agg(id::text, ',' order by awaiting_since asc nulls last, id asc)
         from public.conversations
        where organization_id = '${GOV_ORG}'
          and id in ('${CONV_OLD}', '${CONV_MID}', '${CONV_NEW}');`,
    );
    expect(ordered).toBe(`${CONV_OLD},${CONV_MID},${CONV_NEW}`);
  });

  it("the fixture separates the two rulers (in CONV_OLD, awaiting_since is older than last_inbound_at)", () => {
    const disagree = sql(
      `select (awaiting_since < last_inbound_at)::int
         from public.conversations where id = '${CONV_OLD}';`,
    );
    expect(disagree).toBe("1");
  });
});

describe("G5-03 — queue: membership coherent with counts.unassigned (acceptance 1)", () => {
  it("conversation without owner + open ⇒ is in the queue (same predicate as counts)", () => {
    expect(inQueue(CONV_STALE)).toBe(true);
  });
});

describe("G5-03 — assignment via worker resets unread (acceptance 3)", () => {
  it("before assign: unread stale from previous owner = 7", () => {
    expect(unreadOf(CONV_STALE)).toBe(7);
  });

  it("after fn_conversation_assign(reason='routing'): unread_count_for_assignee = 0 (fresh, no stale)", () => {
    sql(
      `select 1 from public.fn_conversation_assign('${GOV_ORG}', '${CONV_STALE}', '${GOV_AGENT_A}', 'routing', null, false);`,
    );
    expect(unreadOf(CONV_STALE)).toBe(0);
  });

  it("after assign: conversation LEAVES the queue (gains owner) — coherence queue↔counts", () => {
    expect(inQueue(CONV_STALE)).toBe(false);
    const assignee = sql(
      `select (assigned_to_user_id = '${GOV_AGENT_A}')::int from public.conversations where id = '${CONV_STALE}';`,
    );
    expect(assignee).toBe("1");
  });
});
