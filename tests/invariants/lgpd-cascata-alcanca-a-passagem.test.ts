import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "02910001-0000-4000-8000-000000000001";
const SESSION = "02910001-2222-4000-8000-000000000001";
const TARGET = "02910001-3333-4000-8000-000000000001";
const NEIGHBOR = "02910001-3333-4000-8000-000000000002";
const CONVERSATIONALVO = "02910001-4444-4000-8000-000000000001";
const CONVERSATIONNEIGHBOR = "02910001-4444-4000-8000-000000000002";
const HANDOFF_TARGET = "02910001-7777-4000-8000-000000000001";
const PASSAGEMNEIGHBOR = "02910001-7777-4000-8000-000000000002";

const TITULO = "Fulano de Tal quer cancelar o plano";
const BODY = "Por que a IA passou: O cliente pediu para falar com uma pessoa. Fulano ja tinha ligado.";
const CITATION = "quero falar com um humano agora, ja pedi isso pro Fulano ontem";
const WRITTEN = "o Fulano ficou bravo comigo";


function value(query: string): string {
  return sql(query).trim().split("\n").at(-1) ?? "";
}

function field(handoffId: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.passagens_de_atendimento
      where organization_id = '${ORG}' and id = '${handoffId}';`,
  );
}

let before: { title: string; body: string; notes: string; vizinho: string };
let result: string;
let label: string;

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'passagem-0291-lgpd', 'Passagem 0291 LGPD', 'Passagem 0291 LGPD')
      on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'passagem-0291-lgpd', '\\x00'::bytea);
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
    -- last_handoff_reason preenchido de propósito: ele é o motivo CRU que
    -- sobrevivia na conversa depois da anonimização, e o passo 2 da cascata
    -- passa a zerá-lo (migration 0291).
    -- (sem crase nesta prosa: o bloco inteiro é um template literal de JS.)
    update public.conversations set last_handoff_reason = 'requested_human'
      where organization_id = '${ORG}' and id in ('${CONVERSATIONALVO}', '${CONVERSATIONNEIGHBOR}');

    insert into public.passagens_de_atendimento
        (id, organization_id, contact_id, conversation_id, motor, origem, motivo_codigo,
         title, body, notes, content, tentativas, cliente_avisado, aviso_motivo_codigo)
      select * from (values
        ('${HANDOFF_TARGET}'::uuid, '${ORG}'::uuid, '${TARGET}'::uuid, '${CONVERSATIONALVO}'::uuid,
         'engine', 'ferramenta_do_modelo', 'requested_human',
         '${TITULO}', '${BODY}', '${CITATION}', '${WRITTEN}',
         '[{"o_que":"expliquei a cobranca do Fulano"}]'::jsonb, false, 'falhou_no_envio'),
        ('${PASSAGEMNEIGHBOR}'::uuid, '${ORG}'::uuid, '${NEIGHBOR}'::uuid, '${CONVERSATIONNEIGHBOR}'::uuid,
         'crm', 'sentimento', 'low_sentiment',
         'O briefing do vizinho continua legivel', 'O briefing do vizinho continua legivel',
         'palavras do vizinho', 'escrito sobre o vizinho',
         '[{"o_que":"tentei com o vizinho"}]'::jsonb, true, null)
      ) as s(id, organization_id, contact_id, conversation_id, motor, origem, motivo_codigo,
             title, body, notes, content, tentativas, cliente_avisado, aviso_motivo_codigo)
       where not exists (select 1 from public.passagens_de_atendimento
                          where organization_id = '${ORG}' and id = '${HANDOFF_TARGET}');
  `);

  const alreadyAnonimo = value(`select is_anonymized from public.contacts where id = '${TARGET}';`);
  if (alreadyAnonimo !== "f") {
    throw new Error(
      `o contato da semente já está anonimizado (is_anonymized=${alreadyAnonimo}) — este arquivo ` +
        "precisa de um banco recém-aplicado. Rode `pnpm test:db`, que sobe container novo.",
    );
  }

  before = {
    title: field(HANDOFF_TARGET, "title"),
    body: field(HANDOFF_TARGET, "body"),
    notes: field(HANDOFF_TARGET, "notes"),
    vizinho: field(PASSAGEMNEIGHBOR, "body"),
  };

  result = value(
    `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`,
  );
  label = value(`select name from public.contacts where id = '${TARGET}';`);
});

describe("0291 — LGPD cascade reaches human transition", () => {
  it("VACUITY CONTROL: text was readable BEFORE", () => {


    expect(before.title).toBe(TITULO);
    expect(before.body).toBe(BODY);
    expect(before.notes).toBe(CITATION);
    expect(before.vizinho).toContain("vizinho continua legivel");
  });

  it("the cascade COUNTED the table in `counts` that goes to the audit", () => {
    const counts = JSON.parse(result) as {
      already_anonymized: boolean;
      counts: Record<string, number>;
    };
    expect(counts.already_anonymized).toBe(false);
    expect(
      counts.counts.passagens_de_atendimento,
      "a cascata não contou `passagens_de_atendimento` — o passo saiu da função",
    ).toBe(1);
  });

  it("`body` receives the LABEL — never `null`, because the column is mandatory", () => {
    expect(field(HANDOFF_TARGET, "body")).toBe(label);
    expect(label).toMatch(/^Cliente Anonimizado #[0-9a-f]{8}$/);
    expect(label, "o rótulo ainda deriva do id do contato").not.toBe(
      `Cliente Anonimizado #${TARGET.slice(0, 8)}`,
    );
  });

  it("`title`, `notes` and `content` become null, and `tentativas` empties", () => {
    expect(field(HANDOFF_TARGET, "title")).toBe("<null>");
    expect(field(HANDOFF_TARGET, "notes"), "a citação literal do cliente sobreviveu").toBe("<null>");
    expect(field(HANDOFF_TARGET, "content")).toBe("<null>");
    expect(field(HANDOFF_TARGET, "tentativas")).toBe("[]");
  });

  it("the OPERATION remains standing — what is erased is the text", () => {
    expect(field(HANDOFF_TARGET, "motor")).toBe("engine");
    expect(field(HANDOFF_TARGET, "origem")).toBe("ferramenta_do_modelo");
    expect(field(HANDOFF_TARGET, "motivo_codigo")).toBe("requested_human");


    expect(field(HANDOFF_TARGET, "cliente_avisado")).toBe("false");
    expect(field(HANDOFF_TARGET, "aviso_motivo_codigo")).toBe("falhou_no_envio");
    expect(field(HANDOFF_TARGET, "criado_em")).not.toBe("<null>");
  });

  it("the CRU reason in the conversation is also reset (`last_handoff_reason`)", () => {
    expect(
      value(`select coalesce(last_handoff_reason, '<null>') from public.conversations
              where organization_id = '${ORG}' and id = '${CONVERSATIONALVO}';`),
    ).toBe("<null>");

    expect(
      value(`select coalesce(last_handoff_reason, '<null>') from public.conversations
              where organization_id = '${ORG}' and id = '${CONVERSATIONNEIGHBOR}';`),
    ).toBe("requested_human");
  });

  it("the NEIGHBOR is not touched — the predicate cuts through the holder", () => {
    expect(field(PASSAGEMNEIGHBOR, "body")).toContain("vizinho continua legivel");
    expect(field(PASSAGEMNEIGHBOR, "notes")).toBe("palavras do vizinho");
    expect(field(PASSAGEMNEIGHBOR, "tentativas")).toContain("tentei com o vizinho");
  });

  it("running again is NO-OP: the text remains erased and nothing pops", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
    expect(field(HANDOFF_TARGET, "body")).toBe(label);
    expect(field(HANDOFF_TARGET, "title")).toBe("<null>");
  });
});
