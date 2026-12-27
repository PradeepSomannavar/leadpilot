import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = randomUUID();
const OTHER_ORG = randomUUID();
const SESSION = randomUUID();
const SESSIONOTHER = randomUUID();
const IMPORT = randomUUID();
const IMPORTACAOOTHER = randomUUID();


const C_1 = randomUUID();
const C_2 = randomUUID();
const C_3 = randomUUID();

const REFUSALS = {
  ai_opt_out: randomUUID(),
  bloqueado: randomUUID(),
  pessoal: randomUUID(),
  consentimento_ia_recusado: randomUUID(),
  perfilamento_recusado: randomUUID(),
};

const NEW_LEAD_STATE = randomUUID();
const NEW_CHECKPOINT = randomUUID();
const COTHER = randomUUID();

const TEXT = "x".repeat(400);

interface contact {
  id: string;
  colunas: string;
  valores: string;
  diasAtras: number;
}

const contacts: contact[] = [
  { id: C_1, colunas: "", valores: "", diasAtras: 3 },
  { id: C_2, colunas: "", valores: "", diasAtras: 2 },
  { id: C_3, colunas: "", valores: "", diasAtras: 1 },
  { id: REFUSALS.ai_opt_out, colunas: ", ai_opt_out", valores: ", true", diasAtras: 1 },
  { id: REFUSALS.bloqueado, colunas: ", is_blocked", valores: ", true", diasAtras: 1 },
  { id: REFUSALS.pessoal, colunas: ", is_personal", valores: ", true", diasAtras: 1 },
  {
    id: REFUSALS.consentimento_ia_recusado,
    colunas: ", consent",
    valores: `, '{"automated_service":{"declined_at":"2026-01-01T00:00:00Z","source":"formulario"}}'::jsonb`,
    diasAtras: 1,
  },
  {
    id: REFUSALS.perfilamento_recusado,
    colunas: ", consent",
    valores: `, '{"profiling":{"granted":false}}'::jsonb`,
    diasAtras: 1,
  },
  { id: NEW_LEAD_STATE, colunas: "", valores: "", diasAtras: 5 },
  { id: NEW_CHECKPOINT, colunas: "", valores: "", diasAtras: 5 },
];

function seed(org: string, session: string, importValue: string, list: contact[]): string {
  return list
    .map((c) => {
      const conversation = randomUUID();
      const message = randomUUID();
      return `
        insert into public.contacts (id, organization_id, display_name${c.colunas})
          values ('${c.id}', '${org}', 'Histórico ${c.id.slice(0, 8)}'${c.valores});
        insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
          values ('${conversation}', '${org}', '${c.id}', '${session}', 'open');
        insert into public.messages
          (id, organization_id, conversation_id, channel_session_id, contact_id, external_id,
           type, direction, status, sent_via, body, sent_at, metadata)
        values
          ('${message}', '${org}', '${conversation}', '${session}', '${c.id}', 'hist-${message}',
           'text', 'inbound', 'received', 'external_device', '${TEXT}',
           now() - interval '${c.diasAtras} days',
           jsonb_build_object('historico_importado', 'true', 'importacao_id', '${importValue}'));`;
    })
    .join("\n");
}

const preview = (org: string, importValue: string, limit: number) =>
  JSON.parse(sql(`select public.fn_previa_historico_analise('${org}', '${importValue}', ${limit});`)) as Record<
    string,
    number | null
  >;
const enfileirar = (org: string, importValue: string, limit: number) =>
  sql(`select public.fn_enqueue_historico_analise('${org}', '${importValue}', ${limit});`);
const contactsInQueue = (org: string) =>
  sql(`select coalesce(string_agg(contact_id::text, ',' order by contact_id), '')
         from public.job_queue
        where organization_id = '${org}' and kind = 'history_analysis';`)
    .split(",")
    .filter(Boolean);

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'hist-${ORG.slice(0, 8)}', 'Histórico Invariante', 'Histórico'),
           ('${OTHER_ORG}', 'hist-${OTHER_ORG.slice(0, 8)}', 'Histórico Outra', 'Histórico Outra');
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
    values ('${SESSION}', '${ORG}', 'hist-${SESSION.slice(0, 8)}', '\\x00'::bytea),
           ('${SESSIONOTHER}', '${OTHER_ORG}', 'hist-${SESSIONOTHER.slice(0, 8)}', '\\x00'::bytea);
    insert into public.importacoes_de_historico (id, organization_id, channel_session_id, status, dias, origem)
    values ('${IMPORT}', '${ORG}', '${SESSION}', 'concluida', 30, 'manual'),
           ('${IMPORTACAOOTHER}', '${OTHER_ORG}', '${SESSIONOTHER}', 'concluida', 30, 'manual');
    ${seed(ORG, SESSION, IMPORT, contacts)}
    ${seed(OTHER_ORG, SESSIONOTHER, IMPORTACAOOTHER, [{ id: COTHER, colunas: "", valores: "", diasAtras: 1 }])}
    -- Estado gravado DEPOIS da última mensagem importada: o agente ao vivo já
    -- qualificou este contato, ou já fechou um checkpoint dele.
    insert into public.lead_state (organization_id, contact_id, stage, qualification, updated_at)
    values ('${ORG}', '${NEW_LEAD_STATE}', 'qualifying', '{"need":"mais novo"}'::jsonb, now());
    insert into public.lead_checkpoints (organization_id, contact_id, rolling_summary)
    values ('${ORG}', '${NEW_CHECKPOINT}', 'resumo mais novo');
  `);
});

describe("lock 3: the single ruler of who the analysis does not read", () => {
  it("whoever refused IA, by any of the signs, is 'refused_ia'", () => {
    for (const [signal, id] of Object.entries(REFUSALS)) {
      expect(
        sql(`select public.fn_historico_analise_motivo_para_pular('${ORG}', '${id}', '${IMPORT}');`),
        signal,
      ).toBe("recusou_ia");
    }
  });

  it("lead_state or checkpoint newer than history is 'newest_state'", () => {
    for (const id of [NEW_LEAD_STATE, NEW_CHECKPOINT]) {
      expect(sql(`select public.fn_historico_analise_motivo_para_pular('${ORG}', '${id}', '${IMPORT}');`)).toBe(
        "estado_mais_novo",
      );
    }
  });

  it("contact released for no reason (positive control)", () => {
    expect(
      sql(`select coalesce(public.fn_historico_analise_motivo_para_pular('${ORG}', '${C_1}', '${IMPORT}'), 'liberado');`),
    ).toBe("liberado");
  });
});

describe("lock 1: counting and estimating come before any analysis", () => {
  it("the preview counts the round, what's left and what's skipped, without lining up anything", () => {
    expect(preview(ORG, IMPORT, 2)).toMatchObject({
      nesta_rodada: 2,
      restantes: 1,
      pulados_recusa: 5,
      pulados_mais_novos: 2,
      em_andamento: 0,
      teto_da_rodada: 2,
      estimativa_cents: null,
      teto_mensal_cents: null,
    });
    expect(contactsInQueue(ORG)).toEqual([]);
  });

  it("With recorded AI spend, estimation uses cost per token and output cap", () => {


    sql(`insert into public.llm_calls (organization_id, purpose, provider, model, input_tokens, output_tokens, cost_cents)
         values ('${ORG}', 'checkpoint', 'anthropic', 'modelo-de-teste', 800, 200, 10);`);
    const p = preview(ORG, IMPORT, 2);
    expect(Number(p.estimativa_cents)).toBe(82);
    expect(Number(p.gasto_do_mes_cents)).toBe(10);
  });
});

describe("lock 2: the ceiling per round is valid in the bank", () => {
  it("only queues the limit, the most recent conversation first, and never who was skipped", () => {
    expect(enfileirar(ORG, IMPORT, 2)).toBe("2");
    expect(contactsInQueue(ORG)).toEqual([C_2, C_3].sort());
  });

  it("the rest is for the next round, and the round in progress appears in the preview", () => {
    expect(preview(ORG, IMPORT, 2)).toMatchObject({ nesta_rodada: 1, restantes: 0, em_andamento: 2 });
    expect(enfileirar(ORG, IMPORT, 2)).toBe("1");
    expect(contactsInQueue(ORG)).toEqual([C_1, C_2, C_3].sort());
    expect(enfileirar(ORG, IMPORT, 2)).toBe("0");
  });

  it("zero limit doesn't enqueue anything", () => {
    expect(enfileirar(ORG, IMPORT, 0)).toBe("0");
  });

  it("terminal failure returns to pending within the ceiling, without duplicating the line", () => {
    sql(`update public.job_queue set status = 'dead', attempts = 3, last_error = 'sem PII'
          where organization_id = '${ORG}' and kind = 'history_analysis' and contact_id in ('${C_1}', '${C_3}');`);
    expect(enfileirar(ORG, IMPORT, 1)).toBe("1");
    expect(
      sql(`select status || '|' || attempts from public.job_queue
            where organization_id = '${ORG}' and kind = 'history_analysis' and contact_id = '${C_3}';`),
    ).toBe("pending|0");
    expect(
      sql(`select status from public.job_queue
            where organization_id = '${ORG}' and kind = 'history_analysis' and contact_id = '${C_1}';`),
    ).toBe("dead");
    expect(contactsInQueue(ORG)).toHaveLength(3);
  });
});

describe("summary and actual expense", () => {
  it("account by state and adds up the expense of the jobs for this import, without text", () => {
    sql(`insert into public.llm_calls (organization_id, contact_id, job_id, purpose, provider, model, input_tokens, output_tokens, cost_cents)
         select organization_id, contact_id, id, 'checkpoint', 'anthropic', 'modelo-de-teste', 100, 100, 5
           from public.job_queue
          where organization_id = '${ORG}' and kind = 'history_analysis' and contact_id = '${C_2}';`);
    const summary = JSON.parse(sql(`select public.fn_resumo_historico_analise('${ORG}', '${IMPORT}');`));
    expect(summary).toMatchObject({ total: 3, pending: 2, dead: 1 });
    expect(Number(summary.gasto_cents)).toBe(5);
    expect(Object.keys(summary).sort()).toEqual(["dead", "done", "failed", "gasto_cents", "pending", "running", "total"]);
  });
});

describe("isolation between organizations", () => {
  it("import from one organization is not seen or queued by the other", () => {
    expect(preview(OTHER_ORG, IMPORT, 50)).toMatchObject({ nesta_rodada: 0, restantes: 0, pulados_recusa: 0 });
    expect(enfileirar(OTHER_ORG, IMPORT, 50)).toBe("0");
    expect(JSON.parse(sql(`select public.fn_resumo_historico_analise('${OTHER_ORG}', '${IMPORT}');`))).toMatchObject({
      total: 0,
      gasto_cents: 0,
    });
    expect(sql(`select public.fn_historico_analise_motivo_para_pular('${OTHER_ORG}', '${C_1}', '${IMPORT}');`)).toBe(
      "sem_contato",
    );
    expect(contactsInQueue(OTHER_ORG)).toEqual([]);
  });

  it("queuing the other organization does not touch the first", () => {
    expect(enfileirar(OTHER_ORG, IMPORTACAOOTHER, 50)).toBe("1");
    expect(contactsInQueue(OTHER_ORG)).toEqual([COTHER]);
    expect(contactsInQueue(ORG)).toHaveLength(3);
  });
});

describe("queue contract and privileges", () => {
  it("kind requires contact", () => {
    expect(() =>
      sql(`insert into public.job_queue (organization_id, kind, payload) values ('${ORG}', 'history_analysis', '{}');`),
    ).toThrow(/job_queue_turn_needs_contact/);
  });

  it("none of the functions are RPC reachable by the session; the service_role executes them", () => {
    for (const signature of [
      "public.fn_historico_analise_motivo_para_pular(uuid,uuid,uuid)",
      "public.fn_historico_analise_candidatos(uuid,uuid)",
      "public.fn_previa_historico_analise(uuid,uuid,integer)",
      "public.fn_enqueue_historico_analise(uuid,uuid,integer)",
      "public.fn_resumo_historico_analise(uuid,uuid)",
    ]) {
      expect(
        sql(`select has_function_privilege('anon', '${signature}', 'execute'),
                    has_function_privilege('authenticated', '${signature}', 'execute'),
                    has_function_privilege('service_role', '${signature}', 'execute');`),
        signature,
      ).toBe("f|f|t");
    }
  });
});
