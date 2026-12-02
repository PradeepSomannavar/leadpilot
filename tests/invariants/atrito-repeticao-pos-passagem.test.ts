import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_MANAGER, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

const ORG_VIZ = "b1b10000-0000-4000-8000-000000000001";
const SESSION_VIZ = "b1b10000-0000-4000-8000-0000000000ff";


const CT_REPETIU = "b1b11111-0000-4000-8000-000000000001";
const CT_CHANGED = "b1b11111-0000-4000-8000-000000000002";
const CT_SILENT = "b1b11111-0000-4000-8000-000000000003";
const CT_TARDE = "b1b11111-0000-4000-8000-000000000004";
const CT_VIZ = "b1b11111-0000-4000-8000-000000000005";

const CV_REPETIU = "b1b12222-0000-4000-8000-000000000001";
const CV_CHANGED = "b1b12222-0000-4000-8000-000000000002";
const CV_SILENT = "b1b12222-0000-4000-8000-000000000003";
const CV_TARDE = "b1b12222-0000-4000-8000-000000000004";
const CV_VIZ = "b1b12222-0000-4000-8000-000000000005";


const OF = "2026-05-01T00:00:00Z";
const UNTIL = "2026-06-01T00:00:00Z";
const HANDOFF_IN = "2026-05-10T12:00:00Z";

const SPEECH_ORIGINAL = "preciso trocar o produto que comprou com defeito na semana passada";

const SPEECH_REPEATED = "preciso trocar o produto que comprou com defeito na semana passada mesmo";

const SPEECH_DIFFERENT = "qual horario voces abrem amanha";

function atrito(userId: string, org: string): Record<string, Record<string, number | null>> {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select public.fn_atrito_metrics('${org}'::uuid, '${OF}'::timestamptz, '${UNTIL}'::timestamptz);
  `);
  return JSON.parse(lastLine(out));
}

function scenario(input: {
  contato: string;
  conversa: string;
  nome: string;
  falaDepois: string | null;
  depoisEm?: string;
}): string {
  const after =
    input.falaDepois === null
      ? ""
      : `insert into public.messages
           (organization_id, conversation_id, channel_session_id, contact_id, type,
            direction, status, sent_via, body, sent_at)
         values ('${GOV_ORG}', '${input.conversa}', '${GOV_SESSION}', '${input.contato}', 'text',
                 'inbound', 'received', 'ai', '${input.falaDepois}',
                 '${input.depoisEm ?? "2026-05-10T13:00:00Z"}');`;
  return `
    insert into public.contacts (id, organization_id, display_name)
      values ('${input.contato}', '${GOV_ORG}', '${input.nome}');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${input.conversa}', '${GOV_ORG}', '${input.contato}', '${GOV_SESSION}', 'open');
    -- A fala ANTES: e o cliente teve resposta no meio, senao ela nao seria o que
    -- a passagem deixou para tras.
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type,
       direction, status, sent_via, body, sent_at)
    values ('${GOV_ORG}', '${input.conversa}', '${GOV_SESSION}', '${input.contato}', 'text',
            'inbound', 'received', 'ai', '${SPEECH_ORIGINAL}', '2026-05-10T11:00:00Z');
    insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body, criado_em)
    values ('${GOV_ORG}', '${input.contato}', '${input.conversa}', 'engine', 'pedido_explicito',
            'requested_human', 'a narrativa da passagem', '${HANDOFF_IN}');
    ${after}
  `;
}

beforeAll(() => {
  seedGov();


  sql(`
    delete from public.passagens_de_atendimento
     where conversation_id in ('${CV_REPETIU}','${CV_CHANGED}','${CV_SILENT}','${CV_TARDE}','${CV_VIZ}');
    delete from public.messages
     where conversation_id in ('${CV_REPETIU}','${CV_CHANGED}','${CV_SILENT}','${CV_TARDE}','${CV_VIZ}');
    delete from public.conversations
     where id in ('${CV_REPETIU}','${CV_CHANGED}','${CV_SILENT}','${CV_TARDE}','${CV_VIZ}');
    delete from public.contacts
     where id in ('${CT_REPETIU}','${CT_CHANGED}','${CT_SILENT}','${CT_TARDE}','${CT_VIZ}');
    delete from public.channel_sessions where id = '${SESSION_VIZ}';
    delete from public.organizations where id = '${ORG_VIZ}';
  `);

  sql(
    scenario({
      contato: CT_REPETIU,
      conversa: CV_REPETIU,
      nome: "Repetiu",
      falaDepois: SPEECH_REPEATED,
    }),
  );
  sql(
    scenario({
      contato: CT_CHANGED,
      conversa: CV_CHANGED,
      nome: "Mudou de assunto",
      falaDepois: SPEECH_DIFFERENT,
    }),
  );
  sql(scenario({ contato: CT_SILENT, conversa: CV_SILENT, nome: "Calado", falaDepois: null }));


  sql(
    scenario({
      contato: CT_TARDE,
      conversa: CV_TARDE,
      nome: "Voltou tarde",
      falaDepois: SPEECH_REPEATED,
      depoisEm: "2026-05-11T18:00:00Z",
    }),
  );



  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_VIZ}', 'atrito-passagem-viz', 'Vizinha Passagem', 'Vizinha');
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION_VIZ}', '${ORG_VIZ}', 'atrito-passagem-viz', '\\x00'::bytea);
    insert into public.contacts (id, organization_id, display_name)
      values ('${CT_VIZ}', '${ORG_VIZ}', 'Contato Vizinho');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CV_VIZ}', '${ORG_VIZ}', '${CT_VIZ}', '${SESSION_VIZ}', 'open');
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type,
       direction, status, sent_via, body, sent_at)
    values ('${ORG_VIZ}', '${CV_VIZ}', '${SESSION_VIZ}', '${CT_VIZ}', 'text',
            'inbound', 'received', 'ai', '${SPEECH_ORIGINAL}', '2026-05-10T11:00:00Z');
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type,
       direction, status, sent_via, body, sent_at)
    values ('${ORG_VIZ}', '${CV_VIZ}', '${SESSION_VIZ}', '${CT_VIZ}', 'text',
            'inbound', 'received', 'ai', '${SPEECH_REPEATED}', '2026-05-10T13:00:00Z');
    insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body, criado_em)
    values ('${ORG_VIZ}', '${CT_VIZ}', '${CV_VIZ}', 'engine', 'pedido_explicito',
            'requested_human', 'a narrativa da vizinha', '${HANDOFF_IN}');
  `);

  const plantadas = lastLine(
    sql(
      `select count(*) from public.passagens_de_atendimento
        where conversation_id in ('${CV_REPETIU}','${CV_CHANGED}','${CV_SILENT}','${CV_TARDE}','${CV_VIZ}');`,
    ),
  ).trim();
  if (plantadas !== "5") {
    throw new Error(`a semente plantou ${plantadas} passagens, e deveriam ser 5`);
  }
});

describe("fn_atrito_metrics — repeat after pass", () => {
  const metrics = () => atrito(GOV_MANAGER, GOV_ORG).cliente!;

  it("VACUITY CONTROL: both keys exist in the payload", () => {
    const c = metrics();
    expect(Object.keys(c)).toContain("repeticao_pos_passagem");
    expect(Object.keys(c)).toContain("passagens_medidas");
  });

  it("the customer who repeated almost the same phrase COUNTS", () => {
    expect(metrics().repeticao_pos_passagem).toBe(1);
  });

  it("whoever came back with ANOTHER subject does not count as a repeat", () => {
    const c = metrics();
    expect(c.repeticao_pos_passagem).toBe(1);
    expect(c.passagens_medidas).toBe(2);
  });

  it("without new speech afterwards, the passage is OUTSIDE the denominator", () => {


    const c = metrics();
    expect(c.passagens_medidas).toBe(2);
  });

  it("speaks 30h later is OUTSIDE the 24h window — the ruler is fixed", () => {
    const c = metrics();
    expect(c.passagens_medidas).toBe(2);
    expect(c.repeticao_pos_passagem).toBe(1);
  });

  it("the passage from the NEIGHBOR organization does not enter into this account", () => {
    const c = metrics();
    expect(c.passagens_medidas).toBe(2);
  });

  it("organization without any passage returns ZERO in the denominator — and the edge translates it into `—`", () => {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GOV_MANAGER}"}', false);
      select public.fn_atrito_metrics('${GOV_ORG}'::uuid,
        '2026-01-01T00:00:00Z'::timestamptz, '2026-02-01T00:00:00Z'::timestamptz);
    `);
    const c = (JSON.parse(lastLine(out)) as Record<string, Record<string, number>>).cliente!;
    expect(c.passagens_medidas).toBe(0);
    expect(c.repeticao_pos_passagem).toBe(0);
  });
});
