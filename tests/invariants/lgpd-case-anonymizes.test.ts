import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transport";

const ORG = "02800000-0000-4000-8000-000000000001";
const SESSION = "02800000-1111-4000-8000-000000000001";
const TARGET = "02800000-2222-4000-8000-000000000001";
const NEIGHBOR = "02800000-2222-4000-8000-000000000002";
const CONVERSATIONALVO = "02800000-3333-4000-8000-000000000001";
const CONVERSATIONNEIGHBOR = "02800000-3333-4000-8000-000000000002";
const CASE_TARGET = "02800000-4444-4000-8000-000000000001";
const CASONEIGHBOR = "02800000-4444-4000-8000-000000000002";
const EVENTALVO = "02800000-5555-4000-8000-000000000001";
const EVENTNEIGHBOR = "02800000-5555-4000-8000-000000000002";
const REQUEST_TARGET = "02800000-6666-4000-8000-000000000001";
const DEMANDANEIGHBOR = "02800000-6666-4000-8000-000000000002";

const AVISOCONTACT = "02800000-7777-4000-8000-000000000001";
const AVISOCONVERSATION = "02800000-7777-4000-8000-000000000002";
const NOTICE_CASE = "02800000-7777-4000-8000-000000000003";
const AVISONEIGHBOR = "02800000-7777-4000-8000-000000000004";


const NAME = "Marina Boaventura";
function labelOfContact(): string {
  return value(`select name from public.contacts where id = '${TARGET}';`);
}


function value(query: string): string {
  const output = sql(query).trim();
  return output.split("\n").at(-1) ?? "";
}

function fieldOfCase(caseItem: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.agent_cases where id = '${caseItem}';`,
  );
}

function fieldOfEvent(event: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.agent_case_events where id = '${event}';`,
  );
}

function fieldOfRequest(request: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.demandas where id = '${request}';`,
  );
}

function fieldOfNotice(notice: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.agent_inbox_items where id = '${notice}';`,
  );
}


interface Before {
  titulo: string;
  resumo: string;
  bloqueio: string;
  snapshot: string;
  updatedAt: string;
  corpoDoEvento: string;
  metadataDoEvento: string;
  assunto: string;
  corpoDoAvisoDoCaso: string;
}
let before: Before;

let result: string;

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'lgpd-caso-0280', 'LGPD Caso 0280', 'LGPD Caso 0280')
      on conflict do nothing;
    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita, e o arbiter (id) não
    -- cobre a corrida no unique de waha_session_name entre arquivos paralelos.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'lgpd-caso-0280', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, name, display_name) values
      ('${TARGET}',    '${ORG}', '${NAME}', '${NAME}'),
      ('${NEIGHBOR}', '${ORG}', 'Joao Pereira', 'Joao Pereira')
      on conflict do nothing;
    -- Um contato por conversa: uniq_conversations_1to1_per_contact_session
    -- (migration 0027) admite UMA conversa 1:1 por (org, contato, sessão).
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSATIONALVO}',    '${ORG}', '${TARGET}',    '${SESSION}', 'open'),
      ('${CONVERSATIONNEIGHBOR}', '${ORG}', '${NEIGHBOR}', '${SESSION}', 'open')
      on conflict do nothing;
    insert into public.agent_cases
        (id, organization_id, conversation_id, title, summary, blocker, context_snapshot, status)
      values
      ('${CASE_TARGET}', '${ORG}', '${CONVERSATIONALVO}',
       'Cobranca duplicada de ${NAME}',
       '${NAME} diz que o boleto de marco foi pago duas vezes e quer estorno.',
       'Falta o comprovante que ${NAME} prometeu enviar.',
       '{"ultima_mensagem":"aqui e a ${NAME}, paguei duas vezes"}'::jsonb, 'awaiting_human'),
      ('${CASONEIGHBOR}', '${ORG}', '${CONVERSATIONNEIGHBOR}',
       'Troca de tamanho do Joao', 'Joao quer trocar o tamanho.', 'Falta o numero do pedido.',
       '{"ultima_mensagem":"aqui e o Joao"}'::jsonb, 'awaiting_human')
      on conflict do nothing;
    insert into public.agent_case_events
        (id, organization_id, case_id, kind, actor_kind, human_action, body, metadata)
      values
      ('${EVENTALVO}', '${ORG}', '${CASE_TARGET}', 'human_replied', 'human', 'need_lead_info',
       'Liguei para ${NAME} no numero dela e pedi o comprovante.',
       '{"trecho":"${NAME} respondeu que envia amanha"}'::jsonb),
      ('${EVENTNEIGHBOR}', '${ORG}', '${CASONEIGHBOR}', 'human_replied', 'human', 'need_lead_info',
       'Pedi o numero do pedido ao Joao.', '{"trecho":"Joao respondeu"}'::jsonb)
      on conflict do nothing;
    insert into public.demandas (id, organization_id, contact_id, agent_case_id, origem, assunto, estado)
      values
      ('${REQUEST_TARGET}', '${ORG}', '${TARGET}', '${CASE_TARGET}', 'handoff',
       'Estorno da cobranca duplicada de ${NAME}', 'em_atendimento'),
      ('${DEMANDANEIGHBOR}', '${ORG}', '${NEIGHBOR}', '${CASONEIGHBOR}', 'handoff',
       'Troca de tamanho do Joao', 'em_atendimento')
      on conflict do nothing;
    -- UM AVISO POR BRAÇO do predicado polimórfico — os três braços são medidos
    -- nos produtores, não supostos (ver o cabeçalho deste arquivo).
    insert into public.agent_inbox_items
        (id, organization_id, kind, severity, title, body, ref_kind, ref_id, status)
      values
      ('${AVISOCONTACT}', '${ORG}', 'handoff', 'critical',
       'Atendimento automatico parou — assumir a conversa',
       'Motivo: ${NAME} pediu falar com uma pessoa.', 'contact', '${TARGET}', 'open'),
      ('${AVISOCONVERSATION}', '${ORG}', 'handoff', 'critical',
       'Lead com sinal de urgencia represado pelo cap de envio do numero',
       'Mensagem de ${NAME} parece relatar risco.', 'conversation', '${CONVERSATIONALVO}', 'open'),
      ('${NOTICE_CASE}', '${ORG}', 'case_stale', 'warn',
       'Um atendimento espera decisao ha mais de um dia',
       '"Cobranca duplicada de ${NAME}" esta aguardando alguem da equipe.',
       'agent_case', '${CASE_TARGET}', 'open'),
      ('${AVISONEIGHBOR}', '${ORG}', 'case_stale', 'warn',
       'Um atendimento espera decisao ha mais de um dia',
       '"Troca de tamanho do Joao" esta aguardando alguem da equipe.',
       'agent_case', '${CASONEIGHBOR}', 'open')
      on conflict do nothing;
  `);

  const alreadyAnonimo = value(`select is_anonymized from public.contacts where id = '${TARGET}';`);
  if (alreadyAnonimo !== "f") {
    throw new Error(
      `o contato da semente já está anonimizado (is_anonymized=${alreadyAnonimo}) — este arquivo ` +
        "precisa de um banco recém-aplicado. Rode `pnpm test:db`, que sobe container novo.",
    );
  }

  before = {
    titulo: fieldOfCase(CASE_TARGET, "title"),
    resumo: fieldOfCase(CASE_TARGET, "summary"),
    bloqueio: fieldOfCase(CASE_TARGET, "blocker"),
    snapshot: fieldOfCase(CASE_TARGET, "context_snapshot"),
    updatedAt: fieldOfCase(CASE_TARGET, "updated_at"),
    corpoDoEvento: fieldOfEvent(EVENTALVO, "body"),
    metadataDoEvento: fieldOfEvent(EVENTALVO, "metadata"),
    assunto: fieldOfRequest(REQUEST_TARGET, "assunto"),
    corpoDoAvisoDoCaso: fieldOfNotice(NOTICE_CASE, "body"),
  };

  result = value(
    `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`,
  );
});

describe("0280 — LGPD cascade reaches the case that AI opened", () => {
  it("CONTROL: before cascading, the name was readable in all four tables", () => {
    expect(before.titulo).toContain(NAME);
    expect(before.resumo).toContain(NAME);
    expect(before.bloqueio).toContain(NAME);
    expect(before.snapshot).toContain(NAME);
    expect(before.corpoDoEvento).toContain(NAME);
    expect(before.metadataDoEvento).toContain(NAME);
    expect(before.assunto).toContain(NAME);
    expect(before.corpoDoAvisoDoCaso).toContain(NAME);
  });

  it("the cascade COUNTED the four new tables — and did not return `already_anonymized`", () => {
    expect(result, "a cascata devolveu vazio — a sonda não leu o retorno").not.toBe("");
    const counts = JSON.parse(result) as {
      already_anonymized: boolean;
      counts: Record<string, number>;
    };
    expect(counts.already_anonymized).toBe(false);
    for (const table of ["agent_cases", "agent_case_events", "demandas", "agent_inbox_items"]) {
      expect(counts.counts[table], `a cascata não contou \`${table}\``).toBeGreaterThan(0);
    }
  });

  it("the case title becomes the holder's label", () => {
    expect(fieldOfCase(CASE_TARGET, "title")).toBe(labelOfContact());
  });

  it("summary and blocking become fixed texts", () => {

    expect(fieldOfCase(CASE_TARGET, "summary")).toBe("[resumo anonimizado]");
    expect(fieldOfCase(CASE_TARGET, "blocker")).toBe("[bloqueio anonimizado]");
  });

  it("the context that went to the model becomes `{}`", () => {


    expect(fieldOfCase(CASE_TARGET, "context_snapshot")).toBe("{}");
  });

  it("the `updated_at` of the case is NOT touched — the waterfall is not someone touching", () => {
    expect(fieldOfCase(CASE_TARGET, "updated_at")).toBe(before.updatedAt);
  });

  it("the body and metadata of the case event disappear", () => {
    expect(fieldOfEvent(EVENTALVO, "body")).toBe("<null>");
    expect(fieldOfEvent(EVENTALVO, "metadata")).toBe("{}");
  });

  it("...and what is OPERATION stands: status, opening, conversation and who touched", () => {
    expect(fieldOfCase(CASE_TARGET, "status")).toBe("awaiting_human");
    expect(fieldOfCase(CASE_TARGET, "conversation_id")).toBe(CONVERSATIONALVO);
    expect(fieldOfCase(CASE_TARGET, "opened_at")).not.toBe("<null>");
    expect(fieldOfEvent(EVENTALVO, "kind")).toBe("human_replied");
    expect(fieldOfEvent(EVENTALVO, "actor_kind")).toBe("human");
    expect(fieldOfEvent(EVENTALVO, "human_action")).toBe("need_lead_info");
    expect(fieldOfEvent(EVENTALVO, "created_at")).not.toBe("<null>");
  });

  it("the subject of the demand is deleted, and its operation remains", () => {
    expect(fieldOfRequest(REQUEST_TARGET, "assunto")).toBe("<null>");
    expect(fieldOfRequest(REQUEST_TARGET, "estado")).toBe("em_atendimento");
    expect(fieldOfRequest(REQUEST_TARGET, "origem")).toBe("handoff");
    expect(fieldOfRequest(REQUEST_TARGET, "agent_case_id")).toBe(CASE_TARGET);
  });

  it.each([
    ["contact", AVISOCONTACT],
    ["conversation", AVISOCONVERSATION],
    ["agent_case", NOTICE_CASE],
  ])(
    "the warning linked by `ref_kind=%s` is resolved, with a fixed body and without reference",
    (braco, notice) => {
      expect(fieldOfNotice(notice, "status"), `o aviso de \`${braco}\` seguiu aberto`).toBe(
        "resolved",
      );
      expect(fieldOfNotice(notice, "body")).toBe("Contato anonimizado.");
      expect(fieldOfNotice(notice, "ref_id")).toBe("<null>");
      expect(fieldOfNotice(notice, "resolved_at")).not.toBe("<null>");
    },
  );

  it("the case, event and demand of the NEIGHBOR are not touched", () => {


    expect(fieldOfCase(CASONEIGHBOR, "title")).toContain("Joao");
    expect(fieldOfEvent(EVENTNEIGHBOR, "body")).toContain("Joao");
    expect(fieldOfRequest(DEMANDANEIGHBOR, "assunto")).toContain("Joao");
  });

  it("the NEIGHBOR notice remains open and with the reference standing", () => {
    expect(fieldOfNotice(AVISONEIGHBOR, "status")).toBe("open");
    expect(fieldOfNotice(AVISONEIGHBOR, "ref_id")).toBe(CASONEIGHBOR);
  });

  it("running again is no-op — `already_anonymized` and nothing changes", () => {
    const second = value(
      `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`,
    );
    expect((JSON.parse(second) as { already_anonymized: boolean }).already_anonymized).toBe(true);


    expect(fieldOfCase(CASE_TARGET, "title")).toBe(labelOfContact());
    expect(fieldOfCase(CASE_TARGET, "updated_at")).toBe(before.updatedAt);
  });
});
