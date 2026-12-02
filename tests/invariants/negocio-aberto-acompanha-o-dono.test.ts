import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "dddddddd-0000-4000-8000-000000000001";
const OTHER_ORG = "dddddddd-0000-4000-8000-000000000002";

const A = "dddddddd-1111-4000-8000-000000000001";
const B = "dddddddd-1111-4000-8000-000000000002";
const C = "dddddddd-1111-4000-8000-000000000003";
const MANAGER = "dddddddd-1111-4000-8000-000000000004";
const OUT = "dddddddd-1111-4000-8000-000000000005";

const SESSION = "dddddddd-2222-4000-8000-000000000001";
const SESSIONOTHER = "dddddddd-2222-4000-8000-000000000002";
const PIPELINE = "dddddddd-5555-4000-8000-000000000001";
const STAGE = "dddddddd-5555-4000-8000-000000000002";
const PIPELINEOTHER = "dddddddd-5555-4000-8000-000000000003";
const STAGEOTHER = "dddddddd-5555-4000-8000-000000000004";


const CT = {
  atendenteTransfere: "dddddddd-3333-4000-8000-000000000001",
  foraDaTela: "dddddddd-3333-4000-8000-000000000002",
  assumir: "dddddddd-3333-4000-8000-000000000003",
  semNegocio: "dddddddd-3333-4000-8000-000000000004",
  ganho: "dddddddd-3333-4000-8000-000000000005",
  perdido: "dddddddd-3333-4000-8000-000000000006",
  iniciarComDono: "dddddddd-3333-4000-8000-000000000007",
  iniciarLivre: "dddddddd-3333-4000-8000-000000000008",
  escada: "dddddddd-3333-4000-8000-000000000009",
  cardInvisivel: "dddddddd-3333-4000-8000-00000000000a",
  doisAbertos: "dddddddd-3333-4000-8000-00000000000b",
  outraOrganizacao: "dddddddd-3333-4000-8000-00000000000c",
  gestorTransfere: "dddddddd-3333-4000-8000-00000000000d",
  filaComDono: "dddddddd-3333-4000-8000-00000000000e",
  filaLivre: "dddddddd-3333-4000-8000-00000000000f",
  transfereSemDono: "dddddddd-3333-4000-8000-000000000010",
  continua: "dddddddd-3333-4000-8000-000000000011",
  daIa: "dddddddd-3333-4000-8000-000000000012",
  carteira: "dddddddd-3333-4000-8000-000000000013",
  passagem: "dddddddd-3333-4000-8000-000000000014",
  passagemLivre: "dddddddd-3333-4000-8000-000000000015",

  conversaDoColega: "dddddddd-3333-4000-8000-000000000016",
} as const;

const CONV = {
  atendenteTransfere: "dddddddd-4444-4000-8000-000000000001",
  foraDaTela: "dddddddd-4444-4000-8000-000000000002",
  assumir: "dddddddd-4444-4000-8000-000000000003",
  semNegocio: "dddddddd-4444-4000-8000-000000000004",
  ganho: "dddddddd-4444-4000-8000-000000000005",
  perdido: "dddddddd-4444-4000-8000-000000000006",
  iniciarComDono: "dddddddd-4444-4000-8000-000000000007",
  iniciarLivre: "dddddddd-4444-4000-8000-000000000008",
  escada: "dddddddd-4444-4000-8000-000000000009",
  cardInvisivel: "dddddddd-4444-4000-8000-00000000000a",
  doisAbertos: "dddddddd-4444-4000-8000-00000000000b",
  outraOrganizacao: "dddddddd-4444-4000-8000-00000000000c",
  gestorTransfere: "dddddddd-4444-4000-8000-00000000000d",
  filaComDono: "dddddddd-4444-4000-8000-00000000000e",
  filaLivre: "dddddddd-4444-4000-8000-00000000000f",
  transfereSemDono: "dddddddd-4444-4000-8000-000000000010",

  continuaNoNumeroDeA: "dddddddd-4444-4000-8000-000000000011",

  continuaNoNumeroDeB: "dddddddd-4444-4000-8000-000000000012",
  daIa: "dddddddd-4444-4000-8000-000000000013",
  carteira: "dddddddd-4444-4000-8000-000000000014",
  passagem: "dddddddd-4444-4000-8000-000000000015",
  passagemLivre: "dddddddd-4444-4000-8000-000000000016",

  conversaDoColega: "dddddddd-4444-4000-8000-000000000017",
} as const;

const NEG = {
  atendenteTransfere: "dddddddd-6666-4000-8000-000000000001",
  foraDaTela: "dddddddd-6666-4000-8000-000000000002",
  assumir: "dddddddd-6666-4000-8000-000000000003",
  ganho: "dddddddd-6666-4000-8000-000000000004",
  perdido: "dddddddd-6666-4000-8000-000000000005",
  presoNoDono: "dddddddd-6666-4000-8000-000000000006",
  livre: "dddddddd-6666-4000-8000-000000000007",
  escada: "dddddddd-6666-4000-8000-000000000008",
  doColega: "dddddddd-6666-4000-8000-000000000009",
  doisAbertosA: "dddddddd-6666-4000-8000-00000000000a",
  doisAbertosB: "dddddddd-6666-4000-8000-00000000000b",
  outraOrganizacao: "dddddddd-6666-4000-8000-00000000000c",
  gestorTransfere: "dddddddd-6666-4000-8000-00000000000d",
  filaComDono: "dddddddd-6666-4000-8000-00000000000e",
  filaLivre: "dddddddd-6666-4000-8000-00000000000f",
  transfereSemDono: "dddddddd-6666-4000-8000-000000000010",
  continua: "dddddddd-6666-4000-8000-000000000011",
  daIa: "dddddddd-6666-4000-8000-000000000012",
  carteira: "dddddddd-6666-4000-8000-000000000013",
  passagem: "dddddddd-6666-4000-8000-000000000014",
  passagemLivre: "dddddddd-6666-4000-8000-000000000015",

  conversaDoColega: "dddddddd-6666-4000-8000-000000000016",
} as const;


const AGENT_IA = "dddddddd-8888-4000-8000-000000000001";


const SESSIONDEA = "dddddddd-2222-4000-8000-000000000003";
const SESSIONDEB = "dddddddd-2222-4000-8000-000000000004";
const POLICY_OF = "dddddddd-7777-4000-8000-000000000001";
const POLICY_OF_B = "dddddddd-7777-4000-8000-000000000002";


function ownerOfConversation(conversation: string): string {
  return lastLine(
    sql(`select coalesce(assigned_to_user_id::text, 'SEM_DONO') from public.conversations where id = '${conversation}';`),
  );
}

function ownerOfDeal(deal: string): string {
  return lastLine(
    sql(`select coalesce(owner_user_id::text, 'SEM_DONO') from public.crm_leads where id = '${deal}';`),
  );
}

function howManyDeals(contact: string): number {
  return Number(
    lastLine(
      sql(`select count(*) from public.crm_leads where organization_id = '${ORG}' and contact_id = '${contact}';`),
    ),
  );
}


function howManySees(user: string, deal: string): number {
  return Number(
    lastLine(
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
        select count(*) from public.crm_leads where id = '${deal}';
      `),
    ),
  );
}

function assign(p: {
  como: string | null;
  organizacao?: string;
  conversa: string;
  para: string | null;
  motivo?: string;
  esperado?: string | null;
  trava?: boolean;
  soSemDono?: boolean;
}): void {
  const args = [
    `'${p.organizacao ?? ORG}'`,
    `'${p.conversa}'`,
    p.para ? `'${p.para}'` : "null",
    `'${p.motivo ?? "transfer"}'`,
    p.esperado === undefined || p.esperado === null ? "null" : `'${p.esperado}'`,
    p.trava ? "true" : "false",
  ];


  if (p.soSemDono !== undefined) args.push("null", p.soSemDono ? "true" : "false");

  const session =
    p.como === null
      ? "set role service_role;"
      : `set role authenticated;\n select set_config('request.jwt.claims', '{"sub":"${p.como}"}', false);`;
  sql(`${session}
    select public.fn_conversation_assign(${args.join(", ")});`);
}

function eventsOfAssignment(deal: string): number {
  return Number(
    lastLine(
      sql(`select count(*) from public.event_log
            where organization_id = '${ORG}' and event_type = 'lead.assigned'
              and payload ->> 'lead_id' = '${deal}';`),
    ),
  );
}

function conversationNew(id: string, contact: string, owner: string | null, session: string = SESSION): void {
  sql(`
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at)
    values ('${id}', '${ORG}', '${contact}', '${session}', '${owner ? "claimed" : "open"}',
            ${owner ? `'${owner}'` : "null"}, ${owner ? "now()" : "null"});
  `);
}

function dealNew(p: {
  id: string;
  contato: string;
  dono: string | null;
  status?: string;
  motivoDaPerda?: string;
  organizacao?: string;
  pipeline?: string;
  etapa?: string;
}): void {
  const status = p.status ?? "open";
  sql(`
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, contact_id, status, lost_reason,
       closed_at, owner_user_id, owner_kind)
    values ('${p.id}', '${p.organizacao ?? ORG}', '${p.pipeline ?? PIPELINE}', '${p.etapa ?? STAGE}',
            'Negócio do caso', '${p.contato}', '${status}',
            ${p.motivoDaPerda ? `'${p.motivoDaPerda}'` : "null"},
            ${status === "open" ? "null" : "now()"},
            ${p.dono ? `'${p.dono}'` : "null"}, ${p.dono ? "'user'" : "null"});
  `);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${A}', 'acompanha-a@invariant.test'),
      ('${B}', 'acompanha-b@invariant.test'),
      ('${C}', 'acompanha-c@invariant.test'),
      ('${MANAGER}', 'acompanha-gestor@invariant.test'),
      ('${OUT}', 'acompanha-fora@invariant.test')
    on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG}', 'acompanha-o-dono-inv', 'Acompanha Invariant Org', 'Acompanha Inv',
       '{"visibility_mode":"own_and_unassigned"}'::jsonb),
      ('${OTHER_ORG}', 'acompanha-o-dono-outra', 'Acompanha Outra Org', 'Acompanha Outra',
       '{"visibility_mode":"own_and_unassigned"}'::jsonb)
    on conflict (id) do nothing;

    update public.organizations
       set settings = coalesce(settings, '{}'::jsonb) || '{"visibility_mode":"own_and_unassigned"}'::jsonb
     where id in ('${ORG}', '${OTHER_ORG}');

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${A}', '${ORG}', 'agent', now()),
      ('${B}', '${ORG}', 'agent', now()),
      ('${C}', '${ORG}', 'agent', now()),
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${OUT}', '${OTHER_ORG}', 'agent', now())
    on conflict (user_id, organization_id) do update
      set role = excluded.role, revoked_at = null, accepted_at = now();

    do $org$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'acompanha-o-dono-inv', '\\x00'::bytea);
    exception when unique_violation then null; end $org$;

    do $org$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONOTHER}', '${OTHER_ORG}', 'acompanha-o-dono-outra', '\\x00'::bytea);
    exception when unique_violation then null; end $org$;

    insert into public.crm_pipelines (id, organization_id, name, slug) values
      ('${PIPELINE}', '${ORG}', 'Acompanha Invariant', 'acompanha-o-dono-inv'),
      ('${PIPELINEOTHER}', '${OTHER_ORG}', 'Acompanha Outra', 'acompanha-o-dono-outra')
    on conflict (id) do nothing;

    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ('${STAGE}', '${ORG}', '${PIPELINE}', 'Novo', 'novo-acompanha', 1000),
      ('${STAGEOTHER}', '${OTHER_ORG}', '${PIPELINEOTHER}', 'Novo', 'novo-acompanha-outra', 1000)
    on conflict (id) do nothing;

    insert into public.contacts (id, organization_id, display_name) values
      ('${CT.atendenteTransfere}', '${ORG}', 'Contato Atendente Transfere'),
      ('${CT.foraDaTela}', '${ORG}', 'Contato Fora Da Tela'),
      ('${CT.assumir}', '${ORG}', 'Contato Assumir'),
      ('${CT.semNegocio}', '${ORG}', 'Contato Sem Negocio'),
      ('${CT.ganho}', '${ORG}', 'Contato Ganho'),
      ('${CT.perdido}', '${ORG}', 'Contato Perdido'),
      ('${CT.iniciarComDono}', '${ORG}', 'Contato Iniciar Com Dono'),
      ('${CT.iniciarLivre}', '${ORG}', 'Contato Iniciar Livre'),
      ('${CT.escada}', '${ORG}', 'Contato Escada'),
      ('${CT.cardInvisivel}', '${ORG}', 'Contato Card Invisivel'),
      ('${CT.doisAbertos}', '${ORG}', 'Contato Dois Abertos'),
      ('${CT.outraOrganizacao}', '${OTHER_ORG}', 'Contato Outra Organizacao'),
      ('${CT.gestorTransfere}', '${ORG}', 'Contato Gestor Transfere'),
      ('${CT.filaComDono}', '${ORG}', 'Contato Fila Com Dono'),
      ('${CT.filaLivre}', '${ORG}', 'Contato Fila Livre'),
      ('${CT.transfereSemDono}', '${ORG}', 'Contato Transfere Sem Dono'),
      ('${CT.continua}', '${ORG}', 'Contato Continua'),
      ('${CT.daIa}', '${ORG}', 'Contato Da IA'),
      ('${CT.carteira}', '${ORG}', 'Contato Carteira'),
      ('${CT.passagem}', '${ORG}', 'Contato Passagem'),
      ('${CT.passagemLivre}', '${ORG}', 'Contato Passagem Livre'),
      ('${CT.conversaDoColega}', '${ORG}', 'Contato Conversa Do Colega')
    on conflict (id) do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt) values
      ('${AGENT_IA}', '${ORG}', 'Agente Acompanha O Dono Inv', 'invariante')
    on conflict (id) do nothing;

    insert into public.channel_sessions
      (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status)
    values
      ('${SESSIONDEA}', '${ORG}', 'waha', 'acompanha-o-dono-numero-a', '\\x00'::bytea, 'WORKING'),
      ('${SESSIONDEB}', '${ORG}', 'waha', 'acompanha-o-dono-numero-b', '\\x00'::bytea, 'WORKING')
    on conflict (id) do update set status = 'WORKING', archived_at = null, metadata = '{}'::jsonb;

    insert into public.channel_routing_policies (id, organization_id, channel_session_id) values
      ('${POLICY_OF}', '${ORG}', '${SESSIONDEA}'),
      ('${POLICY_OF_B}', '${ORG}', '${SESSIONDEB}')
    on conflict (id) do nothing;

    insert into public.channel_routing_responsibles (organization_id, policy_id, user_id) values
      ('${ORG}', '${POLICY_OF}', '${A}'),
      ('${ORG}', '${POLICY_OF_B}', '${B}')
    on conflict do nothing;
  `);


  conversationNew(CONV.atendenteTransfere, CT.atendenteTransfere, A);
  dealNew({ id: NEG.atendenteTransfere, contato: CT.atendenteTransfere, dono: A });


  conversationNew(CONV.foraDaTela, CT.foraDaTela, A);
  dealNew({ id: NEG.foraDaTela, contato: CT.foraDaTela, dono: A });


  conversationNew(CONV.assumir, CT.assumir, null);
  dealNew({ id: NEG.assumir, contato: CT.assumir, dono: A });


  conversationNew(CONV.semNegocio, CT.semNegocio, A);


  conversationNew(CONV.ganho, CT.ganho, A);
  dealNew({ id: NEG.ganho, contato: CT.ganho, dono: A, status: "won" });
  conversationNew(CONV.perdido, CT.perdido, A);
  dealNew({
    id: NEG.perdido,
    contato: CT.perdido,
    dono: A,
    status: "lost",
    motivoDaPerda: "requested_by_customer",
  });


  conversationNew(CONV.iniciarComDono, CT.iniciarComDono, null);
  dealNew({ id: NEG.presoNoDono, contato: CT.iniciarComDono, dono: A });
  conversationNew(CONV.iniciarLivre, CT.iniciarLivre, null);
  dealNew({ id: NEG.livre, contato: CT.iniciarLivre, dono: null });


  conversationNew(CONV.cardInvisivel, CT.cardInvisivel, A);
  dealNew({ id: NEG.doColega, contato: CT.cardInvisivel, dono: C });


  conversationNew(CONV.doisAbertos, CT.doisAbertos, A);
  dealNew({ id: NEG.doisAbertosA, contato: CT.doisAbertos, dono: A });
  dealNew({ id: NEG.doisAbertosB, contato: CT.doisAbertos, dono: null });


  sql(`
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at)
    values ('${CONV.outraOrganizacao}', '${OTHER_ORG}', '${CT.outraOrganizacao}', '${SESSIONOTHER}',
            'claimed', '${OUT}', now());

    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, contact_id, status, owner_user_id, owner_kind)
    values ('${NEG.outraOrganizacao}', '${OTHER_ORG}', '${PIPELINEOTHER}', '${STAGEOTHER}',
            'Negócio da outra organização', '${CT.outraOrganizacao}', 'open', '${OUT}', 'user');
  `);


  conversationNew(CONV.gestorTransfere, CT.gestorTransfere, A);
  dealNew({ id: NEG.gestorTransfere, contato: CT.gestorTransfere, dono: A });


  conversationNew(CONV.filaComDono, CT.filaComDono, null);
  dealNew({ id: NEG.filaComDono, contato: CT.filaComDono, dono: A });
  conversationNew(CONV.filaLivre, CT.filaLivre, null);
  dealNew({ id: NEG.filaLivre, contato: CT.filaLivre, dono: null });


  conversationNew(CONV.transfereSemDono, CT.transfereSemDono, null);
  dealNew({ id: NEG.transfereSemDono, contato: CT.transfereSemDono, dono: C });



  conversationNew(CONV.continuaNoNumeroDeA, CT.continua, null, SESSIONDEA);
  conversationNew(CONV.continuaNoNumeroDeB, CT.continua, null, SESSIONDEB);
  sql(`update public.conversations set bot_silenced_until = now() + interval '1 day'
        where id = '${CONV.continuaNoNumeroDeB}';`);
  dealNew({ id: NEG.continua, contato: CT.continua, dono: A });


  conversationNew(CONV.daIa, CT.daIa, null);
  sql(`
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, contact_id, status, owner_agent_id, owner_kind)
    values ('${NEG.daIa}', '${ORG}', '${PIPELINE}', '${STAGE}', 'Negócio da IA', '${CT.daIa}', 'open',
            '${AGENT_IA}', 'ai');
  `);



  conversationNew(CONV.carteira, CT.carteira, A);
  dealNew({ id: NEG.carteira, contato: CT.carteira, dono: A });
  sql(`set role service_role;
    select public.fn_definir_carteira_do_cliente('${ORG}', null, '${CT.carteira}', '${A}', 'automacao');`);


  conversationNew(CONV.passagem, CT.passagem, B);
  dealNew({ id: NEG.passagem, contato: CT.passagem, dono: B });


  conversationNew(CONV.passagemLivre, CT.passagemLivre, B);
  dealNew({ id: NEG.passagemLivre, contato: CT.passagemLivre, dono: null });


  conversationNew(CONV.escada, CT.escada, A);
  dealNew({ id: NEG.escada, contato: CT.escada, dono: A });


  conversationNew(CONV.conversaDoColega, CT.conversaDoColega, B);
  dealNew({ id: NEG.conversaDoColega, contato: CT.conversaDoColega, dono: A });
});

afterAll(() => {
  sql(`
    delete from public.event_log where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.conversation_assignment_events where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.conversations where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.crm_leads where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.ai_agents where organization_id = '${ORG}';
    delete from public.channel_routing_responsibles where organization_id = '${ORG}';
    delete from public.channel_routing_policies where organization_id = '${ORG}';
    delete from public.channel_sessions where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.crm_stages where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.crm_pipelines where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.contacts where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.user_organizations where organization_id in ('${ORG}', '${OTHER_ORG}');
    delete from public.organizations where id in ('${ORG}', '${OTHER_ORG}');
    delete from auth.users where id in ('${A}', '${B}', '${C}', '${MANAGER}', '${OUT}');
  `);
});

describe("#4019 — the open deal follows the owner of the conversation", () => {
  it("caminho 1: atendente transfere em own_and_unassigned — #4371/#4312: o DONO do card transfere e o card vai junto", () => {
    expect(ownerOfConversation(CONV.atendenteTransfere)).toBe(A);
    expect(ownerOfDeal(NEG.atendenteTransfere)).toBe(A);

    assign({ como: A, conversa: CONV.atendenteTransfere, para: B });

    const event = lastLine(
      sql(`select from_user_id::text || '>' || to_user_id::text
             from public.conversation_assignment_events
            where conversation_id = '${CONV.atendenteTransfere}' and reason = 'transfer'
            order by created_at desc limit 1;`),
    );
    expect(event).toBe(`${A}>${B}`);
    expect(ownerOfConversation(CONV.atendenteTransfere)).toBe(B);
    expect(ownerOfDeal(NEG.atendenteTransfere)).toBe(B);
  });

  it("#4371 control: being a CARD owner does not open a colleague's conversation", () => {
    expect(howManySees(A, NEG.conversaDoColega)).toBe(1);

    assign({ como: A, conversa: CONV.conversaDoColega, para: C });

    expect(ownerOfConversation(CONV.conversaDoColega)).toBe(B);
    expect(ownerOfDeal(NEG.conversaDoColega)).toBe(A);
  });

  it("path 1, manager: whoever can deliver the card transfers it and the card goes with it", () => {
    expect(ownerOfDeal(NEG.gestorTransfere)).toBe(A);

    assign({ como: MANAGER, conversa: CONV.gestorTransfere, para: B });

    expect(ownerOfConversation(CONV.gestorTransfere)).toBe(B);
    expect(ownerOfDeal(NEG.gestorTransfere)).toBe(B);
  });

  it("path 2: off-screen transfer (service role, like MCP) takes the card", () => {
    expect(ownerOfDeal(NEG.foraDaTela)).toBe(A);

    assign({ como: null, conversa: CONV.foraDaTela, para: B });

    expect(ownerOfConversation(CONV.foraDaTela)).toBe(B);
    expect(ownerOfDeal(NEG.foraDaTela)).toBe(B);
  });

  it("Path 3: Taking over from Inbox does not remove a colleague's card", () => {
    expect(ownerOfConversation(CONV.assumir)).toBe("SEM_DONO");
    expect(ownerOfDeal(NEG.assumir)).toBe(A);

    assign({ como: B, conversa: CONV.assumir, para: B, motivo: "claim", esperado: null, trava: true });

    expect(ownerOfConversation(CONV.assumir)).toBe(B);

    expect(ownerOfDeal(NEG.assumir)).toBe(A);
  });

  it("automatic queue (server, 'routing'): only fills card without owner, never takes from colleague", () => {
    assign({ como: null, conversa: CONV.filaComDono, para: B, motivo: "routing" });
    assign({ como: null, conversa: CONV.filaLivre, para: B, motivo: "routing" });

    expect(ownerOfConversation(CONV.filaComDono)).toBe(B);
    expect(ownerOfDeal(NEG.filaComDono)).toBe(A);
    expect(ownerOfConversation(CONV.filaLivre)).toBe(B);
    expect(ownerOfDeal(NEG.filaLivre)).toBe(B);


    assign({ como: null, conversa: CONV.daIa, para: B, motivo: "routing" });
    expect(ownerOfConversation(CONV.daIa)).toBe(B);
    expect(
      lastLine(sql(`select coalesce(owner_agent_id::text, 'SEM_DONO') || '|' || coalesce(owner_user_id::text, 'SEM_DONO')
                      from public.crm_leads where id = '${NEG.daIa}';`)),
    ).toBe(`${AGENT_IA}|SEM_DONO`);
  });

  it("the conversation that continues on the new owner's number does not take the card that the queue would not take", () => {
    assign({ como: null, conversa: CONV.continuaNoNumeroDeA, para: B, motivo: "routing" });


    expect(ownerOfConversation(CONV.continuaNoNumeroDeB)).toBe(B);
    expect(ownerOfConversation(CONV.continuaNoNumeroDeA)).toBe(B);

    expect(ownerOfDeal(NEG.continua)).toBe(A);
  });

  it("opposite side: contact without an open deal does not gain a created card", () => {
    assign({ como: A, conversa: CONV.semNegocio, para: B });

    expect(ownerOfConversation(CONV.semNegocio)).toBe(B);
    expect(howManyDeals(CT.semNegocio)).toBe(0);
  });

  it("opposite side (b): WON and LOST deals are not touched", () => {
    assign({ como: A, conversa: CONV.ganho, para: B });
    assign({ como: A, conversa: CONV.perdido, para: B });

    expect(ownerOfConversation(CONV.ganho)).toBe(B);
    expect(ownerOfConversation(CONV.perdido)).toBe(B);
    expect(ownerOfDeal(NEG.ganho)).toBe(A);
    expect(ownerOfDeal(NEG.perdido)).toBe(A);
    expect(lastLine(sql(`select status from public.crm_leads where id = '${NEG.ganho}';`))).toBe("won");
    expect(lastLine(sql(`select status from public.crm_leads where id = '${NEG.perdido}';`))).toBe("lost");
  });

  it("opposite side (d): Starting a conversation only fills the card WITHOUT the person responsible", () => {

    assign({ como: B, conversa: CONV.iniciarComDono, para: B, motivo: "claim", esperado: null, trava: true, soSemDono: true });
    expect(ownerOfConversation(CONV.iniciarComDono)).toBe(B);
    expect(ownerOfDeal(NEG.presoNoDono)).toBe(A);


    assign({ como: B, conversa: CONV.iniciarLivre, para: B, motivo: "claim", esperado: null, trava: true, soSemDono: true });
    expect(ownerOfConversation(CONV.iniciarLivre)).toBe(B);
    expect(ownerOfDeal(NEG.livre)).toBe(B);
  });

  it("opposite side (e): whoever receives it now sees the card; the third still doesn't see him", () => {

    expect(ownerOfDeal(NEG.gestorTransfere)).toBe(B);
    expect(howManySees(B, NEG.gestorTransfere)).toBe(1);
    expect(howManySees(C, NEG.gestorTransfere)).toBe(0);



    expect(howManySees(A, NEG.doColega)).toBe(0);
    assign({ como: A, conversa: CONV.cardInvisivel, para: B });

    expect(ownerOfConversation(CONV.cardInvisivel)).toBe(B);
    expect(ownerOfDeal(NEG.doColega)).toBe(C);


    expect(howManySees(A, NEG.transfereSemDono)).toBe(0);
    assign({ como: A, conversa: CONV.transfereSemDono, para: B });

    expect(ownerOfConversation(CONV.transfereSemDono)).toBe(B);
    expect(ownerOfDeal(NEG.transfereSemDono)).toBe(C);
  });

  it("opposite side (c): other organization is not touched", () => {
    expect(ownerOfDeal(NEG.outraOrganizacao)).toBe(OUT);

    assign({ como: null, organizacao: OTHER_ORG, conversa: CONV.atendenteTransfere, para: OUT });

    expect(ownerOfDeal(NEG.outraOrganizacao)).toBe(OUT);
    expect(ownerOfConversation(CONV.atendenteTransfere)).toBe(B);
    expect(
      Number(lastLine(sql(`select count(*) from public.conversation_assignment_events where organization_id = '${OTHER_ORG}';`))),
    ).toBe(0);
  });

  it("A→B→C: the card ends in C, alone, and without an additional lead.assigned", () => {
    assign({ como: null, conversa: CONV.escada, para: B });
    expect(ownerOfDeal(NEG.escada)).toBe(B);

    assign({ como: null, conversa: CONV.escada, para: C });
    expect(ownerOfDeal(NEG.escada)).toBe(C);
    expect(ownerOfConversation(CONV.escada)).toBe(C);
    expect(howManyDeals(CT.escada)).toBe(1);

    const events = eventsOfAssignment(NEG.escada);
    expect(events).toBe(2);


    assign({ como: null, conversa: CONV.escada, para: C });
    expect(eventsOfAssignment(NEG.escada)).toBe(events);
    expect(ownerOfDeal(NEG.escada)).toBe(C);
  });

  it("changing wallets passes the conversation and DOES NOT take the business that already has an owner (#2591)", () => {
    expect(ownerOfConversation(CONV.carteira)).toBe(A);

    sql(`set role service_role;
      select public.fn_definir_carteira_do_cliente('${ORG}', null, '${CT.carteira}', '${C}', 'automacao');`);

    expect(ownerOfConversation(CONV.carteira)).toBe(C);
    expect(ownerOfDeal(NEG.carteira)).toBe(A);
  });

  it("the passage of the contact's conversations DOES NOT take the business that already has an owner", () => {
    const movidas = lastLine(
      sql(`set role service_role;
        select public.fn_passar_conversas_do_contato('${ORG}', '${CT.passagem}', '${C}');`),
    );

    expect(movidas).toBe("1");
    expect(ownerOfConversation(CONV.passagem)).toBe(C);
    expect(ownerOfDeal(NEG.passagem)).toBe(B);
  });

  it("the passage of the contact's conversations fills the only open business without responsible", () => {
    expect(ownerOfDeal(NEG.passagemLivre)).toBe("SEM_DONO");

    sql(`set role service_role;
      select public.fn_passar_conversas_do_contato('${ORG}', '${CT.passagemLivre}', '${C}');`);

    expect(ownerOfConversation(CONV.passagemLivre)).toBe(C);
    expect(ownerOfDeal(NEG.passagemLivre)).toBe(C);
  });

  it("path 4 (product decision): with TWO deals open, nothing is touched", () => {
    assign({ como: A, conversa: CONV.doisAbertos, para: B });

    expect(ownerOfConversation(CONV.doisAbertos)).toBe(B);
    expect(ownerOfDeal(NEG.doisAbertosA)).toBe(A);
    expect(ownerOfDeal(NEG.doisAbertosB)).toBe("SEM_DONO");
  });
});
