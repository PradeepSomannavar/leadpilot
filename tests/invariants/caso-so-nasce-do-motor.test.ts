import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "02790000-0000-4000-8000-000000000001";
const AGENTE = "02790000-1111-4000-8000-000000000001";
const VIEWER = "02790000-1111-4000-8000-000000000002";
const SESSAO = "02790000-2222-4000-8000-000000000001";
const CONTATO_LEITURA = "02790000-3333-4000-8000-000000000001";
const CONTATO_CLAIM = "02790000-3333-4000-8000-000000000002";
/** Conversa só de leitura — nenhum caso a reivindica, então ela segue sem dono. */
const CONVERSA = "02790000-4444-4000-8000-000000000001";
/** Conversa reservada ao controle positivo de `fn_conversation_assign`. */
const CONVERSA_CLAIM = "02790000-4444-4000-8000-000000000002";
const CASO = "02790000-5555-4000-8000-000000000001";
const EVENTO_DO_CASO = "02790000-6666-4000-8000-000000000001";

/** Marcador das linhas de resultado: o psql também imprime BEGIN, SET, GRANT… */
const MARCA = "SONDA|";

/** Roda `corpo` numa transação DESFEITA e devolve só as linhas marcadas. */
function sondasDesfeitas(corpo: string): string[] {
  return sql(`begin;\n${corpo}\nrollback;`)
    .split("\n")
    .filter((linha) => linha.startsWith(MARCA))
    .map((linha) => linha.slice(MARCA.length));
}

function comoMembro(userId: string, local = false): string {
  return `set ${local ? "local " : ""}role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', ${local});`;
}

function contaComoMembro(userId: string, consulta: string): number {
  const saida = sql(`${comoMembro(userId)}\n${consulta};`).trim();
  const ultima = saida.split("\n").at(-1) ?? "";
  if (!/^\d+$/.test(ultima)) throw new Error(`saída inesperada do psql: ${saida}`);
  return Number(ultima);
}

/** Devolve o erro do Postgres, ou `null` quando o comando PASSOU. */
function erroDo(script: string): string | null {
  try {
    sql(script);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function esperaBarradoPorPrivilegio(userId: string, dml: string): void {
  const erro = erroDo(`${comoMembro(userId)}\n${dml};`);
  expect(erro, `um membro executou "${dml}" SEM erro — a tabela está exposta`).not.toBeNull();
  expect(erro).toContain("permission denied");
}

/** Privilégios que o papel tem NA TABELA, direto do catálogo. */
function privilegiosDe(papel: string, tabela: string): string[] {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), '')
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = '${tabela}' and grantee = '${papel}';
  `)
    .trim()
    .split(",")
    .filter(Boolean);
}

/** Policies da tabela, como `nome:comando`, com o comando em letra por extenso. */
function policiesDe(tabela: string): string[] {
  return sql(`
    select coalesce(string_agg(policyname || ':' || cmd, ',' order by policyname), '')
      from pg_policies where schemaname = 'public' and tablename = '${tabela}';
  `)
    .trim()
    .split(",")
    .filter(Boolean);
}

const TABELAS = ["agent_cases", "agent_case_events", "conversation_assignment_events"] as const;

/** O INSERT que um membro tentaria pelo PostgREST, um por tabela. */
const ESCRITA_FORJADA: Record<(typeof TABELAS)[number], string> = {
  agent_cases: `insert into public.agent_cases
      (organization_id, conversation_id, title, summary, blocker)
    values ('${ORG}', '${CONVERSA}', 'Forjado', 'Resumo forjado', 'Bloqueio forjado')`,
  agent_case_events: `insert into public.agent_case_events
      (organization_id, case_id, kind, actor_kind, body)
    values ('${ORG}', '${CASO}', 'human_replied', 'human', 'Forjado')`,
  conversation_assignment_events: `insert into public.conversation_assignment_events
      (organization_id, conversation_id, to_user_id, changed_by, reason)
    values ('${ORG}', '${CONVERSA}', '${VIEWER}', '${VIEWER}', 'claim')`,
};

const ESCRITA_FORJADA_TERMINAL = `insert into public.agent_cases
      (organization_id, conversation_id, title, summary, blocker, status)
    values ('${ORG}', '${CONVERSA}', 'Forjado', 'Resumo forjado', 'Bloqueio forjado', 'resolved')`;

/** A leitura que a tela faz, uma por tabela — o controle de cada caso de escrita. */
const LEITURA: Record<(typeof TABELAS)[number], string> = {
  agent_cases: `select count(*) from public.agent_cases where id = '${CASO}'`,
  agent_case_events: `select count(*) from public.agent_case_events where id = '${EVENTO_DO_CASO}'`,
  conversation_assignment_events: `select count(*) from public.conversation_assignment_events
     where conversation_id = '${CONVERSA}'`,
};

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENTE}', 'caso-0279-agente@invariant.test'),
      ('${VIEWER}', 'caso-0279-viewer@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'caso-0279', 'Caso 0279 Invariant', 'Caso 0279')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENTE}', '${ORG}', 'agent', now()),
      ('${VIEWER}', '${ORG}', 'viewer', now())
      on conflict do nothing;
    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita, e o arbiter (id) não
    -- cobre a corrida no unique de waha_session_name entre arquivos paralelos.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSAO}', '${ORG}', 'caso-0279', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    -- Um contato por conversa: uniq_conversations_1to1_per_contact_session
    -- (migration 0027) admite UMA conversa 1:1 por (org, contato, sessão).
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTATO_LEITURA}', '${ORG}', 'Caso 0279 Contato Leitura'),
      ('${CONTATO_CLAIM}', '${ORG}', 'Caso 0279 Contato Claim')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSA}', '${ORG}', '${CONTATO_LEITURA}', '${SESSAO}', 'open'),
      ('${CONVERSA_CLAIM}', '${ORG}', '${CONTATO_CLAIM}', '${SESSAO}', 'open')
      on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker)
      values ('${CASO}', '${ORG}', '${CONVERSA}', 'Caso do motor', 'Resumo do motor', 'Falta decisão')
      on conflict do nothing;
    insert into public.agent_case_events (id, organization_id, case_id, kind, actor_kind, body)
      values ('${EVENTO_DO_CASO}', '${ORG}', '${CASO}', 'opened', 'agent', 'Aberto pelo motor')
      on conflict do nothing;
    insert into public.conversation_assignment_events
        (organization_id, conversation_id, to_user_id, changed_by, reason)
      select '${ORG}', '${CONVERSA}', '${AGENTE}', '${AGENTE}', 'routing'
       where not exists (select 1 from public.conversation_assignment_events
                          where conversation_id = '${CONVERSA}');
  `);
});

describe("0279 — a escrita das três tabelas do caso sai de `authenticated`", () => {
  it.each(TABELAS)("a semente de `%s` existe — controle de vacuidade da sonda", (tabela) => {
    const total = sql(`select count(*) from public.${tabela} where organization_id = '${ORG}';`);
    expect(Number(total.trim().split("\n").at(-1)), `semente de ${tabela} vazia`).toBeGreaterThan(0);
  });

  it.each(TABELAS)("`authenticated` não tem INSERT, UPDATE, DELETE nem TRUNCATE em `%s`", (tabela) => {
    // O privilégio é o que SOBRA no dia em que alguém acrescentar uma policy
    // larga de volta — medi-lo é medir a guarda que não depende de policy.
    const privilegios = privilegiosDe("authenticated", tabela);
    expect(privilegios.length, `sonda cega: zero privilégios lidos de ${tabela}`).toBeGreaterThan(0);
    expect(privilegios).toContain("SELECT");
    for (const proibido of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect(privilegios, `${tabela} ainda concede ${proibido} a authenticated`).not.toContain(
        proibido,
      );
    }
  });

  it.each(TABELAS)("`anon` não tem escrita em `%s` — a anon key vai para o browser", (tabela) => {
    for (const proibido of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect(privilegiosDe("anon", tabela)).not.toContain(proibido);
    }
  });

  it("(a) um membro NÃO insere em `agent_cases`, e CONTINUA lendo", () => {
    esperaBarradoPorPrivilegio(VIEWER, ESCRITA_FORJADA.agent_cases);
    esperaBarradoPorPrivilegio(AGENTE, ESCRITA_FORJADA.agent_cases);
    expect(contaComoMembro(AGENTE, LEITURA.agent_cases)).toBe(1);
  });

  it("(b) um membro NÃO insere em `agent_case_events`, e CONTINUA lendo", () => {
    esperaBarradoPorPrivilegio(VIEWER, ESCRITA_FORJADA.agent_case_events);
    expect(contaComoMembro(AGENTE, LEITURA.agent_case_events)).toBe(1);
  });

  it("(c) um membro NÃO insere em `conversation_assignment_events`, e CONTINUA lendo", () => {
    // Sem isto, um `viewer` insere {conversation_id, to_user_id} pelo PostgREST e
    // o histórico de dono passa a dizer que alguém assumiu o atendimento.
    esperaBarradoPorPrivilegio(VIEWER, ESCRITA_FORJADA.conversation_assignment_events);
    expect(
      contaComoMembro(AGENTE, LEITURA.conversation_assignment_events),
    ).toBeGreaterThanOrEqual(1);
  });

  it("CONTROLE: com o GRANT e uma policy de volta, o mesmo INSERT PASSA", () => {
    const [inseridas] = sondasDesfeitas(`
      grant insert on public.agent_cases to authenticated;
      create policy tmp_0279_insert on public.agent_cases
        for insert to authenticated with check (true);
      ${comoMembro(VIEWER, true)}
      with w as (${ESCRITA_FORJADA_TERMINAL} returning 1)
      select '${MARCA}' || count(*) from w;
    `);
    expect(inseridas, "a simulação do estado pré-0279 não reproduz a escrita").toBe("1");
  });

  it("as DUAS guardas se somam: com o GRANT de volta, o caso ABERTO ainda morre na reserva", () => {
    const erro = erroDo(`
      begin;
      grant insert on public.agent_cases to authenticated;
      create policy tmp_0279_insert_aberto on public.agent_cases
        for insert to authenticated with check (true);
      ${comoMembro(VIEWER, true)}
      ${ESCRITA_FORJADA.agent_cases};
      rollback;
    `);
    expect(erro, "com o grant de volta, o caso aberto entrou sem nenhuma guarda").not.toBeNull();
    expect(erro).toContain("reserved_message_received");
  });

  it("CONTROLE: com a POLICY de volta e o revoke MANTIDO, o INSERT segue barrado", () => {
    const erro = erroDo(`
      begin;
      create policy tmp_0279_insert on public.agent_cases
        for insert to authenticated with check (true);
      ${comoMembro(VIEWER, true)}
      ${ESCRITA_FORJADA.agent_cases};
      rollback;
    `);
    expect(erro, "a policy sozinha reabriu a escrita — o revoke não pegou").not.toBeNull();
    expect(erro).toContain("permission denied");
  });

  it.each(TABELAS)("`%s` fica sem policy permissiva de escrita — a origem (B) também fecha", (tabela) => {
    const escrita = policiesDe(tabela).filter((p) => /:(INSERT|UPDATE|DELETE|ALL)$/.test(p));
    expect(escrita, `${tabela} ainda tem policy de escrita: ${escrita.join(", ")}`).toEqual([]);
  });

  it.each(TABELAS)("`%s` mantém RLS ligada e a policy de leitura", (tabela) => {
    const rls = sql(`
      select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = '${tabela}';
    `).trim();
    expect(rls, `${tabela} perdeu a RLS`).toBe("t");
    expect(policiesDe(tabela).filter((p) => p.endsWith(":SELECT")).length).toBeGreaterThan(0);
  });
});

describe("0279 — `emit_event` reserva os eventos de caso ao servidor", () => {
  const RESERVADOS = ["ai.case_opened", "ai.case_closed"] as const;

  it.each(RESERVADOS)("(d) um membro NÃO emite `%s` — 42501", (tipo) => {
    const erro = erroDo(`
      ${comoMembro(AGENTE)}
      select public.emit_event('${tipo}', 'agent_case', '${CASO}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${ORG}'::uuid);
    `);
    expect(erro, `um membro emitiu ${tipo} SEM erro`).not.toBeNull();
    // A mensagem fica com o nome herdado: renomeá-la é mudança de contrato
    // observável, e não medimos se alguém a trata por nome.
    expect(erro).toContain("reserved_message_received");
  });

  it("(d) CONTROLE: o MESMO membro emite um tipo não reservado", () => {
    // Sem isto, um 42501 vindo de outro lugar (membership revogada, suporte em
    // modo somente leitura) leria exatamente como "a reserva funcionou".
    const [emitido] = sondasDesfeitas(`
      ${comoMembro(AGENTE, true)}
      select '${MARCA}' || (public.emit_event('ai.case_sonda', 'agent_case', '${CASO}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${ORG}'::uuid) is not null);
    `);
    expect(emitido, "o membro não emite nem tipo livre — o 42501 acima não prova a reserva").toBe(
      "true",
    );
  });

  it.each(RESERVADOS)("(d) o SERVIDOR emite `%s` e a linha entra no event_log", (tipo) => {
    const alvo = "02790000-7777-4000-8000-000000000001";
    const [gravadas] = sondasDesfeitas(`
      set local role service_role;
      select public.emit_event('${tipo}', 'agent_case', '${alvo}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${ORG}'::uuid);
      select '${MARCA}' || count(*) from public.event_log
       where organization_id = '${ORG}' and event_type = '${tipo}'
         and entity_id = '${alvo}';
    `);
    expect(gravadas, `o servidor não conseguiu emitir ${tipo}`).toBe("1");
  });
});

describe("0279 — o que tinha de continuar funcionando", () => {
  it("(e) CONTROLE POSITIVO: `fn_conversation_assign` como `agent` ainda grava o evento", () => {
    const antes = contaComoMembro(
      AGENTE,
      `select count(*) from public.conversation_assignment_events
        where conversation_id = '${CONVERSA_CLAIM}'`,
    );

    const atribuidas = contaComoMembro(
      AGENTE,
      `select count(*) from public.fn_conversation_assign(
         '${ORG}'::uuid, '${CONVERSA_CLAIM}'::uuid, '${AGENTE}'::uuid, 'claim', null::uuid, false)`,
    );
    expect(atribuidas, "a RPC de troca de dono não atribuiu a conversa").toBe(1);

    const depois = contaComoMembro(
      AGENTE,
      `select count(*) from public.conversation_assignment_events
        where conversation_id = '${CONVERSA_CLAIM}' and reason = 'claim'
          and to_user_id = '${AGENTE}'`,
    );
    expect(depois, "a RPC atribuiu a conversa e NÃO gravou a auditoria").toBe(antes + 1);
  });

  it("(f) `agent_cases` fica com ZERO policies `support_write_*` — é server-only", () => {
    for (const tabela of TABELAS) {
      const orfas = policiesDe(tabela).filter((p) => p.startsWith("support_write_"));
      expect(orfas, `${tabela} ficou com trava de suporte órfã: ${orfas.join(", ")}`).toEqual([]);
    }
  });

  it("(f) CONTROLE: a varredura de travas de suporte RODOU — outras tabelas as têm", () => {
    // Sem este controle, um banco em que `fn_aplicar_travas_de_suporte()` nunca
    // rodou passaria no caso acima por vacuidade: zero travas em toda parte.
    const comTrava = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and policyname = 'support_write_insert';
    `).trim();
    expect(Number(comTrava), "nenhuma tabela tem trava de suporte — a varredura não rodou").
      toBeGreaterThan(10);
  });
});
