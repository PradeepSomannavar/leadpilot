import { describe, expect, it } from "vitest";

import { isAgentServing, type AgentFacts } from "@/lib/ai/agents/in-air";
import { conversationControl, queueControls } from "@/lib/inbox/command-of-the-conversation";

import { lastLine, sql } from "./gov-helpers";


type StateOfAgent = "sem_agente" | "pre_go_live" | "publicado" | "pausado" | "arquivado";

const CASES: readonly {
  caso: StateOfAgent;

  agente: { publicado: boolean; pausado: boolean; arquivado: boolean } | null;

  atende: boolean;
}[] = [

  { caso: "sem_agente", agente: null, atende: false },

  { caso: "pre_go_live", agente: { publicado: false, pausado: false, arquivado: false }, atende: false },

  { caso: "publicado", agente: { publicado: true, pausado: false, arquivado: false }, atende: true },

  { caso: "pausado", agente: { publicado: true, pausado: true, arquivado: false }, atende: false },
  { caso: "arquivado", agente: { publicado: true, pausado: false, arquivado: true }, atende: false },
];

function ids(caseItem: StateOfAgent) {
  const n = String(CASES.findIndex((c) => c.caso === caseItem) + 1).padStart(2, "0");
  const suffix = (prefix: string) => `aaaaaaaa-0000-4000-8000-${prefix}${n}`;
  return {
    org: suffix("00000000a1"),
    sessao: suffix("00000000a2"),
    contato: suffix("00000000a3"),
    contatoTravado: suffix("00000000a4"),
    contatoComDono: suffix("00000000c1"),
    contatoGrupo: suffix("00000000c2"),
    contatoEncerrada: suffix("00000000c3"),
    conversaLivre: suffix("00000000a5"),
    conversaComDono: suffix("00000000a6"),
    conversaTravada: suffix("00000000a7"),
    conversaGrupo: suffix("00000000a8"),
    conversaEncerrada: suffix("00000000a9"),
    agente: suffix("00000000b1"),
    versao: suffix("00000000b2"),
    gerente: suffix("00000000b3"),
    vendedor: suffix("00000000b4"),
  };
}


function seed(caseItem: (typeof CASES)[number]): void {
  const i = ids(caseItem.caso);
  const a = caseItem.agente;
  sql(`
    delete from conversations where organization_id = '${i.org}';
    delete from contacts where organization_id = '${i.org}';
    -- Versão antes de agente (a FK vai de versão para agente), e as duas antes da
    -- sessão: semear() é chamada mais de uma vez no arquivo e precisa ser
    -- idempotente — um bloco que herda o estado de outro mede o bloco anterior.
    delete from ai_agent_versions where organization_id = '${i.org}';
    delete from ai_agents where organization_id = '${i.org}';
    delete from channel_sessions where organization_id = '${i.org}';
    delete from user_organizations where organization_id = '${i.org}';
    delete from organizations where id = '${i.org}';

    insert into auth.users (id, email) values
      ('${i.gerente}', 'gerente-${caseItem.caso}-4012@invariant.test'),
      ('${i.vendedor}', 'vendedor-${caseItem.caso}-4012@invariant.test')
      on conflict (id) do nothing;

    insert into organizations (id, slug, legal_name, display_name)
      values ('${i.org}', 'comando-agente-${caseItem.caso}-4012', 'Comando LTDA', 'Comando');
    insert into user_organizations (user_id, organization_id, role, accepted_at) values
      ('${i.gerente}', '${i.org}', 'manager', now()),
      ('${i.vendedor}', '${i.org}', 'agent', now());
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
      values ('${i.sessao}', '${i.org}', '\\x00', 'comando-${caseItem.caso}-4012');

    -- UM contato por conversa: uniq_conversations_1to1_per_contact_session é
    -- 1:1 por (organização, contato, sessão) e duas conversas no mesmo par são
    -- recusadas pelo banco — a matriz precisa de contatos distintos, não de um só.
    insert into contacts (id, organization_id, force_human, is_blocked) values
      ('${i.contato}',          '${i.org}', false, false),
      ('${i.contatoTravado}',   '${i.org}', true,  false),
      ('${i.contatoComDono}',   '${i.org}', false, false),
      ('${i.contatoGrupo}',     '${i.org}', false, false),
      ('${i.contatoEncerrada}', '${i.org}', false, false);

    insert into conversations (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, is_group, group_chat_id) values
      ('${i.conversaLivre}',    '${i.org}', '${i.contato}',          '${i.sessao}', 'open',   null,            false, null),
      ('${i.conversaComDono}',  '${i.org}', '${i.contatoComDono}',   '${i.sessao}', 'open',   '${i.vendedor}', false, null),
      ('${i.conversaGrupo}',    '${i.org}', '${i.contatoGrupo}',     '${i.sessao}', 'open',   null,            true,  'grupo-${caseItem.caso}@g.us'),
      ('${i.conversaTravada}',  '${i.org}', '${i.contatoTravado}',   '${i.sessao}', 'open',   null,            false, null),
      ('${i.conversaEncerrada}','${i.org}', '${i.contatoEncerrada}', '${i.sessao}', 'closed', null,            false, null);
  `);

  if (a === null) return;

  sql(`
    insert into ai_agents (id, organization_id, name, system_prompt, paused_at, archived_at)
      values ('${i.agente}', '${i.org}', 'Agente ${caseItem.caso}', 'prompt',
              ${a.pausado ? "now()" : "null"},
              ${a.arquivado ? "now()" : "null"});
    insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, published_at)
      values ('${i.versao}', '${i.org}', '${i.agente}', 1, 'prompt', 'anthropic', 'claude-sonnet-4-6', '${i.sessao}', 'published', now());
    ${a.publicado ? `update ai_agents set published_version_id = '${i.versao}' where id = '${i.agente}';` : ""}
  `);
}

function automaticOfOrg(caseItem: StateOfAgent): boolean {
  const i = ids(caseItem);
  const raw = lastLine(
    sql(`select coalesce(json_agg(json_build_object(
             'kind', kind, 'is_active', is_active, 'paused_at', paused_at,
             'published_version_id', published_version_id, 'archived_at', archived_at)), '[]')::text
           from ai_agents where organization_id = '${i.org}' and archived_at is null`),
  );
  return (JSON.parse(raw) as AgentFacts[]).some(isAgentServing);
}


function commandOfDatabase(idConversation: string): string {
  return lastLine(sql(`select public.comando_da_conversa(c) from conversations c where c.id = '${idConversation}'`));
}


function commandOfTs(caseItem: StateOfAgent, fact: { dono: boolean; travado: boolean; grupo: boolean; encerrada: boolean }): string {
  return conversationControl(
    {
      status: fact.encerrada ? "closed" : "open",
      assigned_to_user_id: fact.dono ? ids(caseItem).vendedor : null,
      bot_silenced_until: null,
      force_human: fact.travado,
      is_blocked: false,
      is_group: fact.grupo,
      automaticoDaOrg: automaticOfOrg(caseItem),
    },
    new Date(),
  ).comando.quem;
}

describe("conversation command × agentless organization on air (#4012)", () => {
  for (const c of CASES) seed(c);

  it("A — literal RED: same conversation, bank command × TS command", () => {

    const i = ids("sem_agente");
    const ofDatabase = commandOfDatabase(i.conversaLivre);
    const ofTs = commandOfTs("sem_agente", { dono: false, travado: false, grupo: false, encerrada: false });
    // eslint-disable-next-line no-console
    console.log(`[4012] org SEM agente, conversa sem dono e sem trava — SQL=${ofDatabase} TS=${ofTs}`);
    expect(ofTs, "o lado do TS é o oráculo: org sem agente não tem `automatico`").toBe("ninguem");
    expect(ofDatabase, `SQL=${ofDatabase} TS=${ofTs} — as duas réguas têm de dizer o mesmo`).toBe(ofTs);
  });

  it("B — ORGANIZATION Ruler (SQL) agrees with `agenteAtende` in all five states", () => {
    const divergentes: string[] = [];
    for (const c of CASES) {
      const ofDatabase = lastLine(
        sql(`select public.fn_org_tem_automatico('${ids(c.caso).org}')::text`),
      );
      const ofTs = automaticOfOrg(c.caso);

      expect(ofTs, `${c.caso}: agenteAtende × matriz do arquivo`).toBe(c.atende);
      if (ofDatabase !== String(ofTs)) divergentes.push(`${c.caso}: sql=${ofDatabase} ts=${ofTs}`);
    }
    expect(divergentes, "a função SQL da organização e `agenteAtende` divergem").toEqual([]);
  });

  it("B — the unowned conversation command follows the agent state (entire matrix)", () => {
    const divergentes: string[] = [];
    const matrix: Record<string, string> = {};
    for (const c of CASES) {
      const i = ids(c.caso);
      const ofDatabase = commandOfDatabase(i.conversaLivre);
      const ofTs = commandOfTs(c.caso, { dono: false, travado: false, grupo: false, encerrada: false });
      const expected = c.atende ? "automatico" : "ninguem";
      matrix[c.caso] = `sql=${ofDatabase} ts=${ofTs}`;
      if (ofDatabase !== expected) divergentes.push(`${c.caso}: banco=${ofDatabase} esperado=${expected}`);
      if (ofTs !== expected) divergentes.push(`${c.caso}: ts=${ofTs} esperado=${expected}`);
    }
    // eslint-disable-next-line no-console
    console.log(`[4012] matriz da conversa SEM dono e sem trava: ${JSON.stringify(matrix)}`);
    expect(divergentes, "o comando da conversa sem dono não segue o fato da organização").toEqual([]);
  });

  it("C — the four opposing sides remain as they were", () => {


    const withAgent = ids("publicado");
    expect(commandOfDatabase(withAgent.conversaLivre), "org com agente publicado").toBe("automatico");

    expect(commandOfDatabase(withAgent.conversaComDono), "com dono").toBe("humano");

    expect(commandOfDatabase(withAgent.conversaTravada), "travada pelo contato").toBe("aguardando");

    expect(commandOfDatabase(withAgent.conversaGrupo), "grupo sem dono").toBe("aguardando");

    expect(commandOfDatabase(withAgent.conversaEncerrada), "encerrada sem dono").toBe("encerrada");



    const withoutAgent = ids("sem_agente");
    expect(commandOfDatabase(withoutAgent.conversaComDono), "sem agente, com dono").toBe("humano");
    expect(commandOfDatabase(withoutAgent.conversaTravada), "sem agente, travada").toBe("aguardando");
    expect(commandOfDatabase(withoutAgent.conversaGrupo), "sem agente, grupo").toBe("aguardando");
    expect(commandOfDatabase(withoutAgent.conversaEncerrada), "sem agente, encerrada").toBe("encerrada");
  });

  it("D — the wallet (#3642) leads the conversation when the AI will not respond, and only then", () => {
    const result: Record<string, string> = {};
    for (const c of CASES) {
      const i = ids(c.caso);

      const before = commandOfDatabase(i.conversaLivre);
      sql(`select public.fn_definir_carteira_do_cliente(
             '${i.org}', '${i.gerente}', '${i.contato}', '${i.vendedor}', 'manual')`);
      const owner = lastLine(
        sql(`select coalesce(assigned_to_user_id::text, 'null') from conversations where id = '${i.conversaLivre}'`),
      );
      result[c.caso] = `${before} -> ${owner === i.vendedor ? "levada" : "parada"}`;
      if (c.atende) {
        expect(owner, `${c.caso}: a conversa da IA não pode ser roubada pela carteira (Doc 237, 3-B)`).toBe("null");
      } else {
        expect(owner, `${c.caso}: sem quem responda, a conversa é do vendedor novo`).toBe(i.vendedor);
      }
    }
    // eslint-disable-next-line no-console
    console.log(`[4012] carteira por caso: ${JSON.stringify(result)}`);
  });

  it("E — Queue continues to show the conversation (server filter catches up with the line)", () => {
    for (const caseItem of ["sem_agente", "publicado"] as const) {


      seed(CASES.find((c) => c.caso === caseItem)!);
      const i = ids(caseItem);
      const filter = queueControls(automaticOfOrg(caseItem));
      const list = filter.map((v) => `'${v}'`).join(",");
      const inQueue = sql(`select c.id from conversations c
                           where c.organization_id = '${i.org}'
                             and public.comando_da_conversa(c) in (${list})
                           order by c.id`)
        .split("\n")
        .filter(Boolean)
        .sort();
      const expected = [
        i.conversaTravada,
        i.conversaGrupo,
        ...(caseItem === "sem_agente" ? [i.conversaLivre] : []),
      ].sort();
      expect(inQueue, `${caseItem}: Fila com o filtro ${JSON.stringify(filter)}`).toEqual(expected);
    }
  });
});
