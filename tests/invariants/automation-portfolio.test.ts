import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "35653565-0000-4000-8000-000000000001";
const OTHER_ORG = "35653565-0000-4000-8000-000000000002";
const CLOSER = "35653565-1111-4000-8000-000000000001";
const SDR = "35653565-1111-4000-8000-000000000002";
const MANAGER = "35653565-1111-4000-8000-000000000003";
const ONLY_READING = "35653565-1111-4000-8000-000000000004";
const CAME_OF_TEAM = "35653565-1111-4000-8000-000000000005";
const PIPELINE = "35653565-5555-4000-8000-000000000001";
const STAGE = "35653565-5555-4000-8000-000000000002";
const CONTACT = "35653565-3333-4000-8000-000000000001";
const CONTACTDAOTHERORG = "35653565-3333-4000-8000-000000000002";
const CONTACTDASCONVERSAS = "35653565-3333-4000-8000-000000000003";

const NUMBERS = [1, 2, 3, 4, 5].map((n) => `35653565-2222-4000-8000-00000000000${n}`);
const CONVERSATIONDOSDR = "35653565-4444-4000-8000-000000000001";
const CONVERSATIONDOGESTOR = "35653565-4444-4000-8000-000000000002";
const CONVERSATIONENCERRADA = "35653565-4444-4000-8000-000000000003";
const CONVERSATIONWITHOUTDONO = "35653565-4444-4000-8000-000000000004";
const CONVERSATIONDOCLOSER = "35653565-4444-4000-8000-000000000005";
const AGENT = "35653565-6666-4000-8000-000000000001";
const VERSIONDOAGENTE = "35653565-6666-4000-8000-000000000002";

function callsWithoutActor(contact: string, owner: string, origin: string): string {
  try {
    sql(`
      set role service_role;
      select public.fn_definir_carteira_do_cliente('${ORG}', null, '${contact}', '${owner}', '${origin}');
    `);
    return "";
  } catch (err) {
    return ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
  }
}


function callsWithActor(actor: string, contact: string, owner: string, origin: string): string {
  try {
    sql(`
      set role service_role;
      select public.fn_definir_carteira_do_cliente('${ORG}', '${actor}', '${contact}', '${owner}', '${origin}');
    `);
    return "";
  } catch (err) {
    return ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
  }
}


function snapshotOfPortfolio(contact: string): string {
  return lastLine(
    sql(`
      select coalesce(carteira_user_id::text, 'NULL')
             || '|' || coalesce(carteira_origem, 'NULL')
             || '|' || (carteira_definida_em is not null)::text
        from public.contacts where id = '${contact}';
    `),
  );
}

function cleansPortfolio(contact: string): void {
  sql(`update public.contacts
         set carteira_user_id = null, carteira_origem = null, carteira_definida_em = null
       where id = '${contact}';`);
}

function withoutPortfolio(): string {
  return "NULL|NULL|false";
}


function conversationsOfStart(): void {
  sql(`
    delete from public.conversations where contact_id = '${CONTACTDASCONVERSAS}';
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id)
    values
      ('${CONVERSATIONDOSDR}',    '${ORG}', '${CONTACTDASCONVERSAS}', '${NUMBERS[0]}', 'claimed', '${SDR}'),
      ('${CONVERSATIONDOGESTOR}', '${ORG}', '${CONTACTDASCONVERSAS}', '${NUMBERS[1]}', 'claimed', '${MANAGER}'),
      ('${CONVERSATIONENCERRADA}', '${ORG}', '${CONTACTDASCONVERSAS}', '${NUMBERS[2]}', 'closed',  '${SDR}'),
      ('${CONVERSATIONWITHOUTDONO}',  '${ORG}', '${CONTACTDASCONVERSAS}', '${NUMBERS[3]}', 'open',    null),
      ('${CONVERSATIONDOCLOSER}', '${ORG}', '${CONTACTDASCONVERSAS}', '${NUMBERS[4]}', 'claimed', '${CLOSER}');
  `);
}


function snapshotOfConversations(): string[] {
  return [CONVERSATIONDOSDR, CONVERSATIONDOGESTOR, CONVERSATIONENCERRADA, CONVERSATIONWITHOUTDONO, CONVERSATIONDOCLOSER].map((id) =>
    lastLine(
      sql(`select coalesce(assigned_to_user_id::text, 'NULL') || '|' || status
             from public.conversations where id = '${id}';`),
    ),
  );
}

function passesConversations(owner: string): string {
  try {
    return lastLine(
      sql(`
        set role service_role;
        select public.fn_passar_conversas_do_contato('${ORG}', '${CONTACTDASCONVERSAS}', '${owner}');
      `),
    );
  } catch (err) {
    return ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
  }
}

describe("customer portfolio by origin `automacao` (#3514)", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values
        ('${CLOSER}', 'passagem-closer@invariant.test'),
        ('${SDR}', 'passagem-sdr@invariant.test'),
        ('${MANAGER}', 'passagem-gestor@invariant.test'),
        ('${ONLY_READING}', 'passagem-viewer@invariant.test'),
        ('${CAME_OF_TEAM}', 'passagem-revogado@invariant.test')
      on conflict (id) do nothing;
      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG}', 'passagem-inv', 'Passagem Invariant Org', 'Passagem Inv'),
        ('${OTHER_ORG}', 'passagem-inv-2', 'Passagem Outra Org', 'Passagem Outra')
      on conflict (id) do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${CLOSER}', '${ORG}', 'agent', now()),
        ('${SDR}', '${ORG}', 'agent', now()),
        ('${MANAGER}', '${ORG}', 'manager', now()),
        ('${ONLY_READING}', '${ORG}', 'viewer', now()),
        ('${CAME_OF_TEAM}', '${ORG}', 'agent', now())
      on conflict (user_id, organization_id) do nothing;
      -- Reexecução não herda papel/estado dos testes anteriores.
      update public.user_organizations set role = 'agent', revoked_at = null
        where organization_id = '${ORG}' and user_id in ('${CLOSER}', '${SDR}', '${CAME_OF_TEAM}');
      update public.user_organizations set role = 'manager', revoked_at = null
        where organization_id = '${ORG}' and user_id = '${MANAGER}';
      update public.user_organizations set role = 'viewer', revoked_at = null
        where organization_id = '${ORG}' and user_id = '${ONLY_READING}';
      insert into public.channel_sessions
        (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name)
      values ${NUMBERS.map((id, i) => `('${id}', '${ORG}', 'waha', 'passagem-inv-${i}', '\\x00'::bytea, 'WORKING', 'Passagem ${i}')`).join(",\n")}
      on conflict (id) do nothing;
      -- A CONVERSA_SEM_DONO mora no NUMEROS[3] e o teste diz que "a IA atende"
      -- essa conversa (doc 237, 3-B). Com a régua da #4012 a frase passou a ser
      -- verificável: sem agente publicado NAQUELE número, o comando dela é
      -- 'aguardando' e a passagem de carteira a levaria junto. O agente vai só
      -- neste número de propósito — os outros quatro seguem sem IA.
      insert into public.ai_agents (id, organization_id, name, system_prompt)
        values ('35653565-9999-4000-8000-000000000001', '${ORG}', 'Agente da passagem', 'x')
      on conflict (id) do nothing;
      insert into public.ai_agent_versions
        (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
        values ('35653565-9999-4000-8000-000000000002', '${ORG}', '35653565-9999-4000-8000-000000000001',
                1, 'x', 'anthropic', 'm', '${NUMBERS[3]}', 'published')
      on conflict (id) do nothing;
      update public.ai_agents set published_version_id = '35653565-9999-4000-8000-000000000002'
        where id = '35653565-9999-4000-8000-000000000001';
      insert into public.contacts (id, organization_id, display_name) values
        ('${CONTACTDASCONVERSAS}', '${ORG}', 'Contato das Conversas'),
        ('${CONTACT}', '${ORG}', 'Contato da Passagem'),
        ('${CONTACTDAOTHERORG}', '${OTHER_ORG}', 'Contato de Outra Org')
      on conflict (id) do nothing;
      insert into public.crm_pipelines (id, organization_id, name, slug)
        values ('${PIPELINE}', '${ORG}', 'Passagem Invariant', 'passagem-inv')
        on conflict (id) do nothing;
      insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
        values ('${STAGE}', '${ORG}', '${PIPELINE}', 'Reunião agendada', 'reuniao', 9100)
        on conflict (id) do nothing;
      -- Os casos 3-B afirmam "a IA está atendendo", e desde a #4012 isso exige agente no ar.
      insert into public.ai_agents (id, organization_id, name, system_prompt)
        values ('${AGENT}', '${ORG}', 'Agente da Passagem', 'prompt')
        on conflict (id) do update set archived_at = null, paused_at = null;
      insert into public.ai_agent_versions
        (id, organization_id, agent_id, version_number, system_prompt, provider, model, status, published_at)
        values ('${VERSIONDOAGENTE}', '${ORG}', '${AGENT}', 1, 'prompt', 'anthropic', 'claude-sonnet-4-6', 'published', now())
        on conflict (id) do update set status = 'published', published_at = now();
      update public.ai_agents set published_version_id = '${VERSIONDOAGENTE}' where id = '${AGENT}';
    `);
    cleansPortfolio(CONTACT);
  });

  afterAll(() => {
    sql(`
      delete from public.conversations where organization_id in ('${ORG}', '${OTHER_ORG}');
      update public.ai_agents set published_version_id = null where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.ai_agent_versions where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.ai_agents where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.channel_sessions where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.crm_leads where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.ai_agents where organization_id = '${ORG}';
      delete from public.user_organizations where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.crm_stages where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.crm_pipelines where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.contacts where organization_id in ('${ORG}', '${OTHER_ORG}');
      delete from public.organizations where id in ('${ORG}', '${OTHER_ORG}');
      delete from auth.users where id in
        ('${CLOSER}', '${SDR}', '${MANAGER}', '${ONLY_READING}', '${CAME_OF_TEAM}');
    `);
  });

  it("CHECK's vocabulary accepts `automacao` and continues to refuse invented names", () => {


    sql(`update public.contacts
            set carteira_user_id = '${SDR}', carteira_origem = 'automacao', carteira_definida_em = now()
          where id = '${CONTACT}';`);
    expect(snapshotOfPortfolio(CONTACT)).toBe(`${SDR}|automacao|true`);

    let refusal = "";
    try {
      sql(`update public.contacts set carteira_origem = 'sistema'
            where id = '${CONTACT}';`);
    } catch (err) {
      refusal = ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
    }
    expect(refusal).toContain("contacts_carteira_origem_vocabulario");
    cleansPortfolio(CONTACT);
  });

  it("without an actor and with the origin `automacao`, the system records the portfolio — and adopts the open business without an owner", () => {
    const dealWithoutOwner = randomUUID();
    const dealOfSdr = randomUUID();
    sql(`
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, contact_id, status)
        values ('${dealWithoutOwner}', '${ORG}', '${PIPELINE}', '${STAGE}', 'reunião agendada', '${CONTACT}', 'open'),
               ('${dealOfSdr}', '${ORG}', '${PIPELINE}', '${STAGE}', 'negócio do SDR', '${CONTACT}', 'open');
      update public.crm_leads set owner_user_id = '${SDR}', owner_kind = 'user'
        where id = '${dealOfSdr}';
    `);

    expect(callsWithoutActor(CONTACT, CLOSER, "automacao")).toBe("");
    expect(snapshotOfPortfolio(CONTACT)).toBe(`${CLOSER}|automacao|true`);


    expect(lastLine(sql(`select owner_user_id from public.crm_leads where id = '${dealWithoutOwner}';`))).toBe(CLOSER);
    expect(lastLine(sql(`select owner_user_id from public.crm_leads where id = '${dealOfSdr}';`))).toBe(SDR);
  });

  it("without an actor and with human origin, the role continues to refuse: `carteira_sem_ator`", () => {
    cleansPortfolio(CONTACT);
    for (const origin of ["manual", "importacao", "atribuicao_automatica"]) {
      expect(callsWithoutActor(CONTACT, CLOSER, origin)).toContain("carteira_sem_ator");
    }
    expect(snapshotOfPortfolio(CONTACT)).toBe(withoutPortfolio());
  });

  it("with a human actor, the origin `automacao` is rejected: the system's act is not a label of people", () => {
    cleansPortfolio(CONTACT);
    expect(callsWithActor(MANAGER, CONTACT, SDR, "manual")).toBe("");

    expect(callsWithActor(MANAGER, CONTACT, CLOSER, "automacao")).toContain("carteira_origem_invalida");

    expect(snapshotOfPortfolio(CONTACT)).toBe(`${SDR}|manual|true`);
  });

  it("automation does not loosen the OWNER’s rule: viewer and revoked remain out", () => {
    cleansPortfolio(CONTACT);
    expect(callsWithoutActor(CONTACT, ONLY_READING, "automacao")).toContain("carteira_dono_invalido");
    expect(snapshotOfPortfolio(CONTACT)).toBe(withoutPortfolio());

    sql(`update public.user_organizations set revoked_at = now()
           where organization_id = '${ORG}' and user_id = '${CAME_OF_TEAM}';`);
    expect(callsWithoutActor(CONTACT, CAME_OF_TEAM, "automacao")).toContain("carteira_dono_invalido");
    expect(snapshotOfPortfolio(CONTACT)).toBe(withoutPortfolio());
    sql(`update public.user_organizations set revoked_at = null
           where organization_id = '${ORG}' and user_id = '${CAME_OF_TEAM}';`);
  });

  it("contact from another organization is not reachable even by automation", () => {
    expect(callsWithoutActor(CONTACTDAOTHERORG, CLOSER, "automacao")).toContain(
      "carteira_contato_de_outra_organizacao",
    );
    expect(snapshotOfPortfolio(CONTACTDAOTHERORG)).toBe(withoutPortfolio());
  });

  it("the session continues without being able to give a license (the 0622 trigger is still standing)", () => {
    let refusal = "";
    try {
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${CLOSER}"}', false);
        update public.contacts set carteira_user_id = '${CLOSER}' where id = '${CONTACT}';
      `);
    } catch (err) {
      refusal = ((err as { stderr?: string }).stderr ?? "").replace(/\s+/g, " ");
    }
    expect(refusal).toContain("contacts_carteira_so_pelo_servidor");
  });

  it("`conversas`: only passes the OPEN ones that are with someone else, and tells what the assignment recorded", () => {
    conversationsOfStart();

    expect(passesConversations(CLOSER)).toBe("2");
    expect(snapshotOfConversations()).toEqual([
      `${CLOSER}|claimed`,
      `${CLOSER}|claimed`,
      `${SDR}|closed`,
      "NULL|open",
      `${CLOSER}|claimed`,
    ]);

    expect(
      lastLine(
        sql(`select count(*) from public.conversation_assignment_events
              where conversation_id = '${CONVERSATIONDOGESTOR}' and reason = 'transfer'
                and from_user_id = '${MANAGER}' and to_user_id = '${CLOSER}';`),
      ),
    ).toBe("1");


    expect(passesConversations(CLOSER)).toBe("0");
  });

  it("`conversas` is all or nothing: owner who cannot receive conversations does not move any", () => {
    conversationsOfStart();
    expect(passesConversations(ONLY_READING)).toContain("assignee_not_eligible_member");
    expect(snapshotOfConversations()).toEqual([
      `${SDR}|claimed`,
      `${MANAGER}|claimed`,
      `${SDR}|closed`,
      "NULL|open",
      `${CLOSER}|claimed`,
    ]);
  });

  it("`contato` + `conversas`: the wallet takes those of the previous owner (#3642), the option takes those of third parties", () => {
    conversationsOfStart();
    sql(`update public.contacts
            set carteira_user_id = '${SDR}', carteira_origem = 'manual', carteira_definida_em = now()
          where id = '${CONTACTDASCONVERSAS}';`);


    sql(`
      set role service_role;
      select public.fn_definir_carteira_do_cliente('${ORG}', null, '${CONTACTDASCONVERSAS}', '${CLOSER}', 'automacao');
    `);
    const onlyPortfolio = snapshotOfConversations();
    expect(onlyPortfolio[0]).toBe(`${CLOSER}|claimed`);
    expect(onlyPortfolio[1]).toBe(`${MANAGER}|claimed`);


    expect(passesConversations(CLOSER)).toBe("1");
    const snapshot = snapshotOfConversations();
    expect(snapshot[1]).toBe(`${CLOSER}|claimed`);
    expect(snapshot[2]).toBe(`${SDR}|closed`);

    expect(
      lastLine(sql(`select public.comando_da_conversa(c) from public.conversations c where id = '${CONVERSATIONWITHOUTDONO}';`)),
    ).toBe("automatico");
    expect(snapshot[3]).toBe("NULL|open");
  });

  it("only the service_role performs the passing of conversations", () => {
    const can = (role: string) =>
      lastLine(
        sql(`select has_function_privilege('${role}',
               'public.fn_passar_conversas_do_contato(uuid, uuid, uuid)', 'execute');`),
      );
    expect(can("anon")).toBe("f");
    expect(can("authenticated")).toBe("f");
    expect(can("service_role")).toBe("t");
  });
});
