import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const ORG = "06570000-0000-4000-8000-000000000001";
const SESSION = "06570000-1111-4000-8000-000000000001";
const TARGET = "06570000-2222-4000-8000-000000000001";
const NEIGHBOR = "06570000-2222-4000-8000-000000000002";
const CONVERSATIONALVO = "06570000-3333-4000-8000-000000000001";
const CONVERSATIONNEIGHBOR = "06570000-3333-4000-8000-000000000002";
const CASE_TARGET = "06570000-4444-4000-8000-000000000001";
const MESSAGEALVO = "06570000-5555-4000-8000-000000000001";
const MESSAGENEIGHBOR = "06570000-5555-4000-8000-000000000002";

const ORG_OF_OUT = "06570000-9999-4000-8000-000000000001";
const SESSIONDEFORA = "06570000-9999-4000-8000-000000000002";
const CONTACTDEFORA = "06570000-9999-4000-8000-000000000003";
const CONVERSATIONDEFORA = "06570000-9999-4000-8000-000000000004";
const MESSAGEDEFORA = "06570000-9999-4000-8000-000000000005";

const NAME = "Beatriz Camargo";
const TEL = "+5511988887777";

const LABEL_THAT_DERIVES_OF_ID = `Cliente Anonimizado #${TARGET.slice(0, 8)}`;


function value(query: string): string {
  const output = sql(query).trim();
  return output.split("\n").at(-1) ?? "";
}

function field(query: string): string {
  return value(`select coalesce((${query})::text, '<null>')`);
}

function label(): string {
  return value(`select name from public.contacts where id = '${TARGET}';`);
}


interface Before {
  rotuloDoContato: string;
  corpoDaMensagem: string;
  externalIdDaMensagem: string;
  tituloDoCaso: string;
}
let before: Before;

let result: string;

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values
        ('${ORG}', 'lgpd-0657', 'LGPD 0657', 'LGPD 0657'),
        ('${ORG_OF_OUT}', 'lgpd-0657-fora', 'LGPD 0657 Fora', 'LGPD 0657 Fora')
      on conflict do nothing;
    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values
          ('${SESSION}', '${ORG}', 'lgpd-0657', '\\x00'::bytea),
          ('${SESSIONDEFORA}', '${ORG_OF_OUT}', 'lgpd-0657-fora', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, name, display_name, email, phone_number) values
      ('${TARGET}',          '${ORG}',         '${NAME}', '${NAME}', 'bea@exemplo.test', '${TEL}'),
      ('${NEIGHBOR}',       '${ORG}',         'Joao Pereira', 'Joao Pereira', null, '+5511911112222'),
      ('${CONTACTDEFORA}','${ORG_OF_OUT}', '${NAME}', '${NAME}', null, '${TEL}')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSATIONALVO}',    '${ORG}',         '${TARGET}',          '${SESSION}',       'open'),
      ('${CONVERSATIONNEIGHBOR}', '${ORG}',         '${NEIGHBOR}',       '${SESSION}',       'open'),
      ('${CONVERSATIONDEFORA}', '${ORG_OF_OUT}', '${CONTACTDEFORA}','${SESSIONDEFORA}','open')
      on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker, status)
      values
        ('${CASE_TARGET}', '${ORG}', '${CONVERSATIONALVO}',
         'Cobranca duplicada de ${NAME}',
         '${NAME} diz que o boleto foi pago duas vezes.',
         'pagamento em duplicidade pedido revisao humana', 'awaiting_human')
      on conflict do nothing;
    -- \`external_id\` é o TELEFONE no inbound e o id do provider no outbound. Os dois
    -- braços entram: a medição é da coluna, não de um lado dela.
    insert into public.messages
        (id, organization_id, conversation_id, channel_session_id, contact_id,
         type, direction, status, sent_via, body, external_id, sent_at)
      values
        ('${MESSAGEALVO}', '${ORG}', '${CONVERSATIONALVO}', '${SESSION}', '${TARGET}',
         'text', 'inbound', 'received', 'ai', 'oi, eu sou a ${NAME}', '${TEL}', '2026-09-01T10:00:00Z'),
        ('${MESSAGENEIGHBOR}', '${ORG}', '${CONVERSATIONNEIGHBOR}', '${SESSION}', '${NEIGHBOR}',
         'text', 'inbound', 'received', 'ai', 'vizinho continua legivel', '+5511911112222', '2026-09-01T11:00:00Z'),
        ('${MESSAGEDEFORA}', '${ORG_OF_OUT}', '${CONVERSATIONDEFORA}', '${SESSIONDEFORA}', '${CONTACTDEFORA}',
         'text', 'inbound', 'received', 'ai', 'a ${NAME} de outra org', '${TEL}', '2026-09-01T12:00:00Z')
      on conflict (id) do nothing;
  `);

  before = {
    rotuloDoContato: value(`select name from public.contacts where id = '${TARGET}';`),
    corpoDaMensagem: field(
      `select body from public.messages where id = '${MESSAGEALVO}'`,
    ),
    externalIdDaMensagem: field(
      `select external_id from public.messages where id = '${MESSAGEALVO}'`,
    ),
    tituloDoCaso: field(`select title from public.agent_cases where id = '${CASE_TARGET}'`),
  };

  result = value(
    `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`,
  );
});

describe("the anonymized label is opaque and the external_id leaves messages (#2342)", () => {
  it("VACUITY CONTROL: Before cascading, contact, case and external_id were readable", () => {
    expect(before.rotuloDoContato).toBe(NAME);
    expect(before.corpoDaMensagem).toContain(NAME);
    expect(before.externalIdDaMensagem).toBe(TEL);
    expect(before.tituloDoCaso).toContain(NAME);
    expect(result, "a cascata devolveu vazio — a sonda não leu o retorno").not.toBe("");
  });

  it("the label has the old format, and NO part of the id", () => {
    expect(label()).toMatch(/^Cliente Anonimizado #[0-9a-f]{8}$/);
    expect(label(), "o rótulo ainda é o id do contato encurtado").not.toBe(LABEL_THAT_DERIVES_OF_ID);
  });

  it("the same label is on the contact and in the case of AI — the pointer remains closed", () => {
    expect(field(`select title from public.agent_cases where id = '${CASE_TARGET}'`)).toBe(label());
  });

  it("`messages.external_id` exited, and the line REMAINS with status and conversation intact", () => {
    expect(field(`select external_id from public.messages where id = '${MESSAGEALVO}'`)).toBe(
      "<null>",
    );
    expect(field(`select body from public.messages where id = '${MESSAGEALVO}'`)).toBe(
      "[mensagem anonimizada]",
    );
    expect(field(`select status from public.messages where id = '${MESSAGEALVO}'`)).toBe(
      "received",
    );
    expect(field(`select conversation_id from public.messages where id = '${MESSAGEALVO}'`)).toBe(
      CONVERSATIONALVO,
    );
    expect(field(`select direction from public.messages where id = '${MESSAGEALVO}'`)).toBe(
      "inbound",
    );
  });

  it("contact from ANOTHER organization with the SAME phone number could not be reached", () => {
    expect(field(`select name from public.contacts where id = '${CONTACTDEFORA}'`)).toBe(NAME);
    expect(field(`select external_id from public.messages where id = '${MESSAGEDEFORA}'`)).toBe(
      TEL,
    );
    expect(field(`select body from public.messages where id = '${MESSAGEDEFORA}'`)).toContain(
      NAME,
    );
  });

  it("the neighbor from the same organization is still standing", () => {
    expect(field(`select name from public.contacts where id = '${NEIGHBOR}'`)).toBe("Joao Pereira");
    expect(field(`select external_id from public.messages where id = '${MESSAGENEIGHBOR}'`)).toBe(
      "+5511911112222",
    );
    expect(field(`select body from public.messages where id = '${MESSAGENEIGHBOR}'`)).toBe(
      "vizinho continua legivel",
    );
  });

  it("running again is no-op — and the label does NOT change", () => {
    const labelBefore = label();
    const second = value(
      `select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`,
    );
    expect((JSON.parse(second) as { already_anonymized: boolean }).already_anonymized).toBe(true);


    expect(label()).toBe(labelBefore);
    expect(field(`select title from public.agent_cases where id = '${CASE_TARGET}'`)).toBe(labelBefore);
  });

  it("two anonymized contacts do not share a label", () => {
    sql(`
      insert into public.contacts (id, organization_id, name, display_name)
        values ('06570000-2222-4000-8000-000000000009', '${ORG}', 'Outro Titular', 'Outro Titular')
        on conflict do nothing;
      select public.fn_lgpd_cascade_redact_contact(
        '${ORG}', '06570000-2222-4000-8000-000000000009', gen_random_uuid());
    `);
    const secondLocal = value(
      `select name from public.contacts where id = '06570000-2222-4000-8000-000000000009';`,
    );
    expect(secondLocal).toMatch(/^Cliente Anonimizado #[0-9a-f]{8}$/);
    expect(secondLocal, "dois titulares diferentes saíram com o mesmo rótulo").not.toBe(label());
  });
});
