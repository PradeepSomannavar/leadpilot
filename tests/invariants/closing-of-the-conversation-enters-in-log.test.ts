import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "dddddddd-0000-4000-8000-000000000001";
const NEIGHBOR = "dddddddd-0000-4000-8000-000000000002";
const AGENT = "dddddddd-1111-4000-8000-000000000001";
const SESSION = "dddddddd-2222-4000-8000-000000000001";


const CONV = {
  feliz: "dddddddd-4444-4000-8000-000000000001",
  idempotente: "dddddddd-4444-4000-8000-000000000002",
  jaFechada: "dddddddd-4444-4000-8000-000000000003",
  lote1: "dddddddd-4444-4000-8000-000000000004",
  lote2: "dddddddd-4444-4000-8000-000000000005",
  lote3: "dddddddd-4444-4000-8000-000000000006",
  falha: "dddddddd-4444-4000-8000-000000000007",
} as const;
const CONTACT = {
  feliz: "dddddddd-3333-4000-8000-000000000001",
  idempotente: "dddddddd-3333-4000-8000-000000000002",
  jaFechada: "dddddddd-3333-4000-8000-000000000003",
  lote1: "dddddddd-3333-4000-8000-000000000004",
  lote2: "dddddddd-3333-4000-8000-000000000005",
  lote3: "dddddddd-3333-4000-8000-000000000006",
  falha: "dddddddd-3333-4000-8000-000000000007",
} as const;
const CONVNEIGHBOR = "dddddddd-4444-4000-8000-0000000000fe";
const CONTACTNEIGHBOR = "dddddddd-3333-4000-8000-0000000000fe";


function facts(org: string = ORG): number {
  return Number(
    sql(
      `select count(*) from public.event_log where organization_id = '${org}' and event_type = 'conversation.closed';`,
    ),
  );
}


function status(conversation: string): string {
  return sql(`select status from public.conversations where id = '${conversation}';`);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${AGENT}', 'fechamento-inv@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'fechamento-inv', 'Fechamento Invariant', 'Fechamento Inv'),
             ('${NEIGHBOR}', 'fechamento-inv-vizinha', 'Vizinha Invariant', 'Vizinha Inv')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${AGENT}', '${ORG}', 'agent', now()) on conflict do nothing;
    do $fec$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'fechamento-inv', '\\x00'::bytea);
    exception when unique_violation then null; end $fec$;
    insert into public.contacts (id, organization_id, display_name)
      values ${Object.values(CONTACT)
        .map((c, i) => `('${c}', '${ORG}', 'Contato Fechamento ${i + 1}')`)
        .join(",\n             ")},
             ('${CONTACTNEIGHBOR}', '${NEIGHBOR}', 'Contato da Vizinha')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ${Object.entries(CONV)
        .map(
          ([caseItem, c]) =>
            `('${c}', '${ORG}', '${CONTACT[caseItem as keyof typeof CONTACT]}', '${SESSION}', ` +
            `'${caseItem === "jaFechada" ? "closed" : "open"}')`,
        )
        .join(",\n             ")}
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVNEIGHBOR}', '${NEIGHBOR}', '${CONTACTNEIGHBOR}', '${SESSION}', 'open')
      on conflict do nothing;
    -- Estado limpo mesmo se o arquivo rodar duas vezes no mesmo banco: as
    -- conversas voltam a 'open' (menos a do caso 3, que nasce encerrada) e os
    -- fatos desta organização são apagados. A vizinha não é tocada — o caso 4
    -- depende de ela nunca ganhar um fato.
    update public.conversations set status = 'open', service_closed_at = null
      where organization_id = '${ORG}' and id <> '${CONV.jaFechada}';
    update public.conversations set status = 'closed'
      where organization_id = '${ORG}' and id = '${CONV.jaFechada}';
    delete from public.event_log
      where organization_id = '${ORG}' and event_type = 'conversation.closed';
  `);
});

describe("closing the conversation emits conversation.closed in the event_log", () => {
  it("RED/GREEN: close writes EXACTLY one line, with org, entity and closing payload", () => {
    expect(facts()).toBe(0);

    sql(`select public.fn_service_status('${ORG}', '${CONV.feliz}', 'closed');`);

    expect(facts()).toBe(1);
    const row = sql(`
      select event_type || '|' || entity_kind || '|' || entity_id || '|' || organization_id
             || '|' || coalesce(payload->>'conversation_id', '-')
             || '|' || coalesce(payload->>'contact_id', '-')
             || '|' || coalesce(payload->>'closed_at', '-')
             || '|' || coalesce(metadata->>'actor_type', '-')
        from public.event_log
       where organization_id = '${ORG}' and event_type = 'conversation.closed'
         and entity_id = '${CONV.feliz}';
    `);
    const [type, entity, entityId, org, conversation, contact, closedIn, actor] = row.split("|");
    expect(type).toBe("conversation.closed");
    expect(entity).toBe("conversation");
    expect(entityId).toBe(CONV.feliz);
    expect(org).toBe(ORG);


    expect(conversation).toBe(CONV.feliz);
    expect(contact).toBe(CONTACT.feliz);
    expect(closedIn === "-" || closedIn === "").toBe(false);
    expect(actor).toBe("system");

    expect(
      sql(
        `select status from public.event_log where entity_id = '${CONV.feliz}' and event_type = 'conversation.closed';`,
      ),
    ).toBe("done");


    expect(status(CONV.feliz)).toBe("closed");
    expect(
      sql(
        `select (service_closed_at is not null)::text from public.conversations where id = '${CONV.feliz}';`,
      ),
    ).toBe("true");
  });

  it("IDEMPOTENCE: closing twice does not double the fact", () => {
    const before = facts();
    sql(`select public.fn_service_status('${ORG}', '${CONV.idempotente}', 'closed');`);
    const afterOfFirst = facts();
    expect(afterOfFirst).toBe(before + 1);

    sql(`select public.fn_service_status('${ORG}', '${CONV.idempotente}', 'closed');`);
    expect(facts()).toBe(afterOfFirst);
    expect(status(CONV.idempotente)).toBe("closed");
  });

  it("CONVERSATION ALREADY CLOSED does not generate a new fact, not even by direct UPDATE", () => {
    const before = facts();


    sql(`select public.fn_service_status('${ORG}', '${CONV.jaFechada}', 'closed');`);
    expect(facts()).toBe(before);



    sql(`update public.conversations set status = 'closed' where id = '${CONV.jaFechada}';`);
    expect(facts()).toBe(before);
  });

  it("ANOTHER ORGANIZATION: the fact arises in the org of the conversation and the neighbor does not get a line", () => {
    const beforeOfNeighbor = facts(NEIGHBOR);
    const beforeOfHome = facts();

    sql(`select public.fn_service_status('${ORG}', '${CONV.lote1}', 'closed');`);

    expect(facts()).toBe(beforeOfHome + 1);
    expect(facts(NEIGHBOR)).toBe(beforeOfNeighbor);


    sql(`select public.fn_service_status('${NEIGHBOR}', '${CONVNEIGHBOR}', 'closed');`);
    expect(facts(NEIGHBOR)).toBe(beforeOfNeighbor + 1);
    expect(
      sql(
        `select organization_id from public.event_log where event_type = 'conversation.closed' and entity_id = '${CONVNEIGHBOR}';`,
      ),
    ).toBe(NEIGHBOR);
    expect(facts()).toBe(beforeOfHome + 1);
  });

  it("BATCH: three closed conversations in the same call generate three facts, one per conversation", () => {
    const before = facts();



    sql(`
      begin;
      select public.fn_service_status('${ORG}', '${CONV.lote2}', 'closed');
      select public.fn_service_status('${ORG}', '${CONV.lote3}', 'closed');
      commit;
    `);

    expect(facts()).toBe(before + 2);
    const entidades = sql(`
      select string_agg(distinct entity_id::text, ',' order by entity_id::text)
        from public.event_log
       where organization_id = '${ORG}' and event_type = 'conversation.closed';
    `).split(",");

    expect(entidades).toContain(CONV.lote1);
    expect(entidades).toContain(CONV.lote2);
    expect(entidades).toContain(CONV.lote3);
  });

  it("FAILURE TO ISSUE does not overturn the closure (emit_event sabotaged in the transaction)", () => {
    const output = sql(`
      begin;
      alter function public.emit_event(text, text, uuid, jsonb, jsonb, uuid)
        rename to emit_event_sabotado_pelo_teste;
      create function public.emit_event(
        p_event_type text, p_entity_kind text, p_entity_id uuid,
        p_payload jsonb default '{}'::jsonb, p_metadata jsonb default '{}'::jsonb,
        p_organization_id uuid default null
      ) returns uuid language plpgsql as $sab$
      begin
        raise exception 'sabotagem: o barramento esta fora do ar';
      end $sab$;
      select public.fn_service_status('${ORG}', '${CONV.falha}', 'closed');
      select 'fechou=' || (select status from public.conversations where id = '${CONV.falha}')
             || '|fatos=' || (select count(*) from public.event_log
                               where entity_id = '${CONV.falha}'
                                 and event_type = 'conversation.closed')::text;
      rollback;
    `);


    const marker = output.split("\n").filter((l) => l.startsWith("fechou=")).pop();
    expect(marker).toBe("fechou=closed|fatos=0");



    expect(status(CONV.falha)).toBe("open");
    expect(
      sql(
        `select count(*) from pg_proc where proname = 'emit_event_sabotado_pelo_teste' and pronamespace = 'public'::regnamespace;`,
      ),
    ).toBe("0");
  });
});
