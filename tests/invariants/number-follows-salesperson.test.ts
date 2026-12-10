import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "ffffffff-0000-4000-8000-000000000001";
const VENDEDOR = "ffffffff-1111-4000-8000-000000000001";
const VENDEDOR_B = "ffffffff-1111-4000-8000-000000000002";
const VENDEDOR_C = "ffffffff-1111-4000-8000-000000000003";
const WITHOUTNUMERO = "ffffffff-1111-4000-8000-000000000004";
const MANAGER = "ffffffff-1111-4000-8000-000000000005";

const SESSIONA = "ffffffff-2222-4000-8000-000000000001";
const SESSIONB = "ffffffff-2222-4000-8000-000000000002";
const SESSIONWITHOUTPOLICY = "ffffffff-2222-4000-8000-000000000003";
const SESSIONAOFICIAL = "ffffffff-2222-4000-8000-000000000004";
const AGENT_OF_IA = "ffffffff-3333-4000-8000-0000000000a1";
const VERSIONDAIA = "ffffffff-3333-4000-8000-0000000000a2";

const POLICY = "ffffffff-3333-4000-8000-000000000001";
const POLICY_B = "ffffffff-3333-4000-8000-000000000002";
const POLICY_OFFICIAL = "ffffffff-3333-4000-8000-000000000003";

const CONTACT = "ffffffff-4444-4000-8000-000000000001";
const CONTACTDACARTEIRA = "ffffffff-4444-4000-8000-000000000002";
const CONTACTDOCOLEGA = "ffffffff-4444-4000-8000-000000000003";


const CONTACTDONUMEROGERAL = "ffffffff-4444-4000-8000-000000000004";
const CONTACTDOOTHERCANAL = "ffffffff-4444-4000-8000-000000000005";
const CONTACTDAIA = "ffffffff-4444-4000-8000-000000000006";
const CONTACTDAPREVIA = "ffffffff-4444-4000-8000-000000000007";
const CONTACTDAIAABERTA = "ffffffff-4444-4000-8000-000000000008";
const CONTACTPARADO = "ffffffff-4444-4000-8000-000000000009";

const CONTACTDORETORNO = "ffffffff-4444-4000-8000-000000000010";
const CONTACTASSUMIDONOMEIO = "ffffffff-4444-4000-8000-000000000011";

const CONTACTDAIANORETORNO = "ffffffff-4444-4000-8000-000000000012";


function transfers(conversation: string, to: string | null, reason = "transfer"): void {
  sql(`
    set role service_role;
    select public.fn_conversation_assign(
      '${ORG}', '${conversation}', ${to ? `'${to}'` : "null"}, '${reason}');
  `);
}


function definePortfolio(contact: string, owner: string): void {
  sql(`
    set role service_role;
    select public.fn_definir_carteira_do_cliente('${ORG}', '${MANAGER}', '${contact}', '${owner}', 'manual');
  `);
}

function sessionOf(conversation: string): string {
  return lastLine(
    sql(`select channel_session_id::text from public.conversations where id = '${conversation}';`),
  );
}

function ownerOf(conversation: string): string {
  return lastLine(
    sql(`select coalesce(assigned_to_user_id::text, 'NULL') from public.conversations where id = '${conversation}';`),
  );
}


function conversationNew(
  id: string,
  contact: string,
  session: string,
  owner: string | null,
  status = "claimed",
): string {
  sql(`
    delete from public.conversations where id = '${id}';
    -- Um contato por conversa e por sessão (0027): o caso anterior desta suíte
    -- pode ter deixado uma no mesmo par.
    delete from public.conversations
     where organization_id = '${ORG}' and contact_id = '${contact}' and channel_session_id = '${session}';
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, provider_conversation_id)
    values ('${id}', '${ORG}', '${contact}', '${session}', '${status}',
            ${owner ? `'${owner}'` : "null"}, 'thread-do-numero-antigo');
  `);
  return id;
}

describe("#3642 — conversation follows new salesperson number", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values
        ('${VENDEDOR}', 'numero-a@invariant.test'),
        ('${VENDEDOR_B}', 'numero-b@invariant.test'),
        ('${VENDEDOR_C}', 'numero-c@invariant.test'),
        ('${WITHOUTNUMERO}', 'numero-sem@invariant.test'),
        ('${MANAGER}', 'numero-gestor@invariant.test')
      on conflict (id) do nothing;

      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'numero-do-vendedor-inv', 'Numero Invariant Org', 'Numero Inv')
        on conflict (id) do nothing;

      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${VENDEDOR}', '${ORG}', 'agent', now()),
        ('${VENDEDOR_B}', '${ORG}', 'agent', now()),
        ('${VENDEDOR_C}', '${ORG}', 'agent', now()),
        ('${WITHOUTNUMERO}', '${ORG}', 'agent', now()),
        ('${MANAGER}', '${ORG}', 'manager', now())
      on conflict (user_id, organization_id) do update
        set role = excluded.role, revoked_at = null, accepted_at = now();

      -- A ORGANIZACAO TEM AUTOMATICO DE PE. Sem esta linha a fixture nao media
      -- mais o que diz medir: desde a #4012 o comando da conversa pergunta a
      -- organizacao se existe agente atendendo, e numa org sem ai_agents a
      -- resposta correta para conversa sem dono virou 'ninguem'. O caso aqui e
      -- outro -- "o numero segue o vendedor" com a IA atendendo --, e para ele o
      -- agente precisa existir e estar publicado.
      insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('ffffffff-4012-4000-8000-00000000000a', '${ORG}', 'Agente Inv', 'prompt')
      on conflict (id) do update set archived_at = null, paused_at = null;
      insert into public.ai_agent_versions
        (id, organization_id, agent_id, version_number, system_prompt, provider, model, status, published_at)
      values ('ffffffff-4012-4000-8000-00000000000b', '${ORG}',
              'ffffffff-4012-4000-8000-00000000000a', 1, 'prompt', 'anthropic',
              'claude-sonnet-4-6', 'published', now())
      on conflict (id) do update set status = 'published', published_at = now();
      update public.ai_agents set published_version_id = 'ffffffff-4012-4000-8000-00000000000b'
       where id = 'ffffffff-4012-4000-8000-00000000000a';

      -- Três números: A e B com policy própria; o terceiro sem policy (legado).
      insert into public.channel_sessions
        (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name)
      values
        ('${SESSIONA}', '${ORG}', 'waha', 'numero-inv-a', '\\x00'::bytea, 'WORKING', 'Numero A'),
        ('${SESSIONB}', '${ORG}', 'waha', 'numero-inv-b', '\\x00'::bytea, 'WORKING', 'Numero B'),
        ('${SESSIONWITHOUTPOLICY}', '${ORG}', 'waha', 'numero-inv-legado', '\\x00'::bytea, 'WORKING', 'Numero Legado')
      on conflict (id) do update
        set status = 'WORKING', archived_at = null, metadata = '{}'::jsonb;

      -- Um número de A em OUTRO canal (Cloud API): B só tem WhatsApp via WAHA.
      insert into public.channel_sessions
        (id, organization_id, provider, meta_phone_number_id, webhook_secret_encrypted, status, display_name)
      values
        ('${SESSIONAOFICIAL}', '${ORG}', 'meta_cloud', 'numero-inv-oficial', '\\x00'::bytea, 'WORKING', 'Numero A Oficial')
      on conflict (id) do update
        set status = 'WORKING', archived_at = null, metadata = '{}'::jsonb;

      insert into public.channel_routing_policies (id, organization_id, channel_session_id) values
        ('${POLICY}', '${ORG}', '${SESSIONA}'),
        ('${POLICY_B}', '${ORG}', '${SESSIONB}'),
        ('${POLICY_OFFICIAL}', '${ORG}', '${SESSIONAOFICIAL}')
      on conflict (id) do nothing;

      delete from public.channel_routing_responsibles where organization_id = '${ORG}';
      insert into public.channel_routing_responsibles (organization_id, policy_id, user_id) values
        ('${ORG}', '${POLICY}', '${VENDEDOR}'),
        ('${ORG}', '${POLICY}', '${VENDEDOR_C}'),  -- número COMPARTILHADO
        ('${ORG}', '${POLICY_B}', '${VENDEDOR_B}'),
        ('${ORG}', '${POLICY_OFFICIAL}', '${VENDEDOR}')
      on conflict do nothing;

      -- A IA atende o número A desde a #4012: 'comando_da_conversa' só diz
      -- 'automatico' quando há agente PUBLICADO no número (senão rebaixa para
      -- 'aguardando'). Os casos do doc 237 3-B medem a IA atendendo, então o
      -- número precisa mesmo de um agente publicado — a régua da função nova
      -- tem invariante próprio ('comando-da-conversa-por-numero').
      insert into public.ai_agents (id, organization_id, name, system_prompt)
        values ('${AGENT_OF_IA}', '${ORG}', 'Agente do numero A', 'system')
      on conflict (id) do nothing;
      insert into public.ai_agent_versions
        (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
        values ('${VERSIONDAIA}', '${ORG}', '${AGENT_OF_IA}', 1, 'system', 'anthropic', 'claude-sonnet-4-6', '${SESSIONA}', 'published')
      on conflict (id) do nothing;
      update public.ai_agents set published_version_id = '${VERSIONDAIA}' where id = '${AGENT_OF_IA}';

      insert into public.contacts (id, organization_id, display_name) values
        ('${CONTACT}', '${ORG}', 'Contato Numero'),
        ('${CONTACTDACARTEIRA}', '${ORG}', 'Contato Carteira'),
        ('${CONTACTDOCOLEGA}', '${ORG}', 'Contato Do Colega'),
        ('${CONTACTDONUMEROGERAL}', '${ORG}', 'Contato Numero Geral'),
        ('${CONTACTDOOTHERCANAL}', '${ORG}', 'Contato Outro Canal'),
        ('${CONTACTDAIA}', '${ORG}', 'Contato Da IA'),
        ('${CONTACTDAPREVIA}', '${ORG}', 'Contato Da Previa'),
        ('${CONTACTDAIAABERTA}', '${ORG}', 'Contato Da IA Aberta'),
        ('${CONTACTPARADO}', '${ORG}', 'Contato Parado'),
        ('${CONTACTDORETORNO}', '${ORG}', 'Contato Do Retorno'),
        ('${CONTACTASSUMIDONOMEIO}', '${ORG}', 'Contato Assumido No Meio'),
        ('${CONTACTDAIANORETORNO}', '${ORG}', 'Contato Da IA No Retorno')
      on conflict (id) do update
        set carteira_user_id = null, carteira_origem = null, carteira_definida_em = null;
    `);
  });

  afterAll(() => {
    sql(`
      delete from public.conversations where organization_id = '${ORG}';
      delete from public.channel_routing_responsibles where organization_id = '${ORG}';
      delete from public.channel_routing_policies where organization_id = '${ORG}';
      delete from public.ai_agents where organization_id = '${ORG}';
      delete from public.channel_sessions where organization_id = '${ORG}';
      delete from public.contacts where organization_id = '${ORG}';
      delete from public.user_organizations where organization_id = '${ORG}';
      delete from public.organizations where id = '${ORG}';
      delete from auth.users where id in
        ('${VENDEDOR}', '${VENDEDOR_B}', '${VENDEDOR_C}', '${WITHOUTNUMERO}', '${MANAGER}');
    `);
  });

  it("transfer from A to B (each with their own number) takes the conversation to B's number", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000001", CONTACT, SESSIONA, VENDEDOR);

    transfers(conversation, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONB);

    expect(
      lastLine(
        sql(`select coalesce(provider_conversation_id, 'NULL') from public.conversations where id = '${conversation}';`),
      ),
    ).toBe("NULL");
  });

  it("SHARED number: transferring to those who already respond to it keeps the number", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000002", CONTACT, SESSIONA, VENDEDOR);

    transfers(conversation, VENDEDOR_C);

    expect(ownerOf(conversation)).toBe(VENDEDOR_C);
    expect(sessionOf(conversation)).toBe(SESSIONA);
  });

  it("new owner WITHOUT a connected number: the transfer takes place and the number stays (the one who refuses is the sending)", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000003", CONTACT, SESSIONA, VENDEDOR);

    transfers(conversation, WITHOUTNUMERO);

    expect(ownerOf(conversation)).toBe(WITHOUTNUMERO);
    expect(sessionOf(conversation)).toBe(SESSIONA);
  });

  it("the company's general number (without policy) does not become the seller's number — control", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000004", CONTACTDONUMEROGERAL, SESSIONWITHOUTPOLICY, VENDEDOR);

    transfers(conversation, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONWITHOUTPOLICY);
  });

  it("new owner's own number on ANOTHER channel: the conversation does not change channels", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000009", CONTACTDOOTHERCANAL, SESSIONAOFICIAL, VENDEDOR);

    transfers(conversation, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONAOFICIAL);
  });

  it("the contact already has a conversation on the new seller's number: the owner changes and the number does not", () => {


    const alreadyThere = conversationNew(
      "ffffffff-5555-4000-8000-000000000005", CONTACT, SESSIONB, VENDEDOR_C);
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000006", CONTACT, SESSIONA, VENDEDOR);

    transfers(conversation, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONA);

    expect(sessionOf(alreadyThere)).toBe(SESSIONB);
    expect(ownerOf(alreadyThere)).toBe(VENDEDOR_C);
  });

  it("A→B→A: the conversation that was left on A's number passes to A (and the old one, stuck, belongs to A)", () => {
    const old = conversationNew(
      "ffffffff-5555-4000-8000-000000000020", CONTACTDORETORNO, SESSIONA, VENDEDOR);
    transfers(old, VENDEDOR_B);
    expect(sessionOf(old)).toBe(SESSIONB);



    const newValue = conversationNew(
      "ffffffff-5555-4000-8000-000000000021", CONTACTDORETORNO, SESSIONA, VENDEDOR_B);

    transfers(old, VENDEDOR);


    expect(ownerOf(newValue)).toBe(VENDEDOR);
    expect(sessionOf(newValue)).toBe(SESSIONA);


    expect(ownerOf(old)).toBe(VENDEDOR);
    expect(sessionOf(old)).toBe(SESSIONB);
  });

  it("#3732, CONTROL: conversation on the new number that a THIRD person took over is not taken", () => {
    const old = conversationNew(
      "ffffffff-5555-4000-8000-000000000022", CONTACTASSUMIDONOMEIO, SESSIONA, VENDEDOR);
    transfers(old, VENDEDOR_B);
    const ofThird = conversationNew(
      "ffffffff-5555-4000-8000-000000000023", CONTACTASSUMIDONOMEIO, SESSIONA, VENDEDOR_C);

    transfers(old, VENDEDOR);


    expect(ownerOf(ofThird)).toBe(VENDEDOR_C);
    expect(sessionOf(ofThird)).toBe(SESSIONA);
  });

  it("#3732, doc 237 3-B: the conversation on the new number that the AI is answering is NOT adopted", () => {
    const old = conversationNew(
      "ffffffff-5555-4000-8000-000000000024", CONTACTDAIANORETORNO, SESSIONA, VENDEDOR);
    transfers(old, VENDEDOR_B);
    const ofIa = conversationNew(
      "ffffffff-5555-4000-8000-000000000025", CONTACTDAIANORETORNO, SESSIONA, null, "open");
    expect(
      lastLine(sql(`select public.comando_da_conversa(c) from public.conversations c where id = '${ofIa}';`)),
    ).toBe("automatico");

    transfers(old, VENDEDOR);

    expect(ownerOf(old)).toBe(VENDEDOR);
    expect(ownerOf(ofIa)).toBe("NULL");
    expect(
      lastLine(sql(`select coalesce(bot_silenced_until::text, 'NULL') from public.conversations where id = '${ofIa}';`)),
    ).toBe("NULL");
  });

  it("changing the WALLET takes the open conversations from the previous owner to the new one — and the number along with it", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000007", CONTACTDACARTEIRA, SESSIONA, VENDEDOR);
    sql(`update public.contacts
            set carteira_user_id = '${VENDEDOR}', carteira_origem = 'manual', carteira_definida_em = now()
          where id = '${CONTACTDACARTEIRA}';`);

    definePortfolio(CONTACTDACARTEIRA, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONB);
  });

  it("the wallet DOES NOT steal the conversation that already belongs to someone else", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000008", CONTACTDOCOLEGA, SESSIONA, VENDEDOR_C);
    sql(`update public.contacts
            set carteira_user_id = '${VENDEDOR}', carteira_origem = 'manual', carteira_definida_em = now()
          where id = '${CONTACTDOCOLEGA}';`);

    definePortfolio(CONTACTDOCOLEGA, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_C);
    expect(sessionOf(conversation)).toBe(SESSIONA);
  });

  it("doc 237, 3-B: the wallet does NOT take away from the AI the conversation it is attending", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000010", CONTACTDAIA, SESSIONA, null, "ai_handling");
    sql(`update public.contacts
            set carteira_user_id = '${VENDEDOR}', carteira_origem = 'manual', carteira_definida_em = now()
          where id = '${CONTACTDAIA}';`);

    definePortfolio(CONTACTDAIA, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe("NULL");
    expect(sessionOf(conversation)).toBe(SESSIONA);
    expect(
      lastLine(sql(`select status from public.conversations where id = '${conversation}';`)),
    ).toBe("ai_handling");

    expect(
      lastLine(sql(`select carteira_user_id::text from public.contacts where id = '${CONTACTDAIA}';`)),
    ).toBe(VENDEDOR_B);
  });

  it("doc 237, 3-B, common case: the ownerless `open` conversation that the AI attends stays with the AI", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000012", CONTACTDAIAABERTA, SESSIONA, null, "open");
    sql(`update public.contacts
            set carteira_user_id = '${VENDEDOR}', carteira_origem = 'manual', carteira_definida_em = now()
          where id = '${CONTACTDAIAABERTA}';`);
    expect(
      lastLine(sql(`select public.comando_da_conversa(c) from public.conversations c where id = '${conversation}';`)),
    ).toBe("automatico");

    definePortfolio(CONTACTDAIAABERTA, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe("NULL");
    expect(sessionOf(conversation)).toBe(SESSIONA);
    expect(
      lastLine(sql(`select status from public.conversations where id = '${conversation}';`)),
    ).toBe("open");
    expect(
      lastLine(sql(`select carteira_user_id::text from public.contacts where id = '${CONTACTDAIAABERTA}';`)),
    ).toBe(VENDEDOR_B);
  });

  it("doc 237, 3-B, control: conversation `open` without owner STOPPED (AI muted) goes to the new owner", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000013", CONTACTPARADO, SESSIONA, null, "open");
    sql(`update public.conversations set bot_silenced_until = now() + interval '1 day' where id = '${conversation}';
         update public.contacts
            set carteira_user_id = '${VENDEDOR}', carteira_origem = 'manual', carteira_definida_em = now()
          where id = '${CONTACTPARADO}';`);

    definePortfolio(CONTACTPARADO, VENDEDOR_B);

    expect(ownerOf(conversation)).toBe(VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONB);
  });

  it("the dialog preview tells the number that the exchange writes — and only service_role executes it", () => {
    const conversation = conversationNew(
      "ffffffff-5555-4000-8000-000000000011", CONTACTDAPREVIA, SESSIONA, VENDEDOR);

    const preview = (to: string) =>
      lastLine(
        sql(`
          set role service_role;
          select coalesce(public.fn_numero_da_transferencia('${ORG}', '${conversation}', '${to}')::text, 'NULL');
        `),
      );
    expect(preview(VENDEDOR_C)).toBe("NULL");
    expect(preview(WITHOUTNUMERO)).toBe("NULL");
    expect(preview(VENDEDOR_B)).toBe(SESSIONB);

    transfers(conversation, VENDEDOR_B);
    expect(sessionOf(conversation)).toBe(SESSIONB);

    for (const role of ["anon", "authenticated"]) {
      expect(
        lastLine(
          sql(`select has_function_privilege('${role}',
                 'public.fn_numero_da_transferencia(uuid, uuid, uuid)', 'execute');`),
        ),
      ).toBe("f");
    }
  });
});
