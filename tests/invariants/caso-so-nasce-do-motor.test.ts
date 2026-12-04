import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "02790000-0000-4000-8000-000000000001";
const AGENT = "02790000-1111-4000-8000-000000000001";
const VIEWER = "02790000-1111-4000-8000-000000000002";
const SESSION = "02790000-2222-4000-8000-000000000001";
const CONTACTLEITURA = "02790000-3333-4000-8000-000000000001";
const CONTACTCLAIM = "02790000-3333-4000-8000-000000000002";

const CONVERSATION = "02790000-4444-4000-8000-000000000001";

const CONVERSATIONCLAIM = "02790000-4444-4000-8000-000000000002";
const CASE = "02790000-5555-4000-8000-000000000001";
const EVENTDOCASO = "02790000-6666-4000-8000-000000000001";


const BRAND = "SONDA|";


function sondasDesfeitas(body: string): string[] {
  return sql(`begin;\n${body}\nrollback;`)
    .split("\n")
    .filter((row) => row.startsWith(BRAND))
    .map((row) => row.slice(BRAND.length));
}

function member(userId: string, local = false): string {
  return `set ${local ? "local " : ""}role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', ${local});`;
}

function accountMember(userId: string, query: string): number {
  const output = sql(`${member(userId)}\n${query};`).trim();
  const last = output.split("\n").at(-1) ?? "";
  if (!/^\d+$/.test(last)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(last);
}


function errorOf(script: string): string | null {
  try {
    sql(script);
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

function waitBlockedByPrivilege(userId: string, dml: string): void {
  const error = errorOf(`${member(userId)}\n${dml};`);
  expect(error, `um membro executou "${dml}" SEM erro — a tabela está exposta`).not.toBeNull();
  expect(error).toContain("permission denied");
}


function privilegesOf(role: string, table: string): string[] {
  return sql(`
    select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), '')
      from information_schema.role_table_grants
     where table_schema = 'public' and table_name = '${table}' and grantee = '${role}';
  `)
    .trim()
    .split(",")
    .filter(Boolean);
}


function policiesOf(table: string): string[] {
  return sql(`
    select coalesce(string_agg(policyname || ':' || cmd, ',' order by policyname), '')
      from pg_policies where schemaname = 'public' and tablename = '${table}';
  `)
    .trim()
    .split(",")
    .filter(Boolean);
}

const TABLES = ["agent_cases", "agent_case_events", "conversation_assignment_events"] as const;


const WRITE_FORJADA: Record<(typeof TABLES)[number], string> = {
  agent_cases: `insert into public.agent_cases
      (organization_id, conversation_id, title, summary, blocker)
    values ('${ORG}', '${CONVERSATION}', 'Forjado', 'Resumo forjado', 'Bloqueio forjado')`,
  agent_case_events: `insert into public.agent_case_events
      (organization_id, case_id, kind, actor_kind, body)
    values ('${ORG}', '${CASE}', 'human_replied', 'human', 'Forjado')`,
  conversation_assignment_events: `insert into public.conversation_assignment_events
      (organization_id, conversation_id, to_user_id, changed_by, reason)
    values ('${ORG}', '${CONVERSATION}', '${VIEWER}', '${VIEWER}', 'claim')`,
};

const WRITE_FORJADA_TERMINAL = `insert into public.agent_cases
      (organization_id, conversation_id, title, summary, blocker, status)
    values ('${ORG}', '${CONVERSATION}', 'Forjado', 'Resumo forjado', 'Bloqueio forjado', 'resolved')`;


const READING: Record<(typeof TABLES)[number], string> = {
  agent_cases: `select count(*) from public.agent_cases where id = '${CASE}'`,
  agent_case_events: `select count(*) from public.agent_case_events where id = '${EVENTDOCASO}'`,
  conversation_assignment_events: `select count(*) from public.conversation_assignment_events
     where conversation_id = '${CONVERSATION}'`,
};

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${AGENT}', 'caso-0279-agente@invariant.test'),
      ('${VIEWER}', 'caso-0279-viewer@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'caso-0279', 'Caso 0279 Invariant', 'Caso 0279')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${AGENT}', '${ORG}', 'agent', now()),
      ('${VIEWER}', '${ORG}', 'viewer', now())
      on conflict do nothing;
    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita, e o arbiter (id) não
    -- cobre a corrida no unique de waha_session_name entre arquivos paralelos.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'caso-0279', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    -- Um contato por conversa: uniq_conversations_1to1_per_contact_session
    -- (migration 0027) admite UMA conversa 1:1 por (org, contato, sessão).
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACTLEITURA}', '${ORG}', 'Caso 0279 Contato Leitura'),
      ('${CONTACTCLAIM}', '${ORG}', 'Caso 0279 Contato Claim')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSATION}', '${ORG}', '${CONTACTLEITURA}', '${SESSION}', 'open'),
      ('${CONVERSATIONCLAIM}', '${ORG}', '${CONTACTCLAIM}', '${SESSION}', 'open')
      on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker)
      values ('${CASE}', '${ORG}', '${CONVERSATION}', 'Caso do motor', 'Resumo do motor', 'Falta decisão')
      on conflict do nothing;
    insert into public.agent_case_events (id, organization_id, case_id, kind, actor_kind, body)
      values ('${EVENTDOCASO}', '${ORG}', '${CASE}', 'opened', 'agent', 'Aberto pelo motor')
      on conflict do nothing;
    insert into public.conversation_assignment_events
        (organization_id, conversation_id, to_user_id, changed_by, reason)
      select '${ORG}', '${CONVERSATION}', '${AGENT}', '${AGENT}', 'routing'
       where not exists (select 1 from public.conversation_assignment_events
                          where conversation_id = '${CONVERSATION}');
  `);
});

describe("0279 — writing the three case tables comes from `authenticated`", () => {
  it.each(TABLES)("`%s` seed exists — probe void control", (table) => {
    const total = sql(`select count(*) from public.${table} where organization_id = '${ORG}';`);
    expect(Number(total.trim().split("\n").at(-1)), `semente de ${table} vazia`).toBeGreaterThan(0);
  });

  it.each(TABLES)("`authenticated` has no INSERT, UPDATE, DELETE or TRUNCATE in `%s`", (table) => {


    const privileges = privilegesOf("authenticated", table);
    expect(privileges.length, `sonda cega: zero privilégios lidos de ${table}`).toBeGreaterThan(0);
    expect(privileges).toContain("SELECT");
    for (const prohibited of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect(privileges, `${table} ainda concede ${prohibited} a authenticated`).not.toContain(
        prohibited,
      );
    }
  });

  it.each(TABLES)("`anon` has no writing in `%s` — the anon key goes to the browser", (table) => {
    for (const prohibited of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
      expect(privilegesOf("anon", table)).not.toContain(prohibited);
    }
  });

  it("(a) a member DOES NOT enter into `agent_cases`, and CONTINUES reading", () => {
    waitBlockedByPrivilege(VIEWER, WRITE_FORJADA.agent_cases);
    waitBlockedByPrivilege(AGENT, WRITE_FORJADA.agent_cases);
    expect(accountMember(AGENT, READING.agent_cases)).toBe(1);
  });

  it("(b) a member DOES NOT enter into `agent_case_events`, and CONTINUES reading", () => {
    waitBlockedByPrivilege(VIEWER, WRITE_FORJADA.agent_case_events);
    expect(accountMember(AGENT, READING.agent_case_events)).toBe(1);
  });

  it("(c) a member DOES NOT enter into `conversation_assignment_events`, and CONTINUES reading", () => {


    waitBlockedByPrivilege(VIEWER, WRITE_FORJADA.conversation_assignment_events);
    expect(
      accountMember(AGENT, READING.conversation_assignment_events),
    ).toBeGreaterThanOrEqual(1);
  });

  it("CONTROL: with GRANT and a policy back, the same INSERT PASSES", () => {
    const [inseridas] = sondasDesfeitas(`
      grant insert on public.agent_cases to authenticated;
      create policy tmp_0279_insert on public.agent_cases
        for insert to authenticated with check (true);
      ${member(VIEWER, true)}
      with w as (${WRITE_FORJADA_TERMINAL} returning 1)
      select '${BRAND}' || count(*) from w;
    `);
    expect(inseridas, "a simulação do estado pré-0279 não reproduz a escrita").toBe("1");
  });

  it("the TWO guards join together: with GRANT back, the OPEN case still dies in reserve", () => {
    const error = errorOf(`
      begin;
      grant insert on public.agent_cases to authenticated;
      create policy tmp_0279_insert_aberto on public.agent_cases
        for insert to authenticated with check (true);
      ${member(VIEWER, true)}
      ${WRITE_FORJADA.agent_cases};
      rollback;
    `);
    expect(error, "com o grant de volta, o caso aberto entrou sem nenhuma guarda").not.toBeNull();
    expect(error).toContain("reserved_message_received");
  });

  it("CONTROL: with the POLICY back and the revoke MAINTAINED, INSERT remains blocked", () => {
    const error = errorOf(`
      begin;
      create policy tmp_0279_insert on public.agent_cases
        for insert to authenticated with check (true);
      ${member(VIEWER, true)}
      ${WRITE_FORJADA.agent_cases};
      rollback;
    `);
    expect(error, "a policy sozinha reabriu a escrita — o revoke não pegou").not.toBeNull();
    expect(error).toContain("permission denied");
  });

  it.each(TABLES)("`%s` runs out of write-permissive policy — origin (B) also closes", (table) => {
    const write = policiesOf(table).filter((p) => /:(INSERT|UPDATE|DELETE|ALL)$/.test(p));
    expect(write, `${table} ainda tem policy de escrita: ${write.join(", ")}`).toEqual([]);
  });

  it.each(TABLES)("`%s` keeps RLS on and the reading policy", (table) => {
    const rls = sql(`
      select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = '${table}';
    `).trim();
    expect(rls, `${table} perdeu a RLS`).toBe("t");
    expect(policiesOf(table).filter((p) => p.endsWith(":SELECT")).length).toBeGreaterThan(0);
  });
});

describe("0279 — `emit_event` reserves case events to the server", () => {
  const RESERVED = ["ai.case_opened", "ai.case_closed"] as const;

  it.each(RESERVED)("(d) a member does NOT issue `%s` — 42501", (type) => {
    const error = errorOf(`
      ${member(AGENT)}
      select public.emit_event('${type}', 'agent_case', '${CASE}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${ORG}'::uuid);
    `);
    expect(error, `um membro emitiu ${type} SEM erro`).not.toBeNull();


    expect(error).toContain("reserved_message_received");
  });

  it("(d) CONTROL: the SAME member emits an unreserved type", () => {


    const [issued] = sondasDesfeitas(`
      ${member(AGENT, true)}
      select '${BRAND}' || (public.emit_event('ai.case_sonda', 'agent_case', '${CASE}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${ORG}'::uuid) is not null);
    `);
    expect(issued, "o membro não emite nem tipo livre — o 42501 acima não prova a reserva").toBe(
      "true",
    );
  });

  it.each(RESERVED)("(d) the SERVER issues `%s` and the line enters the event_log", (type) => {
    const target = "02790000-7777-4000-8000-000000000001";
    const [gravadas] = sondasDesfeitas(`
      set local role service_role;
      select public.emit_event('${type}', 'agent_case', '${target}'::uuid,
        '{}'::jsonb, '{}'::jsonb, '${ORG}'::uuid);
      select '${BRAND}' || count(*) from public.event_log
       where organization_id = '${ORG}' and event_type = '${type}'
         and entity_id = '${target}';
    `);
    expect(gravadas, `o servidor não conseguiu emitir ${type}`).toBe("1");
  });
});

describe("0279 — what had to keep working", () => {
  it("(e) POSITIVE CONTROL: `fn_conversation_assign` as `agent` still records the event", () => {
    const before = accountMember(
      AGENT,
      `select count(*) from public.conversation_assignment_events
        where conversation_id = '${CONVERSATIONCLAIM}'`,
    );

    const atribuidas = accountMember(
      AGENT,
      `select count(*) from public.fn_conversation_assign(
         '${ORG}'::uuid, '${CONVERSATIONCLAIM}'::uuid, '${AGENT}'::uuid, 'claim', null::uuid, false)`,
    );
    expect(atribuidas, "a RPC de troca de dono não atribuiu a conversa").toBe(1);

    const after = accountMember(
      AGENT,
      `select count(*) from public.conversation_assignment_events
        where conversation_id = '${CONVERSATIONCLAIM}' and reason = 'claim'
          and to_user_id = '${AGENT}'`,
    );
    expect(after, "a RPC atribuiu a conversa e NÃO gravou a auditoria").toBe(before + 1);
  });

  it("(f) `agent_cases` has ZERO policies `support_write_*` — it is server-only", () => {
    for (const table of TABLES) {
      const orfas = policiesOf(table).filter((p) => p.startsWith("support_write_"));
      expect(orfas, `${table} ficou com trava de suporte órfã: ${orfas.join(", ")}`).toEqual([]);
    }
  });

  it("(f) CONTROL: scanning for support latches ROLLED — other tables have them", () => {


    const withLock = sql(`
      select count(*) from pg_policies
       where schemaname = 'public' and policyname = 'support_write_insert';
    `).trim();
    expect(Number(withLock), "nenhuma tabela tem trava de suporte — a varredura não rodou").
      toBeGreaterThan(10);
  });
});
