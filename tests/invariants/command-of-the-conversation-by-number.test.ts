import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { conversationControl, type ControlFacts } from "@/lib/inbox/command-of-the-conversation";

import { lastLine, sql } from "./gov-helpers";

const P = "40124012";
const ORG = `${P}-0000-4000-8000-000000000001`;
const OWNER = `${P}-1111-4000-8000-000000000001`;
const AGENT = `${P}-aaaa-4000-8000-000000000001`;
const AGENT_PAUSED = `${P}-aaaa-4000-8000-000000000002`;
const AGENT_PRE = `${P}-aaaa-4000-8000-000000000003`;
const VERSION = `${P}-bbbb-4000-8000-000000000001`;
const VERSIONPAUSADO = `${P}-bbbb-4000-8000-000000000002`;
const VERSIONPRE = `${P}-bbbb-4000-8000-000000000003`;
const ROUTER = `${P}-cccc-4000-8000-000000000001`;


const SESSIONCOMAGENTE = `${P}-2222-4000-8000-000000000001`;
const SESSIONWITHOUTAGENTE = `${P}-2222-4000-8000-000000000002`;
const SESSIONPREGOLIVE = `${P}-2222-4000-8000-000000000003`;
const SESSIONPAUSADO = `${P}-2222-4000-8000-000000000004`;
const SESSIONROUTER = `${P}-2222-4000-8000-000000000005`;

const CONTACTIA = `${P}-3333-4000-8000-000000000001`;
const CONTACTWITHOUTAGENTE = `${P}-3333-4000-8000-000000000002`;
const CONTACTPREGOLIVE = `${P}-3333-4000-8000-000000000003`;
const CONTACTNALISTA = `${P}-3333-4000-8000-000000000004`;
const CONTACTPAUSADO = `${P}-3333-4000-8000-000000000005`;
const CONTACTROUTER = `${P}-3333-4000-8000-000000000006`;
const CONTACTCOMDONO = `${P}-3333-4000-8000-000000000007`;
const CONTACTCALADO = `${P}-3333-4000-8000-000000000008`;

const CONVERSATIONIA = `${P}-4444-4000-8000-000000000001`;
const CONVERSATIONWITHOUTAGENTE = `${P}-4444-4000-8000-000000000002`;
const CONVERSATIONPREGOLIVE = `${P}-4444-4000-8000-000000000003`;
const CONVERSATIONNALISTA = `${P}-4444-4000-8000-000000000004`;
const CONVERSATIONPAUSADO = `${P}-4444-4000-8000-000000000005`;
const CONVERSATIONROUTER = `${P}-4444-4000-8000-000000000006`;
const CONVERSATIONCOMDONO = `${P}-4444-4000-8000-000000000007`;
const CONVERSATIONCALADA = `${P}-4444-4000-8000-000000000008`;

const PHONE_WITH_NONO = "+5511987654321";
const TELEFONEWITHOUTNONO = "+551187654321";

const PR_GO_LIVE_EMPTY =
  '{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live","ai_test_phone_numbers":[]}';
const PR_GO_LIVE_WITH_LIST = `{"ai_gate":"allowlist","ai_gate_mode":"pre_go_live","ai_test_phone_numbers":["${PHONE_WITH_NONO}"]}`;
const GATE_OPEN = '{"ai_gate":"open"}';

function commandOfConversationInDatabase(conversation: string): string {
  return lastLine(
    sql(
      `select public.comando_da_conversa(c) from public.conversations c where c.id = '${conversation}';`,
    ),
  );
}

function factOfDatabase(conversation: string): string {
  return lastLine(
    sql(
      `select public.automatico_da_conversa(c)::text from public.conversations c where c.id = '${conversation}';`,
    ),
  );
}


function commandOfTs(conversation: string, fact: string): string {
  const row = lastLine(
    sql(`select status || '|' || coalesce(assigned_to_user_id::text, '') || '|' || coalesce(bot_silenced_until::text, '')
           from public.conversations where id = '${conversation}';`),
  );
  const [status, owner, silence] = row.split("|");
  const facts: ControlFacts = {
    status: status!,
    assigned_to_user_id: owner === "" ? null : owner!,
    bot_silenced_until: silence === "" ? null : silence!,
    is_group: false,
    automaticoDaConversa: fact === "true",
  };
  return conversationControl(facts, new Date()).comando.quem;
}

function ownerOfConversation(conversation: string): string {
  return lastLine(
    sql(
      `select coalesce(assigned_to_user_id::text, 'NULL') from public.conversations where id = '${conversation}';`,
    ),
  );
}

function movePortfolio(contact: string): void {
  sql(`
    set role service_role;
    select public.fn_definir_carteira_do_cliente('${ORG}', null, '${contact}', '${OWNER}', 'automacao');
  `);
}

describe("conversation command asks for NUMBER (#4012)", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values
        ('${OWNER}', 'comando-numero-dono@invariant.test')
      on conflict (id) do nothing;

      insert into public.organizations (id, slug, legal_name, display_name) values
        ('${ORG}', 'comando-numero-inv', 'Comando Numero Inv Org', 'Comando Numero')
      on conflict (id) do nothing;

      insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
        ('${OWNER}', '${ORG}', 'agent', now())
      on conflict (user_id, organization_id) do nothing;
      update public.user_organizations
         set role = 'agent', revoked_at = null
       where organization_id = '${ORG}' and user_id = '${OWNER}';

      insert into public.channel_sessions
        (id, organization_id, provider, waha_session_name, webhook_secret_encrypted, status, display_name, metadata)
      values
        ('${SESSIONCOMAGENTE}', '${ORG}', 'waha', 'comando-numero-1', '\\x00'::bytea, 'WORKING', 'Com agente', '${GATE_OPEN}'::jsonb),
        ('${SESSIONWITHOUTAGENTE}', '${ORG}', 'waha', 'comando-numero-2', '\\x00'::bytea, 'WORKING', 'Sem agente', '${GATE_OPEN}'::jsonb),
        ('${SESSIONPREGOLIVE}', '${ORG}', 'waha', 'comando-numero-3', '\\x00'::bytea, 'WORKING', 'Pre go live', '${PR_GO_LIVE_EMPTY}'::jsonb),
        ('${SESSIONPAUSADO}', '${ORG}', 'waha', 'comando-numero-4', '\\x00'::bytea, 'WORKING', 'Agente pausado', '${GATE_OPEN}'::jsonb),
        ('${SESSIONROUTER}', '${ORG}', 'waha', 'comando-numero-5', '\\x00'::bytea, 'WORKING', 'Roteador', '${GATE_OPEN}'::jsonb)
      on conflict (id) do nothing;

      insert into public.contacts (id, organization_id, display_name, phone_number) values
        ('${CONTACTIA}', '${ORG}', 'Contato IA', '+5511911110001'),
        ('${CONTACTWITHOUTAGENTE}', '${ORG}', 'Contato outro numero', '+5511911110002'),
        ('${CONTACTPREGOLIVE}', '${ORG}', 'Contato pre go live', '+5511911110003'),
        ('${CONTACTNALISTA}', '${ORG}', 'Contato na lista', '${TELEFONEWITHOUTNONO}'),
        ('${CONTACTPAUSADO}', '${ORG}', 'Contato pausado', '+5511911110005'),
        ('${CONTACTROUTER}', '${ORG}', 'Contato roteador', '+5511911110006'),
        ('${CONTACTCOMDONO}', '${ORG}', 'Contato com dono', '+5511911110007'),
        ('${CONTACTCALADO}', '${ORG}', 'Contato calado', '+5511911110008')
      on conflict (id) do nothing;

      insert into public.ai_agents (id, organization_id, name, system_prompt) values
        ('${AGENT}', '${ORG}', 'Agente do numero 1', 'x'),
        ('${AGENT_PAUSED}', '${ORG}', 'Agente do numero 4', 'x'),
        ('${AGENT_PRE}', '${ORG}', 'Agente do pre go live', 'x')
      on conflict (id) do nothing;
      insert into public.ai_agent_versions
        (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
      values
        ('${VERSION}', '${ORG}', '${AGENT}', 1, 'x', 'anthropic', 'm', '${SESSIONCOMAGENTE}', 'published'),
        ('${VERSIONPAUSADO}', '${ORG}', '${AGENT_PAUSED}', 1, 'x', 'anthropic', 'm', '${SESSIONPAUSADO}', 'published'),
        ('${VERSIONPRE}', '${ORG}', '${AGENT_PRE}', 1, 'x', 'anthropic', 'm', '${SESSIONPREGOLIVE}', 'published')
      on conflict (id) do nothing;
      update public.ai_agents set published_version_id = '${VERSION}' where id = '${AGENT}';
      update public.ai_agents set published_version_id = '${VERSIONPRE}' where id = '${AGENT_PRE}';
      update public.ai_agents set published_version_id = '${VERSIONPAUSADO}', paused_at = now() where id = '${AGENT_PAUSED}';

      -- O roteador do número 5 não tem agente publicado NA sessão: quem atende
      -- é o membro publicado, e é essa a régua que o dreno aplica.
      insert into public.ai_routers (id, organization_id, channel_session_id, name, is_active)
      values ('${ROUTER}', '${ORG}', '${SESSIONROUTER}', 'Roteador do numero 5', true)
      on conflict (id) do nothing;
      insert into public.ai_router_members (router_id, agent_id, organization_id, intent_name, intent_description)
      values ('${ROUTER}', '${AGENT}', '${ORG}', 'vendas', 'Cliente quer comprar')
      on conflict do nothing;

      delete from public.conversations where organization_id = '${ORG}';
      insert into public.conversations
        (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, bot_silenced_until)
      values
        ('${CONVERSATIONIA}',          '${ORG}', '${CONTACTIA}',          '${SESSIONCOMAGENTE}',   'open', null,    null),
        ('${CONVERSATIONWITHOUTAGENTE}',  '${ORG}', '${CONTACTWITHOUTAGENTE}',  '${SESSIONWITHOUTAGENTE}',   'open', null,    null),
        ('${CONVERSATIONPREGOLIVE}', '${ORG}', '${CONTACTPREGOLIVE}', '${SESSIONPREGOLIVE}',  'open', null,    null),
        ('${CONVERSATIONNALISTA}',    '${ORG}', '${CONTACTNALISTA}',    '${SESSIONPREGOLIVE}',  'open', null,    null),
        ('${CONVERSATIONPAUSADO}',     '${ORG}', '${CONTACTPAUSADO}',     '${SESSIONPAUSADO}',      'open', null,    null),
        ('${CONVERSATIONROUTER}',    '${ORG}', '${CONTACTROUTER}',    '${SESSIONROUTER}',     'open', null,    null),
        ('${CONVERSATIONCOMDONO}',    '${ORG}', '${CONTACTCOMDONO}',    '${SESSIONCOMAGENTE}',   'open', '${OWNER}', null),
        ('${CONVERSATIONCALADA}',      '${ORG}', '${CONTACTCALADO}',      '${SESSIONCOMAGENTE}',   'open', null,    'infinity');
    `);



  });

  afterAll(() => {
    sql(`
      delete from public.conversations where organization_id = '${ORG}';
      delete from public.ai_router_members where organization_id = '${ORG}';
      delete from public.ai_routers where organization_id = '${ORG}';
      update public.ai_agents set published_version_id = null where organization_id = '${ORG}';
      delete from public.ai_agent_versions where organization_id = '${ORG}';
      delete from public.ai_agents where organization_id = '${ORG}';
      delete from public.contacts where organization_id = '${ORG}';
      delete from public.channel_sessions where organization_id = '${ORG}';
      delete from public.user_organizations where organization_id = '${ORG}';
      delete from public.organizations where id = '${ORG}';
      delete from auth.users where id = '${OWNER}';
    `);
  });

  it("agent published in the number: it remains 'automatic', and the fact is true", () => {
    expect(commandOfConversationInDatabase(CONVERSATIONIA)).toBe("automatico");
    expect(factOfDatabase(CONVERSATIONIA)).toBe("true");
  });

  it("⭐ agent published in ANOTHER issue: 'waiting' — Fila shows and wallet takes", () => {
    expect(commandOfConversationInDatabase(CONVERSATIONWITHOUTAGENTE)).toBe("aguardando");
    expect(factOfDatabase(CONVERSATIONWITHOUTAGENTE)).toBe("false");
  });

  it("⭐ pre-go-live channel with empty list: 'waiting'", () => {
    expect(commandOfConversationInDatabase(CONVERSATIONPREGOLIVE)).toBe("aguardando");
    expect(factOfDatabase(CONVERSATIONPREGOLIVE)).toBe("false");
  });

  it("⭐ pre-go-live, contact on the list by the NINTH DIGIT (spellings changed): 'automatic'", () => {
    sql(
      `update public.channel_sessions set metadata = '${PR_GO_LIVE_WITH_LIST}'::jsonb where id = '${SESSIONPREGOLIVE}';`,
    );
    try {
      expect(commandOfConversationInDatabase(CONVERSATIONNALISTA)).toBe("automatico");
      expect(factOfDatabase(CONVERSATIONNALISTA)).toBe("true");

      expect(commandOfConversationInDatabase(CONVERSATIONPREGOLIVE)).toBe("aguardando");
    } finally {
      sql(
        `update public.channel_sessions set metadata = '${PR_GO_LIVE_EMPTY}'::jsonb where id = '${SESSIONPREGOLIVE}';`,
      );
    }
  });

  it("⭐ agent paused by screen: 'waiting' — paused does not respond", () => {
    expect(commandOfConversationInDatabase(CONVERSATIONPAUSADO)).toBe("aguardando");
    expect(factOfDatabase(CONVERSATIONPAUSADO)).toBe("false");
  });

  it("active router with member published at number: 'automatic'", () => {


    expect(commandOfConversationInDatabase(CONVERSATIONROUTER)).toBe("automatico");
    expect(factOfDatabase(CONVERSATIONROUTER)).toBe("true");
  });

  it("states that were already right do not change: owner and silence", () => {
    expect(commandOfConversationInDatabase(CONVERSATIONCOMDONO)).toBe("humano");
    expect(commandOfConversationInDatabase(CONVERSATIONCALADA)).toBe("aguardando");

    expect(factOfDatabase(CONVERSATIONCALADA)).toBe("true");
  });

  it("⭐ TypeScript responds the SAME as the bank in all cases", () => {
    const cases = [
      CONVERSATIONIA,
      CONVERSATIONWITHOUTAGENTE,
      CONVERSATIONPREGOLIVE,
      CONVERSATIONPAUSADO,
      CONVERSATIONROUTER,
      CONVERSATIONCOMDONO,
      CONVERSATIONCALADA,
    ];
    const matrix = cases.map((conversation) => {
      const fact = factOfDatabase(conversation);
      const database = commandOfConversationInDatabase(conversation);
      const ts = commandOfTs(conversation, fact);
      return `${conversation.slice(-3)} banco=${database} ts=${ts} fato=${fact}`;
    });
    console.log(`[4012] espelho banco×TS: ${JSON.stringify(matrix)}`);
    for (const conversation of cases) {
      const fact = factOfDatabase(conversation);
      expect(commandOfTs(conversation, fact)).toBe(commandOfConversationInDatabase(conversation));
    }
  });

  it("⭐ the wallet takes the conversation downgraded and leaves the one with the AI (Doc 237, 3-B)", () => {
    movePortfolio(CONTACTWITHOUTAGENTE);
    expect(ownerOfConversation(CONVERSATIONWITHOUTAGENTE)).toBe(OWNER);

    movePortfolio(CONTACTIA);
    expect(ownerOfConversation(CONVERSATIONIA)).toBe("NULL");
  });
});
