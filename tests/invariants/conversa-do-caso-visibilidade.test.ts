import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02810000-0000-4000-8000-000000000001";
/** Dono da conversa. */
const ATENDENTE_A = "02810000-1111-4000-8000-000000000001";
/** Colega, mesmo papel, OUTRA conversa. É o caso que justifica a feature. */
const ATENDENTE_B = "02810000-1111-4000-8000-000000000002";
const GESTOR = "02810000-1111-4000-8000-000000000003";
const LEITOR = "02810000-1111-4000-8000-000000000004";
const SESSAO = "02810000-2222-4000-8000-000000000001";
const CONTATO = "02810000-3333-4000-8000-000000000001";
const CONVERSA = "02810000-4444-4000-8000-000000000001";
const CASO = "02810000-5555-4000-8000-000000000001";
const TURNO = "02810000-6666-4000-8000-000000000001";

function comoMembro(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function contaComoMembro(userId: string, consulta: string): number {
  const saida = sql(`${comoMembro(userId)}\n${consulta};`).trim();
  const ultima = saida.split("\n").at(-1) ?? "";
  if (!/^\d+$/.test(ultima)) throw new Error(`saída inesperada do psql: ${saida}`);
  return Number(ultima);
}

const QUANTAS_LINHAS_DO_CASO = `select count(*) from public.agent_case_chat_messages
   where organization_id = '${ORG}' and case_id = '${CASO}'`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ATENDENTE_A}', 'chat-0281-a@invariant.test'),
      ('${ATENDENTE_B}', 'chat-0281-b@invariant.test'),
      ('${GESTOR}',      'chat-0281-gestor@invariant.test'),
      ('${LEITOR}',      'chat-0281-leitor@invariant.test')
      on conflict do nothing;

    -- visibility_mode = 'own' é o modo mais estrito, e é o único em que o
    -- recorte por atendente aparece: em 'all' todo mundo lê, e em
    -- 'own_and_unassigned' (o default) uma conversa SEM dono é visível a todos.
    -- Medir no default seria medir o caso em que a policy não faz diferença.
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'chat-0281', 'Chat 0281 Invariant', 'Chat 0281',
              '{"visibility_mode":"own"}'::jsonb)
      on conflict (id) do update set settings = excluded.settings;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ATENDENTE_A}', '${ORG}', 'agent',   now()),
      ('${ATENDENTE_B}', '${ORG}', 'agent',   now()),
      ('${GESTOR}',      '${ORG}', 'manager', now()),
      ('${LEITOR}',      '${ORG}', 'viewer',  now())
      on conflict do nothing;

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSAO}', '${ORG}', 'chat-0281', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTATO}', '${ORG}', 'Chat 0281 Contato')
      on conflict do nothing;

    -- A conversa tem DONO, e é isso que faz a medição existir.
    insert into public.conversations
        (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id)
      values ('${CONVERSA}', '${ORG}', '${CONTATO}', '${SESSAO}', 'open', '${ATENDENTE_A}')
      on conflict (id) do update set assigned_to_user_id = excluded.assigned_to_user_id;

    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker)
      values ('${CASO}', '${ORG}', '${CONVERSA}', 'Desconto acima da política',
              'O cliente pede 20%', 'A política permite 10%')
      on conflict do nothing;

    insert into public.agent_case_chat_messages
        (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body)
      select '${ORG}', '${CASO}', '${CONVERSA}', '${CONTATO}', '${TURNO}', 'human',
             'Por que a IA não resolveu sozinha?'
       where not exists (select 1 from public.agent_case_chat_messages
                          where organization_id = '${ORG}' and turn_id = '${TURNO}');
  `);
});

describe("0281 — o chat do caso respeita a visibilidade da conversa", () => {
  it("CONTROLE DE VACUIDADE: a linha existe no banco", () => {
    const total = sql(QUANTAS_LINHAS_DO_CASO + ";").trim().split("\n").at(-1);
    expect(Number(total), "a semente do chat do caso não entrou").toBe(1);
  });

  it("o DONO da conversa lê o que a equipe perguntou (controle positivo)", () => {
    expect(contaComoMembro(ATENDENTE_A, QUANTAS_LINHAS_DO_CASO)).toBe(1);
  });

  it("o COLEGA que não vê a conversa NÃO lê a conversa do caso", () => {
    expect(
      contaComoMembro(ATENDENTE_B, QUANTAS_LINHAS_DO_CASO),
      "um atendente leu a deliberação sobre uma conversa que a RLS lhe esconde",
    ).toBe(0);
  });

  it("o GESTOR lê — por desenho, não por acidente", () => {
    expect(contaComoMembro(GESTOR, QUANTAS_LINHAS_DO_CASO)).toBe(1);
  });

  it("o LEITOR não lê — a policy exige papel `agent` ou acima", () => {
    expect(contaComoMembro(LEITOR, QUANTAS_LINHAS_DO_CASO)).toBe(0);
  });

  it("nenhum dos quatro escreve na tabela — quem escreve é o servidor", () => {
    for (const quem of [ATENDENTE_A, ATENDENTE_B, GESTOR, LEITOR]) {
      let erro: string | null = null;
      try {
        sql(`${comoMembro(quem)}
          insert into public.agent_case_chat_messages
            (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body)
          values ('${ORG}', '${CASO}', '${CONVERSA}', '${CONTATO}', gen_random_uuid(), 'human', 'forjado');`);
      } catch (err) {
        erro = `${err instanceof Error ? err.message : String(err)}${
          typeof (err as { stderr?: unknown }).stderr === "string"
            ? (err as { stderr: string }).stderr
            : ""
        }`;
      }
      expect(erro, `${quem} inseriu na tabela SEM erro — a escrita está exposta`).not.toBeNull();
      expect(erro).toContain("permission denied");
    }
  });
});
