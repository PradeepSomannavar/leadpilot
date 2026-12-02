import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02810001-0000-4000-8000-000000000001";
const SESSION = "02810001-2222-4000-8000-000000000001";
const TARGET = "02810001-3333-4000-8000-000000000001";
const NEIGHBOR = "02810001-3333-4000-8000-000000000002";
const CONVERSATIONALVO = "02810001-4444-4000-8000-000000000001";
const CONVERSATIONNEIGHBOR = "02810001-4444-4000-8000-000000000002";
const CASE_TARGET = "02810001-5555-4000-8000-000000000001";
const CASONEIGHBOR = "02810001-5555-4000-8000-000000000002";
const SHIFT_TARGET = "02810001-6666-4000-8000-000000000001";
const TURNONEIGHBOR = "02810001-6666-4000-8000-000000000002";

const QUESTION = "O cliente Fulano de Tal já tinha pedido isso antes?";
const RESPONSE = "Sim — Fulano pediu o mesmo desconto em março.";


function value(query: string): string {
  return sql(query).trim().split("\n").at(-1) ?? "";
}

function field(turnId: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.agent_case_chat_messages
      where organization_id = '${ORG}' and turn_id = '${turnId}' and author_kind = 'human';`,
  );
}

let before: { pergunta: string; resposta: string; vizinho: string };
let result: string;
let stampOfFirstRound: string;

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'chat-0281-lgpd', 'Chat 0281 LGPD', 'Chat 0281 LGPD')
      on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'chat-0281-lgpd', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, display_name) values
      ('${TARGET}',    '${ORG}', 'Fulano de Tal'),
      ('${NEIGHBOR}', '${ORG}', 'Beltrano Vizinho')
      on conflict do nothing;
    -- Um contato por conversa: uniq_conversations_1to1_per_contact_session
    -- admite UMA conversa 1:1 por (org, contato, sessão).
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSATIONALVO}',    '${ORG}', '${TARGET}',    '${SESSION}', 'open'),
      ('${CONVERSATIONNEIGHBOR}', '${ORG}', '${NEIGHBOR}', '${SESSION}', 'open')
      on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker) values
      ('${CASE_TARGET}',    '${ORG}', '${CONVERSATIONALVO}',    'Caso do alvo',    'Resumo', 'Bloqueio'),
      ('${CASONEIGHBOR}', '${ORG}', '${CONVERSATIONNEIGHBOR}', 'Caso do vizinho', 'Resumo', 'Bloqueio')
      on conflict do nothing;
    insert into public.agent_case_chat_messages
        (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body)
      select * from (values
        ('${ORG}'::uuid, '${CASE_TARGET}'::uuid, '${CONVERSATIONALVO}'::uuid, '${TARGET}'::uuid,
         '${SHIFT_TARGET}'::uuid, 'human', '${QUESTION}'),
        ('${ORG}'::uuid, '${CASE_TARGET}'::uuid, '${CONVERSATIONALVO}'::uuid, '${TARGET}'::uuid,
         '${SHIFT_TARGET}'::uuid, 'ai', '${RESPONSE}'),
        ('${ORG}'::uuid, '${CASONEIGHBOR}'::uuid, '${CONVERSATIONNEIGHBOR}'::uuid, '${NEIGHBOR}'::uuid,
         '${TURNONEIGHBOR}'::uuid, 'human', 'A deliberação sobre o vizinho continua legível.')
      ) as s(organization_id, case_id, conversation_id, contact_id, turn_id, author_kind, body)
       where not exists (select 1 from public.agent_case_chat_messages
                          where organization_id = '${ORG}' and turn_id = '${SHIFT_TARGET}');
  `);

  const alreadyAnonimo = value(`select is_anonymized from public.contacts where id = '${TARGET}';`);
  if (alreadyAnonimo !== "f") {
    throw new Error(
      `o contato da semente já está anonimizado (is_anonymized=${alreadyAnonimo}) — este arquivo ` +
        "precisa de um banco recém-aplicado. Rode `pnpm test:db`, que sobe container novo.",
    );
  }

  before = {
    pergunta: field(SHIFT_TARGET, "body"),
    resposta: value(
      `select coalesce(body, '<null>') from public.agent_case_chat_messages
        where organization_id = '${ORG}' and turn_id = '${SHIFT_TARGET}' and author_kind = 'ai';`,
    ),
    vizinho: field(TURNONEIGHBOR, "body"),
  };

  result = value(
    `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`,
  );
  stampOfFirstRound = field(SHIFT_TARGET, "redacted_at");
});

describe("0281 — LGPD cascade reaches case conversation", () => {
  it("VACUITY CONTROL: text was readable BEFORE", () => {


    expect(before.pergunta).toBe(QUESTION);
    expect(before.resposta).toBe(RESPONSE);
    expect(before.vizinho).toContain("vizinho continua legível");
  });

  it("the cascade COUNTED the table in `counts` that goes to the audit", () => {
    const counts = JSON.parse(result) as {
      already_anonymized: boolean;
      counts: Record<string, number>;
    };
    expect(counts.already_anonymized).toBe(false);
    expect(
      counts.counts.agent_case_chat_messages,
      "a cascata não contou `agent_case_chat_messages` — o passo saiu da função",
    ).toBe(2);
  });

  it("the question and answer become null, and the stamp is filled", () => {
    expect(field(SHIFT_TARGET, "body")).toBe("<null>");
    expect(
      value(`select coalesce(body, '<null>') from public.agent_case_chat_messages
              where organization_id = '${ORG}' and turn_id = '${SHIFT_TARGET}' and author_kind = 'ai';`),
    ).toBe("<null>");
    expect(stampOfFirstRound).not.toBe("<null>");
  });

  it("the LINE remains standing — what is deleted is the text, not the operation", () => {


    const rows = value(
      `select count(*) from public.agent_case_chat_messages
        where organization_id = '${ORG}' and case_id = '${CASE_TARGET}';`,
    );
    expect(Number(rows)).toBe(2);
    expect(field(SHIFT_TARGET, "author_kind")).toBe("human");
  });

  it("the NEIGHBOR is not touched — the predicate cuts through the holder", () => {


    expect(field(TURNONEIGHBOR, "body")).toContain("vizinho continua legível");
    expect(field(TURNONEIGHBOR, "redacted_at")).toBe("<null>");
  });

  it("running again is NO-OP: the stamp does not move", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    expect(field(SHIFT_TARGET, "redacted_at")).toBe(stampOfFirstRound);
  });
});
