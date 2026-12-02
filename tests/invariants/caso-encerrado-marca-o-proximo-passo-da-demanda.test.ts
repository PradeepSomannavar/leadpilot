import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";


const FRASEDOTRIGGER = "Revisar o caso encerrado e registrar o desfecho da demanda";

const STEP_OF_PERSON = "Ligar para a cliente e confirmar a troca";



const ORG = "0505dd00-0000-4000-8000-000000000001";
const ORG_B = "0505dd00-0000-4000-8000-000000000002";
const SESSIONA = "0505dd00-1111-4000-8000-000000000001";
const SESSIONB = "0505dd00-1111-4000-8000-000000000002";
const CONTACT = "0505dd00-2222-4000-8000-000000000001";
const CONTACT_B = "0505dd00-2222-4000-8000-000000000002";
const CONVERSATION = "0505dd00-3333-4000-8000-000000000001";
const CONVERSATION_B = "0505dd00-3333-4000-8000-000000000002";

const CASE_RESOLVIDO = "0505dd00-4444-4000-8000-000000000001";
const CASE_CANCELADO = "0505dd00-4444-4000-8000-000000000002";
const CASE_SECOND_SWITCH = "0505dd00-4444-4000-8000-000000000003";
const CASE_ESCALADO = "0505dd00-4444-4000-8000-000000000004";
const CASODENEIGHBOR = "0505dd00-4444-4000-8000-000000000005";

const DEM_RESOLVED = "0505dd00-5555-4000-8000-000000000001";
const DEM_CANCELED = "0505dd00-5555-4000-8000-000000000002";
const DEM_SECOND = "0505dd00-5555-4000-8000-000000000003";
const DEM_ESCALADA = "0505dd00-5555-4000-8000-000000000004";
const DEM_OF_ORG = "0505dd00-5555-4000-8000-000000000005";
const DEM_OF_ORG_B = "0505dd00-5555-4000-8000-000000000006";


function value(request: string, column: string): string {
  const output = sql(
    `select coalesce(${column}::text, '<nulo>') from public.demandas where id = '${request}';`,
  );
  const row = output.split("\n").at(-1)?.trim() ?? "";
  if (!row) throw new Error(`INSTRUMENTO: nada voltou para ${column} de ${request}: ${output}`);
  return row;
}

function switchStatus(caseItem: string, from: string, to: string): void {
  const output = sql(`
    with w as (
      update public.agent_cases set status = '${to}'
       where id = '${caseItem}' and status = '${from}'
      returning 1
    )
    select count(*) from w;`);
  const total = Number(output.split("\n").at(-1)?.trim());
  if (total !== 1) {
    throw new Error(`INSTRUMENTO: troca de status ${from} → ${to} em ${caseItem} afetou ${total} linhas`);
  }
}

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'inv-0505-a', 'Invariante 0505 A', 'Invariante 0505 A'),
      ('${ORG_B}', 'inv-0505-b', 'Invariante 0505 B', 'Invariante 0505 B')
      on conflict do nothing;

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE,
    -- que ON CONFLICT sem arbiter rejeita.
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA}', '${ORG}', 'inv-0505-a', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONB}', '${ORG_B}', 'inv-0505-b', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;

    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT}', '${ORG}', 'Invariante 0505 Contato A'),
      ('${CONTACT_B}', '${ORG_B}', 'Invariante 0505 Contato B')
      on conflict do nothing;

    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSIONA}', 'open'),
      ('${CONVERSATION_B}', '${ORG_B}', '${CONTACT_B}', '${SESSIONB}', 'open')
      on conflict do nothing;

    -- Cinco casos ABERTOS na org A, como o motor os cria (handoff por escalada).
    insert into public.agent_cases
        (id, organization_id, conversation_id, status, source, title, summary, blocker)
      values
        ('${CASE_RESOLVIDO}',     '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Invariante 0505 resolved',  'resumo', 'bloqueio'),
        ('${CASE_CANCELADO}',     '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Invariante 0505 cancelled',  'resumo', 'bloqueio'),
        ('${CASE_SECOND_SWITCH}', '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Invariante 0505 segunda',    'resumo', 'bloqueio'),
        ('${CASE_ESCALADO}',      '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Invariante 0505 escalated',  'resumo', 'bloqueio'),
        ('${CASODENEIGHBOR}',    '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Invariante 0505 vizinhanca', 'resumo', 'bloqueio')
      on conflict do nothing;

    -- As demandas que cada caso abriu: origem handoff, estado em_atendimento,
    -- proximo_passo e fechada_em vazios — exatamente o estado que a issue #2035
    -- mediu no self-host 1.68.0.
    insert into public.demandas
        (id, organization_id, contact_id, agent_case_id, origem, estado, assunto, proximo_passo, fechada_em)
      values
        ('${DEM_RESOLVED}', '${ORG}', '${CONTACT}', '${CASE_RESOLVIDO}',     'handoff', 'em_atendimento', 'Caso resolved',  null, null),
        ('${DEM_CANCELED}', '${ORG}', '${CONTACT}', '${CASE_CANCELADO}',     'handoff', 'em_atendimento', 'Caso cancelled',  null, null),
        ('${DEM_SECOND}',   '${ORG}', '${CONTACT}', '${CASE_SECOND_SWITCH}', 'handoff', 'em_atendimento', 'Segunda troca',   null, null),
        ('${DEM_ESCALADA}',  '${ORG}', '${CONTACT}', '${CASE_ESCALADO}',      'handoff', 'em_atendimento', 'Caso escalated',  null, null),
        ('${DEM_OF_ORG}',  '${ORG}', '${CONTACT}', '${CASODENEIGHBOR}',    'handoff', 'em_atendimento', 'Org A do caso',   null, null)
      on conflict do nothing;

    -- A ARMADEILHA do ponto 4: uma demanda de OUTRA organização apontando para
    -- o MESMO agent_case_id. Sem o filtro organization_id = new.organization_id
    -- o update do gatilho casaria as duas linhas e escreveria na da vizinha.
    insert into public.demandas
        (id, organization_id, contact_id, agent_case_id, origem, estado, assunto, proximo_passo, fechada_em)
      values
        ('${DEM_OF_ORG_B}', '${ORG_B}', '${CONTACT_B}', '${CASODENEIGHBOR}', 'handoff', 'em_atendimento', 'Org B do mesmo caso', null, null)
      on conflict do nothing;
  `);
});

describe("0505 — the case closed trigger, measured in real Postgres", () => {
  it("0. the seed was born as the issue describes: open case, demand without step and without closing", () => {
    expect(value(DEM_RESOLVED, "proximo_passo")).toBe("<nulo>");
    expect(value(DEM_RESOLVED, "estado")).toBe("em_atendimento");
    expect(value(DEM_RESOLVED, "fechada_em")).toBe("<nulo>");
    expect(value(DEM_OF_ORG_B, "agent_case_id")).toBe(CASODENEIGHBOR);
  });

  it("1a. resolved fills the next_step of the demand that the case opened, without deciding the outcome", () => {
    switchStatus(CASE_RESOLVIDO, "awaiting_human", "resolved");

    expect(value(DEM_RESOLVED, "proximo_passo")).toBe(FRASEDOTRIGGER);

    expect(value(DEM_RESOLVED, "estado")).toBe("em_atendimento");
    expect(value(DEM_RESOLVED, "desfecho")).toBe("<nulo>");
    expect(value(DEM_RESOLVED, "fechada_em")).toBe("<nulo>");
  });

  it("1b. canceled also fills in — there are TWO terminals of WHEN, not just one", () => {
    switchStatus(CASE_CANCELADO, "awaiting_human", "cancelled");

    expect(value(DEM_CANCELED, "proximo_passo")).toBe(FRASEDOTRIGGER);
    expect(value(DEM_CANCELED, "desfecho")).toBe("<nulo>");
    expect(value(DEM_CANCELED, "fechada_em")).toBe("<nulo>");
  });

  it("2. the SECOND status change does not rewrite an already completed next_step", () => {
    switchStatus(CASE_SECOND_SWITCH, "awaiting_human", "resolved");
    expect(value(DEM_SECOND, "proximo_passo")).toBe(FRASEDOTRIGGER);



    sql(`update public.demandas set proximo_passo = '${STEP_OF_PERSON}' where id = '${DEM_SECOND}';`);
    const revisionBefore = value(DEM_SECOND, "revision");
    expect(revisionBefore).not.toBe("<nulo>");



    switchStatus(CASE_SECOND_SWITCH, "resolved", "cancelled");

    expect(value(DEM_SECOND, "proximo_passo")).toBe(STEP_OF_PERSON);


    expect(value(DEM_SECOND, "revision")).toBe(revisionBefore);
    expect(value(DEM_SECOND, "fechada_em")).toBe("<nulo>");
  });

  it("3. escalated (non-terminal status) has no effect on demand", () => {
    switchStatus(CASE_ESCALADO, "awaiting_human", "escalated");

    expect(value(DEM_ESCALADA, "proximo_passo")).toBe("<nulo>");
    expect(value(DEM_ESCALADA, "estado")).toBe("em_atendimento");
    expect(value(DEM_ESCALADA, "fechada_em")).toBe("<nulo>");
  });

  it("4. demand from ANOTHER organization with the same agent_case_id is not touched", () => {
    switchStatus(CASODENEIGHBOR, "awaiting_human", "resolved");


    expect(value(DEM_OF_ORG, "proximo_passo")).toBe(FRASEDOTRIGGER);

    expect(value(DEM_OF_ORG_B, "proximo_passo")).toBe("<nulo>");
    expect(value(DEM_OF_ORG_B, "estado")).toBe("em_atendimento");
    expect(value(DEM_OF_ORG_B, "fechada_em")).toBe("<nulo>");
  });
});
