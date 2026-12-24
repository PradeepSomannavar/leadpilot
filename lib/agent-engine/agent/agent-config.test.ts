import { describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

import { chooseAgentForNumber, loadPublishedAgentConfig, loadPublishedAgentConfigById } from './agent-config';

const baseRow = {
  agent_id: 'a1', version_id: 'v1', agent_name: 'Vendedor', system_prompt: 'p',
  provider: 'anthropic', model: 'claude-sonnet-4-6', credential_id: null,
  max_steps: 8, history_message_window: 30, history_token_window: 8000,
  handoff_keywords: null, handoff_tool_enabled: true, tool_ids: null,
  version_created_by: null, agent_created_by: null,
  active_kb_version_id: 'kb-1',
  config: { rag_top_k: 7, rag_similarity_threshold: 0.8 },
  followup: { enabled: true, flow_pointer_ids: ['flow-1'], callback_enabled: false },
};

function poolWith(row: Record<string, unknown> | undefined): pg.Pool {
  return { query: vi.fn().mockResolvedValue({ rows: row ? [row] : [] }) } as unknown as pg.Pool;
}

describe('loadPublishedAgentConfig — RAG fields', () => {
  it('exposes active_kb_version_id and RAG config knobs', async () => {
    const cfg = await loadPublishedAgentConfig(poolWith(baseRow), 'org1', 'cs1');
    expect(cfg?.activeKbVersionId).toBe('kb-1');
    expect(cfg?.ragTopK).toBe(7);
    expect(cfg?.ragSimilarityThreshold).toBe(0.8);
  });

  it('uses calibrated defaults (5 / 0.40) for null or out-of-range config', async () => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, config: { rag_top_k: 999, rag_similarity_threshold: -1 } }),
      'org1', 'cs1',
    );
    expect(cfg?.ragTopK).toBe(5);
    expect(cfg?.ragSimilarityThreshold).toBe(0.4);
  });

  it('activeKbVersionId is null when the agent has no active KB', async () => {
    const cfg = await loadPublishedAgentConfig(poolWith({ ...baseRow, active_kb_version_id: null }), 'org1', 'cs1');
    expect(cfg?.activeKbVersionId).toBeNull();
  });

  it('loads follow-up from the published version, without mixing callback policy and flows', async () => {
    const pool = poolWith(baseRow);
    const cfg = await loadPublishedAgentConfig(pool, 'org1', 'cs1');
    const queryMock = pool.query as unknown as ReturnType<typeof vi.fn>;
    const [sql] = queryMock.mock.calls[0] as [string, unknown[]];

    expect(sql).toMatch(/v\.followup/);
    expect(cfg?.followup).toEqual({
      enabled: true,
      flow_pointer_ids: ['flow-1'],
      callback_enabled: false,
    });
  });

  it('preserves legacy configuration without callback_enabled', async () => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({ ...baseRow, followup: { enabled: true, flow_pointer_ids: ['flow-1'] } }),
      'org1',
      'cs1',
    );

    expect(cfg?.followup).toEqual({ enabled: true, flow_pointer_ids: ['flow-1'] });
  });

  it('normalizes English DB followup keys/values for internal consumers', async () => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        followup: { enabled: true, flow_pointer_ids: ['flow-1'], when_appointment_exists: 'defer' },
      }),
      'org1',
      'cs1',
    );

    expect(cfg?.followup).toEqual({
      enabled: true,
      flow_pointer_ids: ['flow-1'],
      quando_ha_compromisso: 'adiar',
    });
  });

  it('normalizes every persisted followup choice without inventing unsupported values', async () => {
    for (const [raw, expected] of [
      ['defer', 'adiar'],
      ['send', 'enviar'],
      ['do_not_send', 'nao_enviar'],
    ] as const) {
      const cfg = await loadPublishedAgentConfig(
        poolWith({ ...baseRow, followup: { enabled: true, when_appointment_exists: raw } }),
        'org1',
        'cs1',
      );
      expect(cfg?.followup).toEqual({ enabled: true, quando_ha_compromisso: expected });
    }
  });
});

describe('trigger_config DB JSON keys', () => {
  it('reads English business_hours holiday keys from the published version', async () => {
    const cfg = await loadPublishedAgentConfig(
      poolWith({
        ...baseRow,
        trigger_config: {
          filters: {
            business_hours: {
              timezone: 'America/Sao_Paulo',
              start: '08:00',
              end: '18:00',
              weekdays: [1, 2, 3, 4, 5],
              holiday_notice: 'Feriado hoje.',
              closed_on_national_holiday: true,
            },
          },
        },
      }),
      'org1',
      'cs1',
    );

    expect(cfg?.avisoDeFeriadoForaDoHorario).toBe('Feriado hoje.');
    expect(cfg?.naoAtenderEmFeriadoNacional).toBe(true);
    expect(cfg?.janelaDeAtendimento).toEqual({
      timezone: 'America/Sao_Paulo',
      start: '08:00',
      end: '18:00',
      weekdays: [1, 2, 3, 4, 5],
    });
  });
});

describe('mcpExternoNoAtendimento (#2147) — disabled by default', () => {
  it.each([
    ['ligado', { mcp_externo_no_atendimento: true }, true],
    ['ausente', { rag_top_k: 7 }, false],
    ['config nulo', null, false],
    ['false', { mcp_externo_no_atendimento: false }, false],
    ["'true' em texto", { mcp_externo_no_atendimento: 'true' }, false],
    ['1', { mcp_externo_no_atendimento: 1 }, false],
  ])('%s', async (_c, config, expected) => {
    const cfg = await loadPublishedAgentConfig(poolWith({ ...baseRow, config }), 'org1', 'cs1');
    expect(cfg?.mcpExternoNoAtendimento).toBe(expected);
  });
});

describe('loadPublishedAgentConfigById', () => {
  it('filters by organization_id then agent_id — removing this risks cross-tenant leaks', async () => {
    const pool = poolWith(baseRow);
    await loadPublishedAgentConfigById(pool, 'org1', 'a1');
    const queryMock = pool.query as unknown as ReturnType<typeof vi.fn>;
    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0] as [string, unknown[]];

    expect(params).toEqual(['org1', 'a1']);


    expect(sql).toMatch(/a\.organization_id\s*=\s*\$1/);
    expect(sql).toMatch(/a\.id\s*=\s*\$2/);
  });

  it('returns null when the agent is not found', async () => {
    const cfg = await loadPublishedAgentConfigById(poolWith(undefined), 'org1', 'a1');
    expect(cfg).toBeNull();
  });

  it('maps the row with the same mapper as loadPublishedAgentConfig, including RAG knobs', async () => {
    const cfg = await loadPublishedAgentConfigById(poolWith(baseRow), 'org1', 'a1');
    expect(cfg?.agentId).toBe('a1');
    expect(cfg?.agentName).toBe('Vendedor');
    expect(cfg?.provider).toBe('anthropic');
    expect(cfg?.model).toBe('claude-sonnet-4-6');
    expect(cfg?.activeKbVersionId).toBe('kb-1');
    expect(cfg?.ragTopK).toBe(7);
    expect(cfg?.ragSimilarityThreshold).toBe(0.8);
  });
});

function agentRow(id: string, trigger: unknown, extra: Record<string, unknown> = {}) {
  return {
    ...baseRow,
    agent_id: id,
    version_id: `v-${id}`,
    agent_name: id,
    trigger_config: trigger,
    ...extra,
  };
}

const NUMBER = 'cs1';
const CONTACT = 'contato-1';


function poolFromSelection(
  candidates: Record<string, unknown>[],
  facts: { tags?: string[]; funis?: string[]; source?: string } | null = { tags: [], funis: [] },
): pg.Pool {
  return {
    query: vi.fn(async (sql: string) => {
      if (/from contacts c/.test(sql)) {
        return {
          rows: facts === null ? [] : [{ tags: facts.tags ?? [], source: facts.source ?? null, funis: facts.funis ?? [] }],
        };
      }
      return { rows: candidates };
    }),
  } as unknown as pg.Pool;
}

const SALES = agentRow('vendas', {
  filters: { exclude_tags: ['cliente ativo'] },
  // prioridade maior: é o primeiro da fila de sempre
}, { priority: 10, created_at: '2026-01-01T00:00:00Z' });

const SUPPORT = agentRow('suporte', {
  filters: { include_tags: ['cliente ativo'] },
}, { priority: 5, created_at: '2026-02-01T00:00:00Z' });

describe('agent audience — who handles the same number (#3722)', () => {
  it('a customer with a contract is NOT served by the sales agent: support takes over', async () => {
    const pool = poolFromSelection([SALES, SUPPORT], { tags: ['Cliente Ativo'], funis: [] });
    const selection = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selection.config?.agentId).toBe('suporte');
    expect(selection.motivo).toBe('publico_liberou');
  });

  it('a prospect without the tag is served by the sales agent', async () => {
    const pool = poolFromSelection([SALES, SUPPORT], { tags: ['prospect'], funis: [] });
    const selectionLocal = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal.config?.agentId).toBe('vendas');
    expect(selectionLocal.motivo).toBe('publico_liberou');
  });

  it('names the blocked candidate, rule and blocking item', async () => {
    const pool = poolFromSelection([SALES, SUPPORT], { tags: ['Cliente Ativo'], funis: [] });
    const selectionLocal2 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);

    expect(selectionLocal2.rastro).toBeDefined();
    expect(selectionLocal2.rastro?.escolhidoAgentId).toBe('suporte');
    expect(selectionLocal2.rastro?.contatoAvaliado).toBe(true);


    const [salesperson, support] = selectionLocal2.rastro?.candidatos ?? [];
    expect(salesperson).toMatchObject({
      agentId: 'vendas',
      posicao: 0,
      pausado: false,
      semPublico: false,
      decisao: { passa: false, regra: 'barrado_por_etiqueta_excluida', valor: 'cliente ativo' },
    });
    expect(support).toMatchObject({
      agentId: 'suporte',
      posicao: 1,
      decisao: { passa: true, regra: 'passou' },
    });
  });

  it('contact without the tag: the trace shows the salesperson PASSING, not an absent decision', async () => {
    const pool = poolFromSelection([SALES, SUPPORT], { tags: ['prospect'], funis: [] });
    const selectionLocal3 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);

    expect(selectionLocal3.rastro?.escolhidoAgentId).toBe('vendas');
    expect(selectionLocal3.rastro?.candidatos[0]?.decisao).toEqual({ passa: true, regra: 'passou', valor: null });
  });

  it('required pipeline blocks a contact without a card; the trace identifies the pipeline', async () => {
    const pool = poolFromSelection(
      [agentRow('so-cliente', { filters: { include_pipeline_ids: ['funil-contrato'] } })],
      { tags: [], funis: [] },
    );
    const selectionLocal4 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal4.rastro?.escolhidoAgentId).toBeNull();
    expect(selectionLocal4.rastro?.candidatos[0]?.decisao).toMatchObject({
      passa: false,
      regra: 'barrado_por_funil_exigido',
    });
  });

  it('candidates AFTER the winner are not evaluated, and the trace invents no decisions', async () => {
    const pool = poolFromSelection(
      [
        agentRow('primeiro', { filters: { exclude_tags: ['cliente ativo'] } }, { priority: 30 }),
        agentRow('segundo', { filters: { include_tags: ['cliente ativo'] } }, { priority: 20 }),
        agentRow('terceiro', { filters: { include_tags: ['cliente ativo'] } }, { priority: 10 }),
      ],
      { tags: ['cliente ativo'], funis: [] },
    );
    const selectionLocal5 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal5.config?.agentId).toBe('segundo');
    expect(selectionLocal5.rastro?.candidatos[2]).toMatchObject({
      agentId: 'terceiro',
      posicao: 2,
      semPublico: false,
      decisao: null, // não chegou a ser avaliado
    });
  });

  it('an agent WITHOUT an audience in the queue is marked as such, not as blocked', async () => {
    const pool = poolFromSelection(
      [
        agentRow('com-publico', { filters: { exclude_tags: ['cliente ativo'] } }, { priority: 20 }),
        agentRow('sem-publico', { filters: { keyword_regex: 'oi' } }, { priority: 10 }),
      ],
      { tags: ['cliente ativo'], funis: [] },
    );
    const selectionLocal6 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal6.config?.agentId).toBe('sem-publico');
    expect(selectionLocal6.rastro?.candidatos[1]).toMatchObject({ agentId: 'sem-publico', semPublico: true, decisao: null });
  });

  it('no candidate declared an audience: no trace and no logging cost for unused features', async () => {
    const pool = poolFromSelection([agentRow('unico', { filters: { keyword_regex: 'oi' } })]);
    const selectionLocal7 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal7.rastro).toBeUndefined();
  });

  it('no eligible candidate ⇒ null config and `publico_barrou`; the generic agent does not take over', async () => {
    const pool = poolFromSelection(
      [
        agentRow('so-clientes', { filters: { include_tags: ['cliente ativo'] } }),
        agentRow('so-prospects', { filters: { exclude_tags: ['prospect'] } }),
      ],
      { tags: ['prospect'], funis: [] },
    );
    const selectionLocal8 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal8).toMatchObject({ config: null, motivo: 'publico_barrou' });

    expect(selectionLocal8.rastro?.escolhidoAgentId).toBeNull();
    expect(selectionLocal8.rastro?.candidatos.map((c) => c.decisao?.regra)).toEqual([
      'barrado_por_etiqueta_exigida',
      'barrado_por_etiqueta_excluida',
    ]);
  });

  it('overlapping criteria: the FIRST candidate in the existing order wins', async () => {


    const pool = poolFromSelection(
      [
        agentRow('primeiro', {
          filters: { include_tags: ['cliente ativo'] },
        }, { priority: 10, created_at: '2026-01-01T00:00:00Z' }),
        agentRow('segundo', {
          filters: { include_tags: ['cliente ativo'], include_pipeline_ids: ['p1'] },
        }, { priority: 5, created_at: '2026-02-01T00:00:00Z' }),
      ],
      { tags: ['cliente ativo'], funis: ['p1'] },
    );
    const selectionLocal9 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal9.config?.agentId).toBe('primeiro');
  });

  it('no audience configured means no contact read cost', async () => {
    const pool = poolFromSelection([agentRow('unico', { filters: { keyword_regex: 'oi' } })]);
    const selectionLocal10 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal10.motivo).toBe('primeiro_da_fila');
    const sqls = (pool.query as unknown as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[0] as string,
    );
    expect(sqls.some((s) => /from contacts c/.test(s))).toBe(false);
  });

  it('paused agents remain last; high priority does not let one hijack the number', async () => {
    const pool = poolFromSelection(
      [
        agentRow('no-ar', { filters: {} }, { priority: 0, paused_at: null }),
        agentRow('pausado', { filters: {} }, { priority: 99, paused_at: '2026-10-01T00:00:00Z' }),
      ],
      { tags: [], funis: [] },
    );
    const selectionLocal11 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal11.config?.agentId).toBe('no-ar');
  });

  it('no candidates means `sem_agente`, as before', async () => {
    const selectionLocal12 = await chooseAgentForNumber(poolFromSelection([]), 'org1', NUMBER, CONTACT);
    expect(selectionLocal12).toEqual({ config: null, motivo: 'sem_agente' });
  });

  it('configured audience and missing contact: does not apply the rule and explains why', async () => {
    const selectionLocal13 = await chooseAgentForNumber(poolFromSelection([SALES]), 'org1', NUMBER, null);
    expect(selectionLocal13).toMatchObject({ config: expect.objectContaining({ agentId: 'vendas' }), motivo: 'sem_contato' });

    expect(selectionLocal13.rastro?.contatoAvaliado).toBe(false);
    expect(selectionLocal13.rastro?.candidatos.every((c) => c.decisao === null)).toBe(true);
  });

  it('contact data read errors PROPAGATE so the queue retries the job', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (/from contacts c/.test(sql)) throw new Error('timeout');
        return { rows: [SALES, SUPPORT] };
      }),
    } as unknown as pg.Pool;
    await expect(chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT)).rejects.toThrow('timeout');
  });

  it('loadPublishedAgentConfig still returns the same agent as selection', async () => {
    const pool = poolFromSelection([SALES, SUPPORT], { tags: ['cliente ativo'], funis: [] });
    const cfg = await loadPublishedAgentConfig(pool, 'org1', NUMBER, CONTACT);
    expect(cfg?.agentId).toBe('suporte');
  });
});

describe('audience by origin — prospecting and customer service on the same number', () => {
  const CUSTOMER_SERVICE = agentRow('atendimento', { filters: { exclude_sources: ['prospecting'] } }, {
    priority: 20,
    created_at: '2026-11-04T00:00:00Z',
  });
  const PROSPECTING = agentRow('prospeccao', { events: ['message'], filters: { ignore_groups: true } }, {
    priority: 0,
    created_at: '2026-10-26T00:00:00Z',
  });

  it('prospecting contacts stay with the prospecting agent; the trace explains why', async () => {
    const pool = poolFromSelection([CUSTOMER_SERVICE, PROSPECTING], { source: 'prospecting' });
    const selectionLocal14 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal14.config?.agentId).toBe('prospeccao');
    expect(selectionLocal14.rastro?.candidatos[0]).toMatchObject({
      agentId: 'atendimento',
      decisao: { passa: false, regra: 'barrado_por_origem_excluida', valor: 'prospecting' },
    });
  });

  it('an OLD contact who arrived and returns independently is served by the customer service agent', async () => {


    const pool = poolFromSelection([CUSTOMER_SERVICE, PROSPECTING], {
      source: 'whatsapp',
      tags: ['cliente antigo'],
      funis: ['funil-sites'],
    });
    const selectionLocal15 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal15.config?.agentId).toBe('atendimento');
  });

  it('ad contacts are served by customer service without requiring platform integration', async () => {


    for (const source of ['meta_ads', 'whatsapp']) {
      const pool = poolFromSelection([CUSTOMER_SERVICE, PROSPECTING], { source });
      const selectionLocal16 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
      expect(selectionLocal16.config?.agentId, source).toBe('atendimento');
    }
  });

  it('manually registered contacts are served by the customer service agent', async () => {
    const pool = poolFromSelection([CUSTOMER_SERVICE, PROSPECTING], { source: 'manual' });
    const selectionLocal17 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal17.config?.agentId).toBe('atendimento');
  });

  it('contacts with proven prospecting origin stay with the prospecting agent when returning independently', async () => {


    const pool = poolFromSelection([CUSTOMER_SERVICE, PROSPECTING], { source: 'prospecting', tags: ['interessado'] });
    const selectionLocal18 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal18.config?.agentId).toBe('prospeccao');
  });

  it('direct WhatsApp contacts are served by the customer service agent', async () => {
    const pool = poolFromSelection([CUSTOMER_SERVICE, PROSPECTING], { source: 'whatsapp' });
    const selectionLocal19 = await chooseAgentForNumber(pool, 'org1', NUMBER, CONTACT);
    expect(selectionLocal19.config?.agentId).toBe('atendimento');
    expect(selectionLocal19.motivo).toBe('publico_liberou');
  });
});
