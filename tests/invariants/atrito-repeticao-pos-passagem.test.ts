import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_MANAGER, GOV_SESSION, lastLine, seedGov, sql } from "./gov-helpers";

const ORG_VIZ = "b1b10000-0000-4000-8000-000000000001";
const SESSION_VIZ = "b1b10000-0000-4000-8000-0000000000ff";

/** Um contato por conversa: conversations tem unique (org, contato, sessao). */
const CT_REPETIU = "b1b11111-0000-4000-8000-000000000001";
const CT_MUDOU = "b1b11111-0000-4000-8000-000000000002";
const CT_CALADO = "b1b11111-0000-4000-8000-000000000003";
const CT_TARDE = "b1b11111-0000-4000-8000-000000000004";
const CT_VIZ = "b1b11111-0000-4000-8000-000000000005";

const CV_REPETIU = "b1b12222-0000-4000-8000-000000000001";
const CV_MUDOU = "b1b12222-0000-4000-8000-000000000002";
const CV_CALADO = "b1b12222-0000-4000-8000-000000000003";
const CV_TARDE = "b1b12222-0000-4000-8000-000000000004";
const CV_VIZ = "b1b12222-0000-4000-8000-000000000005";

/** Janela FIXA — nada depende de now(), então a fixture não envelhece. */
const DE = "2026-05-01T00:00:00Z";
const ATE = "2026-06-01T00:00:00Z";
const PASSAGEM_EM = "2026-05-10T12:00:00Z";

const FALA_ORIGINAL = "preciso trocar o produto que comprou com defeito na semana passada";
/** Quase igual: Jaccard acima de 0.7. */
const FALA_REPETIDA = "preciso trocar o produto que comprou com defeito na semana passada mesmo";
/** Outro vocabulário sobre o mesmo tema: abaixo do limiar, de propósito. */
const FALA_DIFERENTE = "qual horario voces abrem amanha";

function atritoComo(userId: string, org: string): Record<string, Record<string, number | null>> {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select public.fn_atrito_metrics('${org}'::uuid, '${DE}'::timestamptz, '${ATE}'::timestamptz);
  `);
  return JSON.parse(lastLine(out));
}

function cenario(input: {
  contato: string;
  conversa: string;
  nome: string;
  falaDepois: string | null;
  depoisEm?: string;
}): string {
  const depois =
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
            'inbound', 'received', 'ai', '${FALA_ORIGINAL}', '2026-05-10T11:00:00Z');
    insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body, criado_em)
    values ('${GOV_ORG}', '${input.contato}', '${input.conversa}', 'engine', 'pedido_explicito',
            'requested_human', 'a narrativa da passagem', '${PASSAGEM_EM}');
    ${depois}
  `;
}

beforeAll(() => {
  seedGov();
  // Limpeza antes, e na ordem inversa das FKs: fixture antiga de outra corrida
  // mascara o que esta mede.
  sql(`
    delete from public.passagens_de_atendimento
     where conversation_id in ('${CV_REPETIU}','${CV_MUDOU}','${CV_CALADO}','${CV_TARDE}','${CV_VIZ}');
    delete from public.messages
     where conversation_id in ('${CV_REPETIU}','${CV_MUDOU}','${CV_CALADO}','${CV_TARDE}','${CV_VIZ}');
    delete from public.conversations
     where id in ('${CV_REPETIU}','${CV_MUDOU}','${CV_CALADO}','${CV_TARDE}','${CV_VIZ}');
    delete from public.contacts
     where id in ('${CT_REPETIU}','${CT_MUDOU}','${CT_CALADO}','${CT_TARDE}','${CT_VIZ}');
    delete from public.channel_sessions where id = '${SESSION_VIZ}';
    delete from public.organizations where id = '${ORG_VIZ}';
  `);

  sql(
    cenario({
      contato: CT_REPETIU,
      conversa: CV_REPETIU,
      nome: "Repetiu",
      falaDepois: FALA_REPETIDA,
    }),
  );
  sql(
    cenario({
      contato: CT_MUDOU,
      conversa: CV_MUDOU,
      nome: "Mudou de assunto",
      falaDepois: FALA_DIFERENTE,
    }),
  );
  sql(cenario({ contato: CT_CALADO, conversa: CV_CALADO, nome: "Calado", falaDepois: null }));
  // Fala 30 h depois: fora da janela de 24 h. Sem este cenario, alargar a janela
  // no SQL passaria despercebido.
  sql(
    cenario({
      contato: CT_TARDE,
      conversa: CV_TARDE,
      nome: "Voltou tarde",
      falaDepois: FALA_REPETIDA,
      depoisEm: "2026-05-11T18:00:00Z",
    }),
  );

  // A VIZINHA, com o cenario que MAIS conta: se o escopo vazar, o numero dela
  // aparece no painel desta organizacao.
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
            'inbound', 'received', 'ai', '${FALA_ORIGINAL}', '2026-05-10T11:00:00Z');
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type,
       direction, status, sent_via, body, sent_at)
    values ('${ORG_VIZ}', '${CV_VIZ}', '${SESSION_VIZ}', '${CT_VIZ}', 'text',
            'inbound', 'received', 'ai', '${FALA_REPETIDA}', '2026-05-10T13:00:00Z');
    insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body, criado_em)
    values ('${ORG_VIZ}', '${CT_VIZ}', '${CV_VIZ}', 'engine', 'pedido_explicito',
            'requested_human', 'a narrativa da vizinha', '${PASSAGEM_EM}');
  `);

  const plantadas = lastLine(
    sql(
      `select count(*) from public.passagens_de_atendimento
        where conversation_id in ('${CV_REPETIU}','${CV_MUDOU}','${CV_CALADO}','${CV_TARDE}','${CV_VIZ}');`,
    ),
  ).trim();
  if (plantadas !== "5") {
    throw new Error(`a semente plantou ${plantadas} passagens, e deveriam ser 5`);
  }
});

describe("fn_atrito_metrics — repetição depois da passagem", () => {
  const metrics = () => atritoComo(GOV_MANAGER, GOV_ORG).cliente!;

  it("CONTROLE DE VACUIDADE: as duas chaves existem no payload", () => {
    const c = metrics();
    expect(Object.keys(c)).toContain("repeticao_pos_passagem");
    expect(Object.keys(c)).toContain("passagens_medidas");
  });

  it("o cliente que repetiu quase a mesma frase CONTA", () => {
    expect(metrics().repeticao_pos_passagem).toBe(1);
  });

  it("quem voltou com OUTRO assunto não conta como repetição", () => {
    const c = metrics();
    expect(c.repeticao_pos_passagem).toBe(1);
    expect(c.passagens_medidas).toBe(2);
  });

  it("sem fala nova depois, a passagem fica FORA do denominador", () => {
    // Contá-la como "não repetiu" inflaria o número para o lado bonito: ninguém
    // repetiu porque ninguém falou, não porque o briefing funcionou.
    const c = metrics();
    expect(c.passagens_medidas).toBe(2);
  });

  it("fala 30h depois está FORA da janela de 24h — a régua é fixa", () => {
    const c = metrics();
    expect(c.passagens_medidas).toBe(2);
    expect(c.repeticao_pos_passagem).toBe(1);
  });

  it("a passagem da organização VIZINHA não entra na conta desta", () => {
    const c = metrics();
    expect(c.passagens_medidas).toBe(2);
  });

  it("organização sem passagem nenhuma devolve ZERO no denominador — e a borda o traduz em `—`", () => {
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
