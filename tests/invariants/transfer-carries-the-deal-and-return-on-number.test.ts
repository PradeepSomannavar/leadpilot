import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "eeeeeeee-0000-4000-8000-000000000001";

const A = "eeeeeeee-1111-4000-8000-000000000001";
const B = "eeeeeeee-1111-4000-8000-000000000002";
const ADMIN = "eeeeeeee-1111-4000-8000-000000000003";
const L = "eeeeeeee-1111-4000-8000-000000000004";


const S_X = "eeeeeeee-2222-4000-8000-000000000001";
const S_Y = "eeeeeeee-2222-4000-8000-000000000002";
const S_Z = "eeeeeeee-2222-4000-8000-000000000003";
const P_X = "eeeeeeee-7777-4000-8000-000000000001";
const P_Y = "eeeeeeee-7777-4000-8000-000000000002";

const PIPELINE = "eeeeeeee-5555-4000-8000-000000000001";
const STAGE = "eeeeeeee-5555-4000-8000-000000000002";


const CT = {
  dono: "eeeeeeee-3333-4000-8000-000000000001",
  naoDono: "eeeeeeee-3333-4000-8000-000000000002",
  devolucao: "eeeeeeee-3333-4000-8000-000000000003",
  entradaAtual: "eeeeeeee-3333-4000-8000-000000000004",
  primeiroNumero: "eeeeeeee-3333-4000-8000-000000000005",
  semNegocio: "eeeeeeee-3333-4000-8000-000000000006",
  cardSemDono: "eeeeeeee-3333-4000-8000-000000000007",
} as const;

const CONV = {
  dono: "eeeeeeee-4444-4000-8000-000000000001",
  naoDono: "eeeeeeee-4444-4000-8000-000000000002",
  devolucao: "eeeeeeee-4444-4000-8000-000000000003",
  entradaAtual: "eeeeeeee-4444-4000-8000-000000000004",
  primeiroNumero: "eeeeeeee-4444-4000-8000-000000000005",
  semNegocio: "eeeeeeee-4444-4000-8000-000000000006",
  cardSemDono: "eeeeeeee-4444-4000-8000-000000000007",
} as const;

const NEG = {
  dono: "eeeeeeee-6666-4000-8000-000000000001",
  doAdmin: "eeeeeeee-6666-4000-8000-000000000002",
  semDono: "eeeeeeee-6666-4000-8000-000000000003",
} as const;

function ownerOfConversation(conversation: string): string {
  return lastLine(
    sql(`select coalesce(assigned_to_user_id::text, 'SEM_DONO') from public.conversations where id = '${conversation}';`),
  );
}

function numberOfConversation(conversation: string): string {
  return lastLine(sql(`select channel_session_id::text from public.conversations where id = '${conversation}';`));
}

function ownerOfDeal(deal: string): string {
  return lastLine(
    sql(`select coalesce(owner_user_id::text, 'SEM_DONO') from public.crm_leads where id = '${deal}';`),
  );
}

function numberOfTransfer(conversation: string, to: string): string {
  return lastLine(
    sql(`set role service_role;
      select coalesce(public.fn_numero_da_transferencia('${ORG}', '${conversation}', '${to}')::text, 'FICA');`),
  );
}

function previewOfDeal(how: string | null, conversation: string, to: string): string {
  const session =
    how === null
      ? "set role service_role;"
      : `set role authenticated;\n select set_config('request.jwt.claims', '{"sub":"${how}"}', false);`;
  return lastLine(
    sql(`${session}
      select coalesce(tem_negocio::text, 'SEM_LINHA') || '|' || coalesce(leva::text, '-') || '|'
             || coalesce(dono_user_id::text, 'SEM_DONO')
        from public.fn_previa_do_negocio_na_transferencia('${ORG}', '${conversation}', '${to}');`),
  );
}


function assign(p: { como: string | null; conversa: string; para: string }): void {
  const session =
    p.como === null
      ? "set role service_role;"
      : `set role authenticated;\n select set_config('request.jwt.claims', '{"sub":"${p.como}"}', false);`;
  sql(`${session}
    select public.fn_conversation_assign('${ORG}', '${p.conversa}', '${p.para}', 'transfer', null, false);`);
}

function conversationNew(id: string, contact: string, owner: string | null, session: string): void {
  sql(`
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at)
    values ('${id}', '${ORG}', '${contact}', '${session}', '${owner ? "claimed" : "open"}',
            ${owner ? `'${owner}'` : "null"}, ${owner ? "now()" : "null"});
  `);
}

function message(p: {
  id: string;
  conversa: string;
  contato: string;
  sessao: string;
  direcao: "inbound" | "outbound";
  quando: string;
}): void {
  sql(`
    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body,
       sent_at, created_at)
    values ('${p.id}', '${ORG}', '${p.conversa}', '${p.sessao}', '${p.contato}', 'text', '${p.direcao}',
            'probe #4312', ${p.quando}, ${p.quando});
  `);
}

function dealNew(id: string, contact: string, owner: string | null): void {
  sql(`
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, contact_id, status, owner_user_id, owner_kind)
    values ('${id}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Negócio do caso #4312', '${contact}', 'open',
            ${owner ? `'${owner}'` : "null"}, ${owner ? "'user'" : "null"});
  `);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${A}', 'transferencia-a@invariant.test'),
      ('${B}', 'transferencia-b@invariant.test'),
      ('${ADMIN}', 'transferencia-admin@invariant.test'),
      ('${L}', 'transferencia-l@invariant.test')
    on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG}', 'transferencia-leva-inv', 'Transferencia Leva Inv', 'Transferencia Leva',
       '{"visibility_mode":"own"}'::jsonb)
    on conflict (id) do nothing;

    update public.organizations
       set settings = coalesce(settings, '{}'::jsonb) || '{"visibility_mode":"own"}'::jsonb
     where id = '${ORG}';

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${A}', '${ORG}', 'agent', now()),
      ('${B}', '${ORG}', 'agent', now()),
      ('${ADMIN}', '${ORG}', 'admin', now()),
      ('${L}', '${ORG}', 'agent', now())
    on conflict (user_id, organization_id) do update
      set role = excluded.role, revoked_at = null, accepted_at = now();

    insert into public.channel_sessions
      (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status,
       phone_number, display_name)
    values
      ('${S_X}', '${ORG}', 'waha', 'transferencia-numero-x', '\\x00'::bytea, 'WORKING', '+5511900000001', 'Numero X'),
      ('${S_Y}', '${ORG}', 'waha', 'transferencia-numero-y', '\\x00'::bytea, 'WORKING', '+5511900000002', 'Numero Y'),
      ('${S_Z}', '${ORG}', 'waha', 'transferencia-numero-z', '\\x00'::bytea, 'WORKING', '+5511900000003', 'Numero Z')
    on conflict (id) do update
      set status = 'WORKING', archived_at = null, metadata = '{}'::jsonb;

    insert into public.channel_routing_policies (id, organization_id, channel_session_id) values
      ('${P_X}', '${ORG}', '${S_X}'),
      ('${P_Y}', '${ORG}', '${S_Y}')
    on conflict (id) do nothing;

    -- X: o admin e a atendente A. Y: a atendente L e TAMBÉM o admin — é o que
    -- faz a devolução ser um caso de número compartilhado.
    insert into public.channel_routing_responsibles (organization_id, policy_id, user_id) values
      ('${ORG}', '${P_X}', '${ADMIN}'),
      ('${ORG}', '${P_X}', '${A}'),
      ('${ORG}', '${P_Y}', '${L}'),
      ('${ORG}', '${P_Y}', '${ADMIN}')
    on conflict do nothing;

    insert into public.crm_pipelines (id, organization_id, name, slug) values
      ('${PIPELINE}', '${ORG}', 'Transferencia Leva Inv', 'transferencia-leva-inv')
    on conflict (id) do nothing;

    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ('${STAGE}', '${ORG}', '${PIPELINE}', 'Novo', 'novo-transferencia-leva', 1000)
    on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, display_name, phone_number) values
      ('${CT.dono}', '${ORG}', 'Contato Dono', '+5511911110001'),
      ('${CT.naoDono}', '${ORG}', 'Contato Nao Dono', '+5511911110002'),
      ('${CT.devolucao}', '${ORG}', 'Contato Devolucao', '+5511911110003'),
      ('${CT.entradaAtual}', '${ORG}', 'Contato Entrada Atual', '+5511911110004'),
      ('${CT.primeiroNumero}', '${ORG}', 'Contato Primeiro Numero', '+5511911110005'),
      ('${CT.semNegocio}', '${ORG}', 'Contato Sem Negocio', '+5511911110006'),
      ('${CT.cardSemDono}', '${ORG}', 'Contato Card Sem Dono', '+5511911110007')
    on conflict (id) do nothing;
  `);


  conversationNew(CONV.dono, CT.dono, A, S_X);
  dealNew(NEG.dono, CT.dono, A);



  conversationNew(CONV.naoDono, CT.naoDono, A, S_X);
  dealNew(NEG.doAdmin, CT.naoDono, ADMIN);

  conversationNew(CONV.devolucao, CT.devolucao, null, S_X);
  message({
    id: "eeeeeeee-8888-4000-8000-000000000001",
    conversa: CONV.devolucao,
    contato: CT.devolucao,
    sessao: S_X,
    direcao: "inbound",
    quando: "now() - interval '2 hours'",
  });
  sql(`
    update public.conversations
       set channel_session_id = '${S_Y}', assigned_to_user_id = '${L}', assigned_at = now(),
           status = 'claimed'
     where id = '${CONV.devolucao}';
  `);
  message({
    id: "eeeeeeee-8888-4000-8000-000000000002",
    conversa: CONV.devolucao,
    contato: CT.devolucao,
    sessao: S_Y,
    direcao: "outbound",
    quando: "now() - interval '1 hour'",
  });


  conversationNew(CONV.entradaAtual, CT.entradaAtual, L, S_Y);
  message({
    id: "eeeeeeee-8888-4000-8000-000000000003",
    conversa: CONV.entradaAtual,
    contato: CT.entradaAtual,
    sessao: S_Y,
    direcao: "inbound",
    quando: "now() - interval '30 minutes'",
  });



  conversationNew(CONV.primeiroNumero, CT.primeiroNumero, A, S_X);
  message({
    id: "eeeeeeee-8888-4000-8000-000000000004",
    conversa: CONV.primeiroNumero,
    contato: CT.primeiroNumero,
    sessao: S_X,
    direcao: "inbound",
    quando: "now() - interval '10 minutes'",
  });
  sql(`
    insert into public.channel_routing_policies (id, organization_id, channel_session_id)
    values ('eeeeeeee-7777-4000-8000-000000000003', '${ORG}', '${S_Z}')
    on conflict (id) do nothing;
    insert into public.channel_routing_responsibles (organization_id, policy_id, user_id)
    values ('${ORG}', 'eeeeeeee-7777-4000-8000-000000000003', '${B}')
    on conflict do nothing;
  `);


  conversationNew(CONV.semNegocio, CT.semNegocio, A, S_X);



  conversationNew(CONV.cardSemDono, CT.cardSemDono, A, S_X);
  dealNew(NEG.semDono, CT.cardSemDono, null);
});

afterAll(() => {
  sql(`
    delete from public.event_log where organization_id = '${ORG}';
    delete from public.conversation_assignment_events where organization_id = '${ORG}';
    delete from public.messages where organization_id = '${ORG}';
    delete from public.conversations where organization_id = '${ORG}';
    delete from public.crm_leads where organization_id = '${ORG}';
    delete from public.channel_routing_responsibles where organization_id = '${ORG}';
    delete from public.channel_routing_policies where organization_id = '${ORG}';
    delete from public.channel_sessions where organization_id = '${ORG}';
    delete from public.crm_stages where organization_id = '${ORG}';
    delete from public.crm_pipelines where organization_id = '${ORG}';
    delete from public.contacts where organization_id = '${ORG}';
    delete from public.user_organizations where organization_id = '${ORG}';
    delete from public.organizations where id = '${ORG}';
    delete from auth.users where id in ('${A}', '${B}', '${ADMIN}', '${L}');
  `);
});

describe("#4312 — transfer takes what goes with it", () => {
  it("defect 1, the chosen path: the card OWNER transfers in `own` and the deal goes along", () => {
    expect(ownerOfConversation(CONV.dono)).toBe(A);
    expect(ownerOfDeal(NEG.dono)).toBe(A);

    expect(previewOfDeal(A, CONV.dono, B)).toBe(`true|true|${A}`);

    assign({ como: A, conversa: CONV.dono, para: B });

    const event = lastLine(
      sql(`select from_user_id::text || '>' || to_user_id::text
             from public.conversation_assignment_events
            where conversation_id = '${CONV.dono}' and reason = 'transfer'
            order by created_at desc limit 1;`),
    );
    expect(event).toBe(`${A}>${B}`);
    expect(ownerOfConversation(CONV.dono)).toBe(B);

    expect(ownerOfDeal(NEG.dono)).toBe(B);
  });

  it("defect 1, the other way: whoever is NOT the owner doesn't get the card — and the preview tells you who it ends up with", () => {
    expect(ownerOfDeal(NEG.doAdmin)).toBe(ADMIN);


    expect(previewOfDeal(A, CONV.naoDono, B)).toBe(`true|false|${ADMIN}`);

    assign({ como: A, conversa: CONV.naoDono, para: B });

    expect(ownerOfConversation(CONV.naoDono)).toBe(B);
    expect(ownerOfDeal(NEG.doAdmin)).toBe(ADMIN);
  });

  it("defect 2: returning the conversation chooses the number of the customer's last entry, not the colleague's", () => {
    expect(numberOfConversation(CONV.devolucao)).toBe(S_Y);
    expect(numberOfTransfer(CONV.devolucao, ADMIN)).toBe(S_X);

    assign({ como: L, conversa: CONV.devolucao, para: ADMIN });

    expect(ownerOfConversation(CONV.devolucao)).toBe(ADMIN);

    expect(numberOfConversation(CONV.devolucao)).toBe(S_X);
  });

  it("opposite side: with the last entry on the CURRENT number, the conversation does not change number", () => {
    expect(numberOfTransfer(CONV.entradaAtual, ADMIN)).toBe("FICA");

    assign({ como: L, conversa: CONV.entradaAtual, para: ADMIN });

    expect(ownerOfConversation(CONV.entradaAtual)).toBe(ADMIN);
    expect(numberOfConversation(CONV.entradaAtual)).toBe(S_Y);
  });

  it("opposite side: common transfer continues to choose the destination number (9039 rule)", () => {
    expect(numberOfTransfer(CONV.primeiroNumero, B)).toBe(S_Z);

    assign({ como: A, conversa: CONV.primeiroNumero, para: B });

    expect(ownerOfConversation(CONV.primeiroNumero)).toBe(B);
    expect(numberOfConversation(CONV.primeiroNumero)).toBe(S_Z);
  });

  it("card without guardian: the preview tells what the writing does (screenshot of #4530, item 2c)", () => {


    expect(previewOfDeal(A, CONV.cardSemDono, B)).toBe("true|false|SEM_DONO");

    assign({ como: A, conversa: CONV.cardSemDono, para: B });

    expect(ownerOfConversation(CONV.cardSemDono)).toBe(B);
    expect(ownerOfDeal(NEG.semDono)).toBe("SEM_DONO");
  });

  it("the preview does not invent business for contact without an open card", () => {
    expect(previewOfDeal(A, CONV.semNegocio, B)).toBe("false|false|SEM_DONO");
  });
});
