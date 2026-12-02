import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import type { z } from 'zod';

import { loadPublishedAgentConfigById, type PublishedAgentConfig } from './agent-config';
import { agenteDaCampanhaDaConversa } from './agente-da-campanha';
import { classifyIntent } from './intent-classifier';
import { loadActiveRouter, type LoadedRouter } from './router-config';
import {
  CODIGOS_DE_RECUSA_DA_TRANSFERENCIA,
  MOTIVOS_DA_TRANSFERENCIA_DE_AGENTE,
  TransferenciaDeAgenteRecusada,
  ferramentaDePassagemEntreAgentes,
  transferirAgenteDaConversa,
} from './transferir-agente';

vi.mock('./intent-classifier', () => ({ classifyIntent: vi.fn() }));


vi.mock('./router-config', () => ({ loadActiveRouter: vi.fn() }));
vi.mock('./agente-da-campanha', () => ({ agenteDaCampanhaDaConversa: vi.fn() }));
vi.mock('./agent-config', () => ({ loadPublishedAgentConfigById: vi.fn() }));

const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';
const CONVERSATION = 'aaaaaaaa-1111-4000-8000-000000000001';
const SESSION = 'aaaaaaaa-8888-4000-8000-000000000001';
const AGENT_PREVIOUS = 'aaaaaaaa-2222-4000-8000-000000000001';
const AGENT_DESTINATION = 'aaaaaaaa-2222-4000-8000-000000000002';
const AGENT_THIRD = 'aaaaaaaa-2222-4000-8000-000000000003';
const AGENT_CAMPAIGN = 'aaaaaaaa-2222-4000-8000-000000000009';
const ROUTER = 'aaaaaaaa-4444-4000-8000-000000000001';
const USER = 'aaaaaaaa-3333-4000-8000-000000000003';

interface Escrita {
  sql: string;
  params: unknown[];
}

function router(extra: Partial<LoadedRouter> = {}): LoadedRouter {
  return {
    id: ROUTER,
    name: 'Router',
    classifierModel: null,
    classifierProvider: null,
    sticky: true,
    minConfidence: 0.6,
    fallbackAgentId: null,
    members: [
      { agentId: AGENT_PREVIOUS, intentName: 'vendas', intentDescription: 'quer comprar', examples: [] },
      { agentId: AGENT_DESTINATION, intentName: 'automacao', intentDescription: 'quer automatizar', examples: [] },
      { agentId: AGENT_THIRD, intentName: 'suporte', intentDescription: 'tem um problema', examples: [] },
    ],
    ...extra,
  };
}


function published(agentId: string, pausedAt: string | null = null): PublishedAgentConfig {
  const partial: Partial<PublishedAgentConfig> = { agentId, pausedAt };
  return partial as PublishedAgentConfig;
}

interface Cenario {
  conversa: { channel_session_id: string | null; active_ai_agent_id: string | null } | null;
  roteador: LoadedRouter | null;

  publicados: Record<string, string | null>;
  agenteDaCampanha?: string | null;

  updateSemLinha?: boolean;
}

function poolFake(scenario: Cenario): { db: pg.Pool; escritas: Escrita[] } {
  const writes: Escrita[] = [];
  vi.mocked(loadActiveRouter).mockResolvedValue(scenario.roteador);
  vi.mocked(agenteDaCampanhaDaConversa).mockResolvedValue(scenario.agenteDaCampanha ?? null);
  vi.mocked(loadPublishedAgentConfigById).mockImplementation(async (_db, _org, id) =>
    id in scenario.publicados ? published(id, scenario.publicados[id] ?? null) : null,
  );
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (/insert into ai_router_decisions/i.test(sql)) {
        writes.push({ sql, params });
        return { rows: [], rowCount: scenario.updateSemLinha === true ? 0 : 1 };
      }
      if (/from conversations\s+where organization_id = \$1 and id = \$2/i.test(sql)) {
        return { rows: scenario.conversa === null ? [] : [scenario.conversa], rowCount: 0 };
      }
      throw new Error(`pool dublê sem resposta para: ${sql.slice(0, 80)}`);
    },
  } as unknown as pg.Pool;
  return { db, escritas: writes };
}

const SCENARIO_OK: Cenario = {
  conversa: { channel_session_id: SESSION, active_ai_agent_id: AGENT_PREVIOUS },
  roteador: router(),
  publicados: { [AGENT_DESTINATION]: null, [AGENT_THIRD]: null, [AGENT_PREVIOUS]: null },
};

const INPUT = {
  organizationId: ORG,
  conversationId: CONVERSATION,
  agenteDestinoId: AGENT_DESTINATION,
  motivo: 'pedido_do_agente' as const,
  solicitadoPor: USER,
  jobId: 'job-1',
};

async function rejection(scenarioLocal: Cenario, codeLocal: string): Promise<void> {
  const p = poolFake(scenarioLocal);
  const errorLocal = await transferirAgenteDaConversa(p.db, INPUT).catch((e: unknown) => e);
  expect(errorLocal).toBeInstanceOf(TransferenciaDeAgenteRecusada);
  expect(errorLocal).toMatchObject({ codigo: codeLocal });
  expect(p.escritas).toHaveLength(0);
}

describe('transferirAgenteDaConversa — handoff independent of classifier', () => {
  beforeEach(() => {
    vi.mocked(classifyIntent).mockClear();
  });

  it('valid destination: conversation belongs to agent X and decision records action origin', async () => {
    const p = poolFake(SCENARIO_OK);
    const result = await transferirAgenteDaConversa(p.db, INPUT);

    expect(result).toEqual({
      agenteAnteriorId: AGENT_PREVIOUS,
      agenteDestinoId: AGENT_DESTINATION,
      intentName: 'automacao',
      routerId: ROUTER,
    });


    expect(p.escritas).toHaveLength(1);
    const { sql, params } = p.escritas[0]!;
    expect(sql).toMatch(/update conversations/i);
    expect(sql).toMatch(/set active_ai_agent_id = \$3/i);
    expect(sql).toMatch(/insert into ai_router_decisions/i);

    expect(sql).toContain("'transferred'");
    expect(sql).toContain("'acao'");
    expect(sql).not.toContain("'reclassified'");
    expect(params).toEqual([
      ORG,
      CONVERSATION,
      AGENT_DESTINATION,
      'automacao',
      ROUTER,
      'job-1',
      AGENT_PREVIOUS,
      'pedido_do_agente',
      USER,
    ]);
  });

  it('#4318: handoff write also records the marker read by the next turn', async () => {
    const p = poolFake(SCENARIO_OK);
    await transferirAgenteDaConversa(p.db, INPUT);

    const { sql } = p.escritas[0]!;


    expect(sql).toMatch(/active_agent_set_at = now\(\)/i);
    expect(sql).toMatch(/active_agent_transfer_at = now\(\)/i);
  });

  it('trail records from/to, when, requester and reason, without free text', async () => {
    const p = poolFake(SCENARIO_OK);
    await transferirAgenteDaConversa(p.db, { ...INPUT, solicitadoPor: null });

    const { sql, params } = p.escritas[0]!;

    expect(params[6]).toBe(AGENT_PREVIOUS);
    expect(params[2]).toBe(AGENT_DESTINATION);

    expect(sql).not.toMatch(/created_at/i);

    expect(sql).toMatch(/solicitado_por/);
    expect(sql).toMatch(/motivo/);
    expect(params[8]).toBeNull();
    expect(MOTIVOS_DA_TRANSFERENCIA_DE_AGENTE).toContain(params[7]);
  });

  it('number without router: rejects since the turn would use the number\'s agent; NOTHING changes', async () => {
    await rejection({ ...SCENARIO_OK, roteador: null }, 'sem_roteador');
  });

  it('conversation without number: rejects as no router without searching for one', async () => {
    vi.mocked(loadActiveRouter).mockClear();
    await rejection(
      { ...SCENARIO_OK, conversa: { channel_session_id: null, active_ai_agent_id: AGENT_PREVIOUS } },
      'sem_roteador',
    );
    expect(loadActiveRouter).not.toHaveBeenCalled();
  });

  it('router with sticky disabled: rejects and NOTHING changes', async () => {
    await rejection({ ...SCENARIO_OK, roteador: router({ sticky: false }) }, 'roteador_sem_sticky');
  });

  it('sender-rule router: rejects and NOTHING changes', async () => {
    await rejection(
      { ...SCENARIO_OK, roteador: router({ senderRoutes: [{ telefone: '5511999990000' }] }) },
      'roteador_por_remetente',
    );
  });

  it('router with EMPTY sender list is not sender-based: passes', async () => {
    const p = poolFake({ ...SCENARIO_OK, roteador: router({ senderRoutes: [] }) });
    await transferirAgenteDaConversa(p.db, INPUT);
    expect(p.escritas).toHaveLength(1);
  });

  it('campaign-origin conversation with published agent: rejects and NOTHING changes', async () => {
    await rejection(
      {
        ...SCENARIO_OK,
        agenteDaCampanha: AGENT_CAMPAIGN,
        publicados: { ...SCENARIO_OK.publicados, [AGENT_CAMPAIGN]: null },
      },
      'conversa_de_campanha',
    );
  });

  it('campaign agent WITHOUT published version: turn uses number rules and handoff is valid', async () => {
    const p = poolFake({ ...SCENARIO_OK, agenteDaCampanha: AGENT_CAMPAIGN });
    await transferirAgenteDaConversa(p.db, INPUT);
    expect(p.escritas).toHaveLength(1);
  });

  it('nonexistent, cross-organization or unpublished agent: clear error and NOTHING changes', async () => {
    await rejection({ ...SCENARIO_OK, publicados: {} }, 'agente_inexistente');
  });

  it('paused destination agent: rejects to avoid silent turns; NOTHING changes', async () => {
    await rejection(
      { ...SCENARIO_OK, publicados: { [AGENT_DESTINATION]: '2026-11-10T12:00:00Z' } },
      'agente_pausado',
    );
  });

  it('router member published on ANOTHER number: passes; turn loads member by id', async () => {

    const p = poolFake(SCENARIO_OK);
    const resultLocal = await transferirAgenteDaConversa(p.db, INPUT);
    expect(resultLocal.agenteDestinoId).toBe(AGENT_DESTINATION);
    expect(loadPublishedAgentConfigById).toHaveBeenCalledWith(p.db, ORG, AGENT_DESTINATION);
    expect(p.escritas).toHaveLength(1);
  });

  it('published non-member agent: rejects and NOTHING changes', async () => {
    await rejection(
      {
        ...SCENARIO_OK,
        roteador: router({ members: router().members.filter((m) => m.agentId !== AGENT_DESTINATION) }),
      },
      'agente_fora_do_roteador',
    );
  });

  it('conversation absent from organization: rejects and NOTHING changes', async () => {
    await rejection({ ...SCENARIO_OK, conversa: null }, 'conversa_nao_encontrada');
  });

  it('conversation already belongs to agent: rejects without rewriting sticky', async () => {
    await rejection(
      { ...SCENARIO_OK, conversa: { channel_session_id: SESSION, active_ai_agent_id: AGENT_DESTINATION } },
      'ja_esta_no_agente',
    );
  });

  it('conversation disappears between read and write: clear error without orphan trail', async () => {
    const p = poolFake({ ...SCENARIO_OK, updateSemLinha: true });

    await expect(transferirAgenteDaConversa(p.db, INPUT)).rejects.toMatchObject({
      codigo: 'conversa_nao_encontrada',
    });
  });

  it('rejection vocabulary no longer includes number checking', () => {
    expect(CODIGOS_DE_RECUSA_DA_TRANSFERENCIA).not.toContain('agente_de_outro_numero');
  });

  it('does NOT call classifier; handoff incurs no model cost', async () => {
    const p = poolFake(SCENARIO_OK);
    await transferirAgenteDaConversa(p.db, INPUT);

    expect(classifyIntent).not.toHaveBeenCalled();
    const source = readFileSync(
      path.join(process.cwd(), 'lib/agent-engine/agent/transferir-agente.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/from '[^']*intent-classifier'/);
    expect(source).not.toMatch(/\bclassifyIntent\b/);
    expect(source).not.toMatch(/\bresolveTurnAgent\b/);
    expect(source).not.toMatch(/\bconsultarJevNoRoteador\b/);
  });
});

describe('transfer_to_agent tool — consumer with pedido_do_agente reason', () => {
  const CTX = {
    organizationId: ORG,
    conversationId: CONVERSATION,
    channelSessionId: SESSION,
    agenteAtualId: AGENT_PREVIOUS,
    jobId: 'job-9',
    noteRunError: vi.fn(),
  };
  const OPTIONS = { toolCallId: 't1', messages: [] } as never;

  it('offered only where handoff is valid', async () => {
    for (const scenarioLocal2 of [
      { ...SCENARIO_OK, roteador: null },
      { ...SCENARIO_OK, roteador: router({ sticky: false }) },
      { ...SCENARIO_OK, roteador: router({ senderRoutes: [{ telefone: '5511999990000' }] }) },
      {
        ...SCENARIO_OK,
        agenteDaCampanha: AGENT_CAMPAIGN,
        publicados: { ...SCENARIO_OK.publicados, [AGENT_CAMPAIGN]: null },
      },
    ]) {
      const p = poolFake(scenarioLocal2);
      expect(await ferramentaDePassagemEntreAgentes(p.db, CTX)).toBeNull();
    }
  });

  it('not offered when the only member is the current turn\'s agent', async () => {
    const p = poolFake({
      ...SCENARIO_OK,
      roteador: router({ members: router().members.filter((m) => m.agentId === AGENT_PREVIOUS) }),
    });
    expect(await ferramentaDePassagemEntreAgentes(p.db, CTX)).toBeNull();
  });

  it('destination is an enum of OTHER router members', async () => {
    const p = poolFake(SCENARIO_OK);
    const tool = await ferramentaDePassagemEntreAgentes(p.db, CTX);
    expect(tool).not.toBeNull();
    const schema = tool!.inputSchema as z.ZodType;
    expect(schema.safeParse({ destino: 'automacao' }).success).toBe(true);
    expect(schema.safeParse({ destino: 'suporte' }).success).toBe(true);
    expect(schema.safeParse({ destino: 'vendas' }).success).toBe(false);
    expect(schema.safeParse({ destino: AGENT_DESTINATION }).success).toBe(false);
  });

  it('hands off with pedido_do_agente reason, no person, turn job and action origin', async () => {
    const p = poolFake(SCENARIO_OK);
    const toolLocal = await ferramentaDePassagemEntreAgentes(p.db, CTX);
    const resultLocal2 = await toolLocal!.execute!({ destino: 'automacao' }, OPTIONS);

    expect(resultLocal2).toMatchObject({ ok: true, status: 'transferida' });
    expect(p.escritas).toHaveLength(1);
    const { sql, params } = p.escritas[0]!;
    expect(sql).toContain("'acao'");
    expect(params[2]).toBe(AGENT_DESTINATION);
    expect(params[5]).toBe('job-9');
    expect(params[7]).toBe('pedido_do_agente');
    expect(params[8]).toBeNull();
  });

  it('rejection becomes a tool result, not an exception, and writes nothing', async () => {
    const p = poolFake(SCENARIO_OK);
    const toolLocal2 = await ferramentaDePassagemEntreAgentes(p.db, CTX);

    vi.mocked(loadPublishedAgentConfigById).mockResolvedValue(published(AGENT_DESTINATION, '2026-11-10T12:00:00Z'));

    const resultLocal3 = await toolLocal2!.execute!({ destino: 'automacao' }, OPTIONS);

    expect(resultLocal3).toMatchObject({ ok: false, error: { code: 'agente_pausado' } });
    expect(p.escritas).toHaveLength(0);
    expect(CTX.noteRunError).not.toHaveBeenCalled();
  });
});
