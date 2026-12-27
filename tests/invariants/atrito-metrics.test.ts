import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, GOV_PIPELINE, GOV_SESSION, GOV_STAGE, GOV_AGENT_A, lastLine, seedGov, sql } from "./gov-helpers";

const NEIGHBOR = "aeae0000-0000-4000-8000-000000000001";
const CONTACTBLOQ = "aeae1111-0000-4000-8000-000000000001";
const CONTACTVIZ = "aeae1111-0000-4000-8000-000000000002";
const CONTACTCASO = "aeae1111-0000-4000-8000-000000000003";
const CONV = "aeae2222-0000-4000-8000-000000000001";
const CONV_VIZ = "aeae2222-0000-4000-8000-000000000002";
const SESSION_VIZ = "aeae2222-0000-4000-8000-0000000000ff";
const CASE_1 = "aeae3333-0000-4000-8000-000000000001";
const CASE_2 = "aeae3333-0000-4000-8000-000000000002";
const CASE_VIZ = "aeae3333-0000-4000-8000-000000000003";
const JOB_1 = "aeae4444-0000-4000-8000-000000000001";
const JOB_2 = "aeae4444-0000-4000-8000-000000000002";
const DEM_1 = "aeae6666-0000-4000-8000-000000000001";
const DEM_2 = "aeae6666-0000-4000-8000-000000000002";
const DEM_VIZ = "aeae6666-0000-4000-8000-000000000003";
const CONV_ANSWERED = "aeae2222-0000-4000-8000-000000000009";
const CONTACTRESP = "aeae1111-0000-4000-8000-000000000009";
const LEAD_GAIN = "aeae5555-0000-4000-8000-000000000001";


const OF = "2026-03-01T00:00:00Z";
const UNTIL = "2026-04-01T00:00:00Z";


function atrito(userId: string, org: string, hours = 72): Record<string, Record<string, number | null>> {
  const out = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
    select public.fn_atrito_metrics('${org}'::uuid, '${OF}'::timestamptz, '${UNTIL}'::timestamptz, ${hours});
  `);
  return JSON.parse(lastLine(out));
}

beforeAll(() => {
  seedGov();


  sql(`
    delete from public.demanda_conversas where demanda_id in ('${DEM_1}', '${DEM_2}', '${DEM_VIZ}');
    delete from public.demandas where id in ('${DEM_1}', '${DEM_2}', '${DEM_VIZ}');
    delete from public.agent_case_events where case_id in ('${CASE_1}', '${CASE_2}', '${CASE_VIZ}');
    delete from public.agent_cases       where id in ('${CASE_1}', '${CASE_2}', '${CASE_VIZ}');
    delete from public.before_send_traces where job_id in ('${JOB_1}', '${JOB_2}');
    delete from public.job_queue          where id in ('${JOB_1}', '${JOB_2}');
    delete from public.messages           where conversation_id in ('${CONV}', '${CONV_VIZ}');
    delete from public.crm_lead_activities where lead_id = '${LEAD_GAIN}';
    delete from public.crm_leads          where id = '${LEAD_GAIN}';
    delete from public.conversations      where id in ('${CONV}', '${CONV_VIZ}', '${CONV_ANSWERED}');
    delete from public.contacts           where id in ('${CONTACTCASO}', '${CONTACTBLOQ}', '${CONTACTVIZ}', '${CONTACTRESP}');
  `);
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${NEIGHBOR}', 'atrito-vizinha', 'Vizinha Atrito', 'Vizinha');
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION_VIZ}', '${NEIGHBOR}', 'atrito-viz', '\\x00'::bytea);

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACTCASO}', '${GOV_ORG}', 'Contato do Caso');
    insert into public.contacts (id, organization_id, display_name, blocked_at, is_blocked)
      values ('${CONTACTBLOQ}', '${GOV_ORG}', 'Contato Descadastrado', '2026-03-10T00:00:00Z', true);
    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACTVIZ}', '${NEIGHBOR}', 'Contato Vizinho');

    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV}', '${GOV_ORG}', '${CONTACTCASO}', '${GOV_SESSION}', 'open');
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_VIZ}', '${NEIGHBOR}', '${CONTACTVIZ}', '${SESSION_VIZ}', 'open');

    -- ABANDONO: falamos por último e a pessoa não voltou (CONV) × a pessoa
    -- voltou depois da nossa fala (CONV_RESPONDIDA, controle negativo — sem ele
    -- o teste não distingue "conta abandono" de "conta toda conversa").
    update public.conversations
       set last_outbound_at = '2026-03-20T12:00:00Z', last_inbound_at = '2026-03-20T10:00:00Z'
     where id = '${CONV}';

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACTRESP}', '${GOV_ORG}', 'Contato Que Respondeu');
    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, last_outbound_at, last_inbound_at)
      values ('${CONV_ANSWERED}', '${GOV_ORG}', '${CONTACTRESP}', '${GOV_SESSION}', 'open',
              '2026-03-21T10:00:00Z', '2026-03-22T10:00:00Z');

    -- DUAS demandas encerradas na janela. followup_attempts 4 e 0 → média 2, máx 4.
    insert into public.agent_cases
      (id, organization_id, conversation_id, status, title, summary, blocker,
       followup_attempts, opened_at, closed_at)
    values
      ('${CASE_1}', '${GOV_ORG}', '${CONV}', 'resolved', 'Caso 1', 'resumo', 'bloqueio',
       4, '2026-03-05T10:00:00Z', '2026-03-06T10:00:00Z'),
      ('${CASE_2}', '${GOV_ORG}', '${CONV}', 'resolved', 'Caso 2', 'resumo', 'bloqueio',
       0, '2026-03-08T10:00:00Z', '2026-03-08T12:00:00Z');

    -- A vizinha tem demanda na MESMA janela: se vazar, os números mudam.
    insert into public.agent_cases
      (id, organization_id, conversation_id, status, title, summary, blocker,
       followup_attempts, opened_at, closed_at)
    values
      ('${CASE_VIZ}', '${NEIGHBOR}', '${CONV_VIZ}', 'resolved', 'Caso Vizinho', 'r', 'b',
       99, '2026-03-05T10:00:00Z', '2026-03-06T10:00:00Z');

    -- FASE 4: o denominador agora e a tabela demandas. Elas espelham os casos
    -- (mesma abertura e fechamento) e apontam para eles por agent_case_id: e
    -- assim que insistencia e toque humano continuam ligados.
    insert into public.demandas
      (id, organization_id, contact_id, agent_case_id, aberta_em, origem, estado, dono_kind, desfecho, fechada_em)
    values
      ('${DEM_1}', '${GOV_ORG}', '${CONTACTCASO}', '${CASE_1}', '2026-03-05T10:00:00Z', 'handoff', 'resolvida', 'ia', 'resolvida', '2026-03-06T10:00:00Z'),
      ('${DEM_2}', '${GOV_ORG}', '${CONTACTCASO}', '${CASE_2}', '2026-03-08T10:00:00Z', 'handoff', 'resolvida', 'ia', 'resolvida', '2026-03-08T12:00:00Z'),
      ('${DEM_VIZ}', '${NEIGHBOR}', '${CONTACTVIZ}', '${CASE_VIZ}', '2026-03-05T10:00:00Z', 'handoff', 'resolvida', 'ia', 'resolvida', '2026-03-06T10:00:00Z');
    insert into public.demanda_conversas (organization_id, demanda_id, conversation_id)
    values
      ('${GOV_ORG}', '${DEM_1}', '${CONV}'),
      ('${GOV_ORG}', '${DEM_2}', '${CONV}'),
      ('${NEIGHBOR}', '${DEM_VIZ}', '${CONV_VIZ}');

    -- Toque humano SÓ no caso 1: 2 eventos, primeiro 600s após a abertura.
    insert into public.agent_case_events (organization_id, case_id, kind, actor_kind, created_at)
    values
      ('${GOV_ORG}', '${CASE_1}', 'human_replied', 'human', '2026-03-05T10:10:00Z'),
      ('${GOV_ORG}', '${CASE_1}', 'escalated',     'human', '2026-03-05T11:00:00Z');

    -- Mensagens DENTRO da vida do caso 1 (3) e do caso 2 (1) → turnos 3 e 1, p50 = 2.
    insert into public.messages
      (organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, sent_at)
    values
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'inbound',  'received', 'ai',              '2026-03-05T10:05:00Z'),
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'outbound', 'sent',     'ai',              '2026-03-05T10:06:00Z'),
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'outbound', 'sent',     'ai',              '2026-03-05T10:07:00Z'),
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'outbound', 'sent',     'ai',              '2026-03-08T11:00:00Z'),
      -- Fora da vida de qualquer caso, mas DENTRO da janela: conta em envios, não em turnos.
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'outbound', 'sent',     'user',            '2026-03-20T10:00:00Z'),
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'outbound', 'sent',     'user',            '2026-03-20T11:00:00Z'),
      ('${GOV_ORG}', '${CONV}', '${GOV_SESSION}', '${CONTACTCASO}', 'text', 'outbound', 'sent',     'external_device', '2026-03-20T12:00:00Z');

    -- Vetos: 2 execuções distintas, 1 vetada.
    insert into public.job_queue (id, organization_id, contact_id, kind)
      values ('${JOB_1}', '${GOV_ORG}', '${CONTACTCASO}', 'inbound_turn'),
             ('${JOB_2}', '${GOV_ORG}', '${CONTACTCASO}', 'inbound_turn');
    insert into public.before_send_traces
      (organization_id, job_id, contact_id, channel_session_id, trace, vetoed_gate, created_at)
    values
      ('${GOV_ORG}', '${JOB_1}', '${CONTACTCASO}', '${GOV_SESSION}', '[]'::jsonb, 'stop',  '2026-03-12T10:00:00Z'),
      ('${GOV_ORG}', '${JOB_2}', '${CONTACTCASO}', '${GOV_SESSION}', '[]'::jsonb, null,    '2026-03-12T11:00:00Z');

    -- O lead vem ANTES da activity: a FK exige, e um segundo beforeAll não
    -- garantiria a ordem — garantiria só uma violação mais difícil de ler.
    insert into public.crm_leads
      (id, organization_id, pipeline_id, stage_id, title, status, closed_at)
    values ('${LEAD_GAIN}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Ganho', 'won', '2026-03-18T10:00:00Z');

    -- UM pedido de humano na timeline (inserir duas vezes faria a contagem virar 2).
    insert into public.crm_lead_activities
      (organization_id, lead_id, source_module, type, performed_at)
    values ('${GOV_ORG}', '${LEAD_GAIN}', 'agent', 'handoff_triggered', '2026-03-15T10:00:00Z');
  `);
});

describe("fn_atrito_metrics — the numbers", () => {
  it("counts the demands closed in the window, and only those of the organization itself", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(m.escopo!.demandas).toBe(2);
  });

  it("insistence: average 2 and maximum 4 — the neighbor has 99 and doesn’t enter", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.cliente!.insistencia_media)).toBeCloseTo(2, 6);
    expect(Number(m.cliente!.insistencia_max)).toBe(4);
  });

  it("shifts only count messages WITHIN the life of the demand", () => {


    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.cliente!.turnos_p50)).toBeCloseTo(2, 6);
  });

  it("Waiting in the human queue is from opening until the FIRST human touch", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.empresa!.espera_humana_p50_s)).toBeCloseTo(600, 6);
  });

  it("on-demand interventions consider demands WITHOUT human touch", () => {


    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.empresa!.intervencoes_por_demanda)).toBeCloseTo(1, 6);
  });

  it("rework counts the demand that needed to increase level", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.empresa!.retrabalho)).toBe(1);
  });

  it("submissions separate AI, human in the system and human OUTSIDE", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.empresa!.envios_por_ia)).toBe(3);
    expect(Number(m.empresa!.envios_humano_no_sistema)).toBe(2);
    expect(Number(m.empresa!.envios_humano_fora)).toBe(1);
  });

  it("vetoes: 1 vetoed in 2 measured executions", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.empresa!.vetos)).toBe(1);
    expect(Number(m.empresa!.execucoes_medidas)).toBe(2);
  });

  it("unsubscribe and human request enter with their own stamps", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.cliente!.descadastros)).toBe(1);
    expect(Number(m.cliente!.pedidos_de_humano)).toBe(1);
  });
});

describe("fn_atrito_metrics — abandonment (Phase 2)", () => {
  it("count the conversation where we spoke last and the person didn't come back", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.cliente!.abandonos)).toBe(1);
  });

  it("Does NOT count the conversation in which the person responded after we spoke", () => {
    const m = atrito(GOV_AGENT_A, GOV_ORG);
    expect(Number(m.cliente!.conversas_com_fala_nossa)).toBe(2);
    expect(Number(m.cliente!.abandonos)).toBeLessThan(
      Number(m.cliente!.conversas_com_fala_nossa),
    );
  });

  it("the RULE rules: a window wide enough does not indicate any abandonment", () => {


    const largo = atrito(GOV_AGENT_A, GOV_ORG, 24 * 365 * 50);
    expect(Number(largo.cliente!.abandonos)).toBe(0);
  });

  it("the ruler used returns in the payload, next to the number", () => {

    const m = atrito(GOV_AGENT_A, GOV_ORG, 96);
    expect(Number(m.escopo!.abandono_horas)).toBe(96);
  });
});

describe("fn_atrito_jaccard — the requestion detector (Phase 3)", () => {
  function jac(a: string, b: string): number {
    return Number(lastLine(sql(`select public.fn_atrito_jaccard('${a}', '${b}');`)));
  }

  it("almost literal question is ABOVE the threshold 0.7", () => {
    expect(jac("qual o prazo de entrega do pedido", "qual o prazo de entrega desse pedido"))
      .toBeGreaterThanOrEqual(0.7);
  });

  it("DIFFERENT question on the same topic is BELOW — false positive is an expensive risk", () => {
    expect(jac("qual o horario de funcionamento aos sabados", "qual o horario de funcionamento aos domingos"))
      .toBeLessThan(0.7);
  });

  function thresholdInEffective(): number {
    const args = lastLine(
      sql(`select pg_get_function_arguments(oid) from pg_proc where proname = 'fn_atrito_metrics';`),
    );
    const m = /p_repeticao_min\s+double precision\s+DEFAULT\s+([0-9.]+)/i.exec(args);
    if (m === null) throw new Error(`não achei p_repeticao_min na assinatura: ${args}`);
    return Number(m[1]);
  }

  it("the ACTUAL threshold is 0.7 — the calibrated value, not one that someone lowered", () => {
    expect(thresholdInEffective()).toBe(0.7);
  });

  it("the known false positive falls below the IN-EFFECT threshold, not a literal", () => {
    const jaccard = jac("qual o horario aos sabados", "qual o horario aos domingos");
    expect(jaccard).toBeGreaterThan(0.5);
    expect(jaccard).toBeLessThan(thresholdInEffective());
  });

  it("and the question of truth continues ABOVE the current threshold (emptiness guard)", () => {
    expect(jac("voces parcelam a compra", "voces parcelam essa compra")).toBeGreaterThanOrEqual(
      thresholdInEffective(),
    );
  });

  it("unrelated subject measures zero", () => {
    expect(jac("qual o prazo de entrega", "voces aceitam cartao de credito")).toBe(0);
  });

  it("empty text does not divide by zero", () => {
    expect(jac("", "qualquer coisa")).toBe(0);
    expect(jac("", "")).toBe(0);
  });

  it("the declared limitation is REAL: reformulation with other vocabulary escapes", () => {
    expect(jac("qual o prazo de entrega", "quanto tempo demora pra chegar")).toBeLessThan(0.7);
  });
});

describe("fn_atrito_metrics — isolation between organizations", () => {
  it("org user A asking for the neighbor's p_org receives ZERO, not her data", () => {


    const m = atrito(GOV_AGENT_A, NEIGHBOR);
    expect(m.escopo!.demandas).toBe(0);
    expect(m.cliente!.insistencia_max).toBeNull();
  });
});

describe("fn_atrito_metrics — absence is null, never zero", () => {
  it("window without demand returns null in fields with denominator", () => {
    const out = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${GOV_AGENT_A}"}', false);
      select public.fn_atrito_metrics('${GOV_ORG}'::uuid,
        '2019-01-01T00:00:00Z'::timestamptz, '2019-02-01T00:00:00Z'::timestamptz, 72);
    `);
    const m = JSON.parse(lastLine(out));
    expect(m.escopo.demandas).toBe(0);
    expect(m.cliente.turnos_p50).toBeNull();
    expect(m.cliente.insistencia_media).toBeNull();
    expect(m.empresa.espera_humana_p50_s).toBeNull();

    expect(m.cliente.descadastros).toBe(0);
  });
});
