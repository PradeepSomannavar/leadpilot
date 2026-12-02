import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';

import type { FlowGraph } from '@/lib/followup/graph-schema';
import { garantirPerguntaDoRoteiro, perguntaDoRoteiroPodeSair, prepararRoteiroDoTurno, type RoteiroDoTurno, type ValidarResposta } from './roteiro-no-turno';

const GRAPH: FlowGraph = {
  nodes: [
    { id: 't', type: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
    {
      id: 'c1',
      type: 'collect',
      label: 'Name',
      position: { x: 0, y: 0 },
      config: { key: 'nome_completo', label: 'Full name', type: 'text', required: true, permite_correcao: true },
    },
    { id: 'e', type: 'end', label: 'End', position: { x: 0, y: 0 }, config: { outcome: 'converted' } },
  ],
  edges: [
    { id: 'a', source: 't', target: 'c1', priority: 0, condition: { type: 'always' } },
    { id: 'b', source: 'c1', target: 'e', priority: 0, condition: { type: 'always' } },
  ],
  settings: { max_tentativas_pergunta: 3, gatilhos: ['financiar'] },
};


const GRAPH_YES_NOT: FlowGraph = {
  ...GRAPH,
  nodes: GRAPH.nodes.map((n) =>
    n.type === 'collect'
      ? { ...n, config: { key: 'tem_cnh', label: 'Tem CNH', type: 'boolean', required: true, permite_correcao: true } }
      : n,
  ),
};


const STAGE = '11111111-1111-4111-8111-111111111111';
const INPUT_OF_CARD = '2026-10-01T10:00:00.000Z';
const BEFORE_FROM_INPUT = '2026-09-01T10:00:00.000Z';
const AFTER_FROM_INPUT = '2026-10-02T10:00:00.000Z';
const GRAPH_BY_STAGE: FlowGraph = {
  ...GRAPH,
  settings: { max_tentativas_pergunta: 3, etapas_do_funil: [STAGE] },
};


function database(
  opts: {
    roteiroJaExiste?: boolean;
    grafo?: FlowGraph;

    mensagem?: { body: string | null; media_derived_text?: string | null } | null;

    perguntasFeitas?: string[];

    tentativas?: Record<string, number>;

    lote?: Array<{ id: string; body: string | null; media_derived_text?: string | null }>;

    etapaDoContato?: string | null;

    etapaDoContatoDesde?: string | null;

    cardCriadoEm?: string;

    statusDoCard?: string;

    enrollments?: Array<{ pointer_id: string; started_at: string }>;
  } = {},
) {
  const GRAPH_OF_DATABASE = opts.grafo ?? GRAPH;
  const message =
    opts.mensagem === undefined ? { body: 'quero financiar, meu nome é Lia Mendes', media_derived_text: null } : opts.mensagem;
  let exists = opts.roteiroJaExiste ?? false;
  const sqls: string[] = [];
  const keys = new Set<string>();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push(sql);
    if (/insert into followup_enrollment_events/.test(sql) && typeof params[5] === 'string') {
      if (keys.has(params[5])) return { rows: [], rowCount: 0 };
      keys.add(params[5]);
    }
    if (/from followup_enrollments e[\s\S]*e\.status = 'coletando'/.test(sql)) {
      return exists
        ? {
            rows: [
              {
                id: 'enr-1',
                pointer_id: 'ptr-1',
                version_id: 'ver-1',
                contact_id: 'ct',
                current_node_id: 't',
                status: 'coletando',
                nome: 'Sign-up',
                graph: GRAPH_OF_DATABASE,
              },
            ],
            rowCount: 1,
          }
        : { rows: [], rowCount: 0 };
    }
    if (/select p\.id, p\.name as nome, v\.graph/.test(sql)) {
      const requestsBirth = /max\(e\.started_at\)/.test(sql);
      const births = (opts.enrollments ?? [])
        .filter((e) => e.pointer_id === 'ptr-1')
        .map((e) => e.started_at)
        .sort();
      return {
        rows: [
          {
            id: 'ptr-1',
            nome: 'Sign-up',
            graph: GRAPH_OF_DATABASE,
            ja_concluiu: false,
            ultimo_nascimento: requestsBirth ? (births.at(-1) ?? null) : null,
          },
        ],
        rowCount: 1,
      };
    }
    if (/select p\.active_version_id, v\.graph/.test(sql)) {
      return { rows: [{ active_version_id: 'ver-1', graph: GRAPH_OF_DATABASE }], rowCount: 1 };
    }
    if (/insert into followup_enrollments/.test(sql)) {
      exists = true;
      return { rows: [{ id: 'enr-1' }], rowCount: 1 };
    }
    if (/event_type in \('roteiro_tentativa', 'roteiro_pergunta_feita'\)/.test(sql)) {
      const rowsLocal = [
        ...(opts.perguntasFeitas ?? []).map((field) => ({ tipo: 'roteiro_pergunta_feita', campo: field, n: 1 })),
        ...Object.entries(opts.tentativas ?? {}).map(([fieldLocal, n]) => ({ tipo: 'roteiro_tentativa', campo: fieldLocal, n })),
      ];
      return { rows: rowsLocal, rowCount: rowsLocal.length };
    }
    if (/from messages/.test(sql)) {
      const rowsLocal2 = opts.lote ?? (message === null ? [] : [{ id: 'msg-1', ...message }]);
      return { rows: rowsLocal2, rowCount: rowsLocal2.length };
    }


    if (/from crm_leads/.test(sql)) {
      const stage = opts.etapaDoContato ?? null;


      const onlyOpen = /status = 'open'/.test(sql);
      if (stage === null || (onlyOpen && (opts.statusDoCard ?? 'open') !== 'open')) {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [
          {
            stage_id: stage,
            stage_changed_at: opts.etapaDoContatoDesde === undefined ? INPUT_OF_CARD : opts.etapaDoContatoDesde,
            created_at: opts.cardCriadoEm ?? INPUT_OF_CARD,
          },
        ],
        rowCount: 1,
      };
    }
    if (/select custom_fields from contacts/.test(sql)) return { rows: [{ custom_fields: {} }], rowCount: 1 };
    if (/insert into followup_enrollment_events|update /.test(sql)) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as unknown as pg.Pool, query, sqls };
}

function log() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

const turn = {
  organizationId: 'org',
  contactId: 'ct',
  conversationId: 'conv',
  texto: 'quero financiar, meu nome é Lia Mendes',
  messageId: 'msg-1',
  flowPointerDoRoteador: null,
  mensagens: [{ de: 'cliente' as const, texto: 'quero financiar, meu nome é Lia Mendes' }],
};

const withoutRead: ValidarResposta = async () => ({ resultado: 'nao_respondeu' });

describe('prepararRoteiroDoTurno', () => {
  it('disabled switch: null without any query, even with an ongoing script', async () => {
    const b = database({ roteiroJaExiste: true });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => false, validar: withoutRead, log: log() as never },
      turn,
    );
    expect(r).toBeNull();
    expect(b.query).not.toHaveBeenCalled();
  });

  it('no script or trigger word: null, creates nothing', async () => {
    const b = database({ mensagem: { body: 'oi, tudo bem?' } });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r).toBeNull();
    expect(b.sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);
  });

  it('trigger word starts script; without validator reading, trigger text is NOT an answer', async () => {
    const b = database();
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      turn,
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(r?.estado.situacao.pendentes.map((n) => n.config.key)).toEqual(['nome_completo']);
    expect(r?.bloco).toContain('Roteiro de atendimento ativo — Sign-up');
    expect(b.sqls.some((s) => /update contacts/.test(s))).toBe(false);
  });

  it('deterministic capture does not run in the starting turn: "sim, quero financiar" does not answer CNH', async () => {
    const b = database({ grafo: GRAPH_YES_NOT, mensagem: { body: 'sim, quero financiar' } });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'sim, quero financiar' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(b.sqls.some((s) => /update contacts/.test(s))).toBe(false);
    expect(r?.estado.situacao.pendentes.map((n) => n.config.key)).toEqual(['tem_cnh']);
  });

  it('starting turn immediately records what the validator read from the message', async () => {
    const b = database();
    const r = await prepararRoteiroDoTurno(
      {
        pool: b.pool,
        moduloLigado: async () => true,
        validar: async () => ({ resultado: 'respondeu', respostas: [{ campo: 'nome_completo', valor: 'Lia Mendes' }] }),
        log: log() as never,
      },
      turn,
    );
    expect(b.sqls.some((s) => /update contacts/.test(s))).toBe(true);
    expect(r?.estado.situacao.pendentes).toHaveLength(0);
  });

  it('router starts the intent\'s script without checking trigger words', async () => {
    const b = database({ mensagem: { body: 'oi' } });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi', flowPointerDoRoteador: 'ptr-1' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(b.sqls.some((s) => /select p\.id, p\.name as nome, v\.graph/.test(s))).toBe(false);
  });

  it('turn logs never include customer text or read values', async () => {
    const b = database({ roteiroJaExiste: true, mensagem: { body: 'meu CPF é 529.982.247-25 e sou Lia Mendes' } });
    const l = log();
    await prepararRoteiroDoTurno(
      {
        pool: b.pool,
        moduloLigado: async () => true,
        validar: async () => ({ resultado: 'respondeu', respostas: [{ campo: 'nome_completo', valor: 'Lia Mendes' }] }),
        log: l as never,
      },
      { ...turn, texto: 'meu CPF é 529.982.247-25 e sou Lia Mendes' },
    );
    const everything = JSON.stringify([...l.info.mock.calls, ...l.warn.mock.calls]);
    expect(l.info).toHaveBeenCalled();
    expect(everything).not.toContain('529');
    expect(everything).not.toContain('Lia');
  });

  it('failed database: turn continues without script (null), with a warning', async () => {
    const l = log();
    const r = await prepararRoteiroDoTurno(
      {
        pool: { query: async () => { throw new Error('conexão caiu'); } } as unknown as pg.Pool,
        moduloLigado: async () => true,
        validar: withoutRead,
        log: l as never,
      },
      turn,
    );
    expect(r).toBeNull();
    expect(l.warn).toHaveBeenCalled();
  });
});

describe('prepararRoteiroDoTurno — pipeline-stage entry (#2630)', () => {
  const withoutTrigger = { body: 'oi, tudo bem?' };


  function startedWith(b: ReturnType<typeof database>, origin: string): boolean {
    return b.query.mock.calls
      .filter(([sql]) => /insert into followup_enrollment_events/.test(String(sql)))
      .map(([, params]) => params as unknown[])
      .filter((p) => p[3] === 'roteiro_iniciado')
      .some((p) => (JSON.parse(String(p[4])) as { origem?: string }).origem === origin);
  }

  it('⭐ card at the stage and no trigger word: script starts with stage origin in the trace', async () => {
    const b = database({ grafo: GRAPH_BY_STAGE, mensagem: withoutTrigger, etapaDoContato: STAGE });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(b.sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(true);
    expect(
      startedWith(b, 'etapa'),
      'a trilha precisa dizer que quem armou foi a etapa, e não a palavra-gatilho',
    ).toBe(true);
  });

  it('card at ANOTHER stage: nothing starts; the script stage enables it', async () => {
    const b = database({
      grafo: GRAPH_BY_STAGE,
      mensagem: withoutTrigger,
      etapaDoContato: '22222222-2222-4222-8222-222222222222',
    });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r).toBeNull();
    expect(b.sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);
  });

  it('contact without card: no stage enables it and script search is not repeated unnecessarily', async () => {
    const b = database({ grafo: GRAPH_BY_STAGE, mensagem: withoutTrigger });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r).toBeNull();


    expect(b.sqls.filter((s) => /select p\.id, p\.name as nome, v\.graph/.test(s))).toHaveLength(1);
  });

  it('⭐ ROUTER overrides stage: selected script means no stage read', async () => {
    const b = database({ grafo: GRAPH_BY_STAGE, mensagem: withoutTrigger, etapaDoContato: STAGE });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi', flowPointerDoRoteador: 'ptr-1' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(b.sqls.some((s) => /from crm_leads/.test(s))).toBe(false);
    expect(startedWith(b, 'roteador')).toBe(true);
  });

  it('trigger word overrides stage: explicit request beats card context', async () => {
    const graphLocal: FlowGraph = {
      ...GRAPH_BY_STAGE,
      settings: { max_tentativas_pergunta: 3, gatilhos: ['financiar'], etapas_do_funil: [STAGE] },
    };
    const b = database({ grafo: graphLocal, mensagem: { body: 'quero financiar' }, etapaDoContato: STAGE });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'quero financiar' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(b.sqls.some((s) => /from crm_leads/.test(s))).toBe(false);
    expect(startedWith(b, 'gatilho')).toBe(true);
  });

  it('⭐ card STUCK at stage with consumed entry: next turn does NOT restart', async () => {


    const b = database({
      grafo: GRAPH_BY_STAGE,
      mensagem: withoutTrigger,
      etapaDoContato: STAGE,
      enrollments: [{ pointer_id: 'ptr-1', started_at: AFTER_FROM_INPUT }],
    });
    const deps = { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never };
    const first = await prepararRoteiroDoTurno(deps, { ...turn, texto: 'oi, tudo bem?' });
    const second = await prepararRoteiroDoTurno(deps, { ...turn, texto: 'oi de novo' });
    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(b.sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);
  });

  it('NEW entry: script predating the card\'s return to stage does not consume this entry', async () => {
    const b = database({
      grafo: GRAPH_BY_STAGE,
      mensagem: withoutTrigger,
      etapaDoContato: STAGE,
      enrollments: [{ pointer_id: 'ptr-1', started_at: BEFORE_FROM_INPUT }],
    });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(startedWith(b, 'etapa')).toBe(true);
  });

  it('⭐ card created DIRECTLY at stage without `stage_changed_at`: entry uses card `created_at`', async () => {


    const b = database({
      grafo: GRAPH_BY_STAGE,
      mensagem: withoutTrigger,
      etapaDoContato: STAGE,
      etapaDoContatoDesde: null,
      cardCriadoEm: INPUT_OF_CARD,
      enrollments: [{ pointer_id: 'ptr-1', started_at: AFTER_FROM_INPUT }],
    });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r).toBeNull();
    expect(b.sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);
  });



  it('⭐ WON card remaining at stage: completed deals do not start scripts', async () => {
    const b = database({
      grafo: GRAPH_BY_STAGE,
      mensagem: withoutTrigger,
      etapaDoContato: STAGE,
      statusDoCard: 'won',
    });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r).toBeNull();
    expect(b.sqls.some((s) => /insert into followup_enrollments/.test(s))).toBe(false);

    expect(b.sqls.find((s) => /from crm_leads/.test(s)) ?? '').toMatch(/status = 'open'/);
  });

  it('⭐ unmatched trigger word: active scripts are read ONCE per turn', async () => {


    const b = database({ grafo: GRAPH_BY_STAGE, mensagem: withoutTrigger, etapaDoContato: STAGE });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, texto: 'oi, tudo bem?' },
    );
    expect(r?.iniciadoNesteTurno).toBe(true);
    expect(startedWith(b, 'etapa')).toBe(true);
    expect(b.sqls.filter((s) => /select p\.id, p\.name as nome, v\.graph/.test(s))).toHaveLength(1);
  });
});

describe('media and retry (proof finding 8; PR review 1)', () => {
  it('sticker or untranscribed audio: neither attempt nor validator', async () => {
    const b = database({ roteiroJaExiste: true, mensagem: { body: null, media_derived_text: null } });
    const validate = vi.fn(withoutRead);
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: validate, log: log() as never },
      { ...turn, texto: '[sticker]' },
    );
    expect(r).not.toBeNull();
    expect(validate).not.toHaveBeenCalled();

    const types = b.query.mock.calls
      .filter(([sql]) => /insert into followup_enrollment_events/.test(String(sql)))
      .map(([, params]) => (params as unknown[])[3]);
    expect(types).toEqual(['roteiro_mensagem']);
  });

  it('TRANSCRIBED audio: script reads transcription without history framing', async () => {
    const b = database({ roteiroJaExiste: true, mensagem: { body: null, media_derived_text: 'meu nome é Lia Mendes' } });
    const validateLocal = vi.fn(withoutRead);
    await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: validateLocal, log: log() as never },
      { ...turn, texto: '[Mídia do cliente: ele enviou um áudio…]\nConteúdo: meu nome é Lia Mendes' },
    );
    expect(validateLocal).toHaveBeenCalledWith(expect.objectContaining({ textoAtual: 'meu nome é Lia Mendes' }));
  });

  it('retrying the same message does not call the validator again', async () => {
    const b = database({ roteiroJaExiste: true });
    const validateLocal2 = vi.fn(withoutRead);
    const deps = { pool: b.pool, moduloLigado: async () => true, validar: validateLocal2, log: log() as never };
    await prepararRoteiroDoTurno(deps, turn);
    await prepararRoteiroDoTurno(deps, turn);
    expect(validateLocal2).toHaveBeenCalledTimes(1);
  });
});

describe('adversarial PR review 2 — invented data', () => {
  it('⭐ script STARTING turn: "sim, quero financiar" does not become tem_cnh = true', async () => {
    const b = database({ grafo: GRAPH_YES_NOT, mensagem: { body: 'sim, quero financiar' } });
    const validateLocal3 = vi.fn<ValidarResposta>(async () => ({ resultado: 'nao_respondeu' }));
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: validateLocal3, log: log() as never },
      { ...turn, texto: 'sim, quero financiar' },
    );

    expect(validateLocal3).toHaveBeenCalledWith(expect.objectContaining({ perguntaAtual: null }));
    expect(b.sqls.some((s) => /update contacts/.test(s))).toBe(false);
    expect(r?.estado.situacao.pendentes.map((n) => n.config.key)).toEqual(['tem_cnh']);
  });

  it('an already ASKED question becomes the current question next turn', async () => {
    const b = database({
      roteiroJaExiste: true,
      grafo: GRAPH_YES_NOT,
      mensagem: { body: 'sim' },
      perguntasFeitas: ['tem_cnh'],
    });
    const validateLocal4 = vi.fn<ValidarResposta>(async () => ({ resultado: 'nao_respondeu' }));
    await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: validateLocal4, log: log() as never },
      { ...turn, texto: 'sim' },
    );
    expect(validateLocal4).toHaveBeenCalledWith(expect.objectContaining({ perguntaAtual: 'tem_cnh' }));
  });

  it('⭐ LATE REPLY (#1130, @vgamkt): exhausted question reaches validator and its reading is stored', async () => {


    const graphLocal2: FlowGraph = {
      ...GRAPH,
      nodes: [
        GRAPH.nodes[0]!,
        {
          id: 'c1',
          type: 'collect',
          label: 'City',
          position: { x: 0, y: 0 },
          config: { key: 'cidade', label: 'City', type: 'text', required: true, permite_correcao: false },
        },
        {
          id: 'c2',
          type: 'collect',
          label: 'CNH',
          position: { x: 0, y: 0 },
          config: { key: 'tem_cnh', label: 'Tem CNH', type: 'boolean', required: true, permite_correcao: false },
        },
        GRAPH.nodes[2]!,
      ],
      edges: [
        { id: 'a', source: 't', target: 'c1', priority: 0, condition: { type: 'always' } },
        { id: 'b', source: 'c1', target: 'c2', priority: 0, condition: { type: 'always' } },
        { id: 'c', source: 'c2', target: 'e', priority: 0, condition: { type: 'always' } },
      ],
    };
    const b = database({
      roteiroJaExiste: true,
      grafo: graphLocal2,
      mensagem: { body: 'ah, eu moro em Campinas' },
      perguntasFeitas: ['cidade', 'tem_cnh'],
      tentativas: { cidade: 3 },
    });
    const validateLocal5 = vi.fn<ValidarResposta>(async () => ({
      resultado: 'respondeu',
      respostas: [{ campo: 'cidade', valor: 'Campinas' }],
    }));
    await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: validateLocal5, log: log() as never },
      { ...turn, texto: 'ah, eu moro em Campinas' },
    );

    const args = validateLocal5.mock.calls[0]![0];
    expect(args.perguntas.map((p) => p.key)).toEqual(['tem_cnh']);
    expect(args.esgotados?.map((p) => p.key)).toEqual(['cidade']);
    const recording = b.query.mock.calls.find(([sql]) => /update contacts/.test(sql));
    expect(recording, 'a resposta tardia precisa chegar ao contato').toBeDefined();
    expect(recording![1]).toEqual(expect.arrayContaining(['cidade', 'Campinas']));
  });

  it('⭐ burst "oi" + "meu cpf é 529.982.247-25": validator reads the BATCH; retry does not reread', async () => {
    const b = database({
      roteiroJaExiste: true,
      lote: [
        { id: 'm1', body: 'oi' },
        { id: 'm2', body: 'meu cpf é 529.982.247-25' },
      ],
    });
    const validateLocal6 = vi.fn<ValidarResposta>(async () => ({ resultado: 'nao_respondeu' }));
    const deps = { pool: b.pool, moduloLigado: async () => true, validar: validateLocal6, log: log() as never };
    await prepararRoteiroDoTurno(deps, { ...turn, messageId: 'm1', texto: 'oi' });
    expect(validateLocal6).toHaveBeenCalledWith(
      expect.objectContaining({ textoAtual: 'oi\nmeu cpf é 529.982.247-25' }),
    );
    await prepararRoteiroDoTurno(deps, { ...turn, messageId: 'm1', texto: 'oi' });
    expect(validateLocal6).toHaveBeenCalledTimes(1);
  });
});

describe('garantirPerguntaDoRoteiro', () => {
  async function scriptActive() {
    const b = database({ roteiroJaExiste: true });
    const r = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, messageId: null },
    );
    return { roteiro: r!, b };
  }

  it('model already asked: engine does not ask again', async () => {
    const { roteiro: script, b } = await scriptActive();
    const send = vi.fn(async () => true);
    await garantirPerguntaDoRoteiro(
      { pool: b.pool, log: log() as never },
      { organizationId: 'org', roteiro: script, corposEnviados: ['Great! What is your full name?'], enviar: send },
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('model did not ask: engine sends the question through the chain', async () => {
    const { roteiro: scriptLocal, b } = await scriptActive();
    const sendLocal = vi.fn(async () => true);
    await garantirPerguntaDoRoteiro(
      { pool: b.pool, log: log() as never },
      { organizationId: 'org', roteiro: scriptLocal, corposEnviados: ['Temos várias opções de financiamento.'], enviar: sendLocal },
    );
    expect(sendLocal).toHaveBeenCalledWith('Full name?');
  });
});

describe('#1943 — turn discarded as stale does not emit the script question', () => {
  async function scriptActiveWithDiscard(): Promise<{ roteiro: RoteiroDoTurno; b: ReturnType<typeof database> }> {
    const b = database({ roteiroJaExiste: true });
    const scriptLocal2 = await prepararRoteiroDoTurno(
      { pool: b.pool, moduloLigado: async () => true, validar: withoutRead, log: log() as never },
      { ...turn, messageId: null },
    );
    return { roteiro: scriptLocal2!, b };
  }

  it('perguntaDoRoteiroPodeSair: discarded turn vetoes; send cap still applies', () => {
    expect(perguntaDoRoteiroPodeSair({ turnoDescartado: true, seq: 0, maxSendsPerTurn: 5 })).toBe(false);
    expect(perguntaDoRoteiroPodeSair({ turnoDescartado: true, seq: 4, maxSendsPerTurn: 5 })).toBe(false);

    expect(perguntaDoRoteiroPodeSair({ turnoDescartado: false, seq: 0, maxSendsPerTurn: 5 })).toBe(true);
    expect(perguntaDoRoteiroPodeSair({ turnoDescartado: false, seq: 5, maxSendsPerTurn: 5 })).toBe(false);
  });

  it('⭐ discarded turn: garantirPerguntaDoRoteiro neither sends nor records roteiro_pergunta_feita', async () => {
    const { roteiro: scriptLocal3, b } = await scriptActiveWithDiscard();
    const sendLocal2 = vi.fn(async () =>
      perguntaDoRoteiroPodeSair({ turnoDescartado: true, seq: 0, maxSendsPerTurn: 5 }),
    );
    await garantirPerguntaDoRoteiro(
      { pool: b.pool, log: log() as never },
      { organizationId: 'org', roteiro: scriptLocal3, corposEnviados: [], enviar: sendLocal2 },
    );
    expect(sendLocal2).toHaveBeenCalledTimes(1);
    expect(await sendLocal2.mock.results[0]!.value).toBe(false);
    const events = b.query.mock.calls
      .filter(([sql]) => /insert into followup_enrollment_events/.test(String(sql)))
      .map(([, params]) => (params as unknown[])[3]);
    expect(events).not.toContain('roteiro_pergunta_feita');

    expect(scriptLocal3.estado.situacao.pendentes.map((n) => n.config.key)).toEqual(['nome_completo']);
  });

  it('turn wiring: guard sets discard and script sending vetoes based on it', () => {
    const src = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');
    const guard = src.indexOf("code: 'resposta_obsoleta'");


    const sendsScript = src.indexOf('!perguntaDoRoteiroPodeSair(');
    const markDiscard = src.indexOf('turnoDescartado = true');
    expect(markDiscard).toBeGreaterThan(0);

    expect(src.split('turnoDescartado = true').length - 1).toBe(1);
    expect(markDiscard).toBeGreaterThan(src.indexOf('await respostaFicouObsoleta('));
    expect(markDiscard).toBeLessThan(guard);
    expect(sendsScript).toBeGreaterThan(guard);
    const aroundOfSend = src.slice(sendsScript, sendsScript + 200);
    expect(aroundOfSend).toContain('turnoDescartado');
  });
});

describe('turn order (finding 5 of #1130 proof)', () => {
  const src = readFileSync(join(process.cwd(), 'lib/agent-engine/agent/inbound-turn.ts'), 'utf8');
  const call = src.indexOf('await prepararRoteiroDoTurno(');

  it('script enters AFTER pause, human request and ambiguous opt-out', () => {
    expect(call).toBeGreaterThan(0);
    for (const lock of [
      'agentConfig.pausedAt',
      'detectHumanHandoffRequest(texto)',
      'detectAmbiguousOptOut(texto)',


      'isLeadInHandoff(pool, tenantId, leadId,',
    ]) {
      const positionLocal = src.indexOf(lock);
      expect(positionLocal, lock).toBeGreaterThan(0);
      expect(positionLocal, lock).toBeLessThan(call);
    }
  });

  it('never for blocked contacts or outside inbound turns', () => {
    const guardLocal = src.slice(src.lastIndexOf('const roteiro =', call), call);
    expect(guardLocal).toContain("liveJob().kind === 'inbound_turn'");
    expect(guardLocal).toContain('!optedOutThisTurn');
    expect(guardLocal).toContain('!preview');
  });
});
