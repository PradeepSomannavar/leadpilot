import { beforeAll, describe, expect, it } from "vitest";

import {
  countAs,
  GOV_AGENT_A,
  GOV_CONTACT_1,
  GOV_CONV_UNASSIGNED,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  seedGov,
  sql,
} from "./gov-helpers";

const NEIGHBOR_ORG = "96920000-0000-4000-8000-000000000001";
const NEIGHBOR_ADMIN = "96920000-1111-4000-8000-000000000001";
const NEIGHBOR_CONTACT = "96920000-3333-4000-8000-000000000001";
const NEIGHBOR_SESSION = "96920000-2222-4000-8000-000000000001";
const NEIGHBOR_CONV = "96920000-4444-4000-8000-000000000001";

const CONVERSATION_2 = "cccccccc-4444-4000-8000-0000000000a2";

const CONTACT_2 = "96920000-3333-4000-8000-0000000000c2";

function summaryOfSatisfaction(): Record<string, unknown> {
  return JSON.parse(
    sql(`select public.fn_satisfacao_resumo('${GOV_ORG}')::text;`),
  ) as Record<string, unknown>;
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into auth.users (id, email) values ('${NEIGHBOR_ADMIN}', 'satisfacao-vizinha@invariant.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${NEIGHBOR_ORG}', 'satisfacao-vizinha', 'Vizinha Satisfacao', 'Vizinha S')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${NEIGHBOR_ADMIN}', '${NEIGHBOR_ORG}', 'admin', now()) on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${NEIGHBOR_CONTACT}', '${NEIGHBOR_ORG}', 'Contato Vizinha') on conflict do nothing;
    do $q$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${NEIGHBOR_SESSION}', '${NEIGHBOR_ORG}', 'satisfacao-vizinha', '\\x00'::bytea);
    exception when unique_violation then null; end $q$;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${NEIGHBOR_CONV}', '${NEIGHBOR_ORG}', '${NEIGHBOR_CONTACT}', '${NEIGHBOR_SESSION}', 'open')
      on conflict (id) do nothing;

    -- Contato PRÓPRIO: a constraint uniq_conversations_1to1_per_contact_session
    -- é 1:1 por (contato, sessão), e os três contatos do seedGov já têm
    -- conversa nesta sessão.
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT_2}', '${GOV_ORG}', 'Contato Onda 692') on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION_2}', '${GOV_ORG}', '${CONTACT_2}', '${GOV_SESSION}', 'closed')
      on conflict (id) do nothing;
  `);
});

describe("#4023 — the bank note request", () => {
  it("does not accept TWO open requests for the same conversation (the index is the rule)", () => {
    sql(`
      insert into public.satisfacao_do_atendimento
        (organization_id, conversation_id, contact_id, status, expira_em)
      values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', '${GOV_CONTACT_1}', 'aguardando', now() + interval '1 day');
    `);

    expect(() =>
      sql(`
        insert into public.satisfacao_do_atendimento
          (organization_id, conversation_id, contact_id, status, expira_em)
        values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', '${GOV_CONTACT_1}', 'aguardando', now() + interval '1 day');
      `),
    ).toThrow();

    const abertos = Number(
      sql(`select count(*) from public.satisfacao_do_atendimento
            where conversation_id = '${GOV_CONV_UNASSIGNED}' and status = 'aguardando';`),
    );
    expect(abertos).toBe(1);
  });

  it("answered requires a grade, and a grade outside of 1-5 is rejected", () => {
    expect(() =>
      sql(`
        insert into public.satisfacao_do_atendimento
          (organization_id, conversation_id, contact_id, status, expira_em)
        values ('${GOV_ORG}', '${CONVERSATION_2}', '${CONTACT_2}', 'respondida', now() + interval '1 day');
      `),
    ).toThrow();
    expect(() =>
      sql(`
        insert into public.satisfacao_do_atendimento
          (organization_id, conversation_id, contact_id, status, nota, respondido_em, expira_em)
        values ('${GOV_ORG}', '${CONVERSATION_2}', '${CONTACT_2}', 'respondida', 9, now(), now() + interval '1 day');
      `),
    ).toThrow();
  });

  it("the average ignores sem_note and expired order becomes sem_note", () => {
    sql(`
      insert into public.satisfacao_do_atendimento
        (organization_id, conversation_id, contact_id, status, nota, respondido_em, expira_em)
      values ('${GOV_ORG}', '${CONVERSATION_2}', '${CONTACT_2}', 'respondida', 4, now(), now() + interval '1 day');
      insert into public.satisfacao_do_atendimento
        (organization_id, conversation_id, contact_id, status, expira_em)
      values ('${GOV_ORG}', '${GOV_CONV_UNASSIGNED}', '${GOV_CONTACT_1}', 'sem_nota', now() - interval '1 day');
    `);

    const summary = summaryOfSatisfaction();
    expect(Number(summary.respostas)).toBe(1);
    expect(Number(summary.media)).toBe(4);
    expect(Number(summary.sem_nota)).toBe(1);

    const expired = Number(sql(`select public.fn_satisfacao_fechar_vencidas('${GOV_ORG}');`));
    expect(expired).toBe(0);

    sql(`
      update public.satisfacao_do_atendimento
         set expira_em = now() - interval '1 minute'
       where status = 'aguardando' and organization_id = '${GOV_ORG}';
    `);
    expect(Number(sql(`select public.fn_satisfacao_fechar_vencidas('${GOV_ORG}');`))).toBe(1);
    expect(
      sql(`select status from public.satisfacao_do_atendimento
            where organization_id = '${GOV_ORG}' and status = 'sem_nota' and expira_em < now() limit 1;`),
    ).toBeTruthy();
  });

  it("only manager reads the note — agent and neighbor read ZERO lines", () => {
    const howManager = countAs(
      GOV_MANAGER,
      `select count(*) from public.satisfacao_do_atendimento where organization_id = '${GOV_ORG}';`,
    );
    const howAgent = countAs(
      GOV_AGENT_A,
      `select count(*) from public.satisfacao_do_atendimento where organization_id = '${GOV_ORG}';`,
    );


    const howNeighbor = countAs(
      NEIGHBOR_ADMIN,
      `select count(*) from public.satisfacao_do_atendimento where organization_id = '${GOV_ORG}';`,
    );
    expect(howManager).toBeGreaterThan(0);
    expect(howAgent).toBe(0);
    expect(howNeighbor).toBe(0);
  });
});
