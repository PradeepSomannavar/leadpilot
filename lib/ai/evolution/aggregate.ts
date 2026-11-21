/** Agregador puro do Painel de Evolução (Fase 4 do épico do Harness). */
import { daysBetween, toUtcDay } from '@/lib/ai/usage/aggregate';
import { LEAD_STAGES } from '@/lib/agent-engine/agent/lead-state';

export interface EvolutionInput {
  range: { from: Date; to: Date };
  memoryEntries: Array<{ created_at: string; title: string }>;
  proposalsApplied: Array<{ applied_at: string; type: string; content: string }>;
  /**
   * `skill_pointers` NÃO tem `created_at` — só `updated_at`, e ele é exatamente o
   * momento em que o ponteiro se moveu, isto é, quando a skill foi instalada ou …
   */
  skillInstalls: Array<{ updated_at: string; name: string }>;
  skillActivations: Array<{ created_at: string; skill_name: string }>;
  /**
   * `router_id` nulo é o turno de um NÚMERO SEM ROTEADOR (#4340): a linha existe
   * para deixar rastro, não é decisão de roteador nenhum, e não entra em nenhuma …
   */
  routerDecisions: Array<{
    created_at: string;
    outcome: string;
    intent_name: string | null;
    router_id?: string | null;
  }>;
  knowledgeSearches: Array<{
    created_at: string;
    hits: number;
    top_score: number | null;
    threshold: number;
    /**
     * `'human'` = o atendente perguntou pela caixa "Acervo" da conversa (0484).
     * Ausente conta como `'ai'`:
     */
    author_kind?: string | null;
  }>;
  stageTransitions: Array<{ created_at: string; to_stage: string }>;
  costCents: number;
  inboundCount: number;
  handoffCount: number;
  pipelines: Array<{ name: string; hints: Array<string | null> }>;
}

export interface TimelineItem {
  day: string;
  kind: 'memory' | 'proposal' | 'skill';
  title: string;
}

export interface EvolutionPayload {
  range: { from: string; to: string };
  learned: {
    memory_entries: number;
    proposals_applied: number;
    skills_installed: number;
    timeline: TimelineItem[];
  };
  activity: {
    series: {
      skill_activations: Array<{ day: string; value: number }>;
      router_decisions: Array<{ day: string; value: number }>;
      /** Só as buscas do AGENTE — é delas que os `gaps` de acervo falam. */
      knowledge_searches: Array<{ day: string; value: number }>;
      /** Buscas da EQUIPE pela caixa "Acervo" da conversa: série própria, nunca somada à do agente. */
      knowledge_searches_equipe: Array<{ day: string; value: number }>;
    };
    by_skill: Record<string, number>;
    by_intent: Record<string, number>;
  };
  outcome: {
    stage_transitions: number;
    won: number;
    lost: number;
    handoff_rate: number;
    cost_cents: number;
    /**
     * Mensagens recebidas de clientes na janela — o denominador de `handoff_rate`,
     * e o único campo do payload que responde "houve atendimento?".
     */
    messages_received: number;
  };
  gaps: {
    unmapped_agent_steps: Array<{ pipeline_name: string; steps: string[] }>;
    /**
     * Quantos funis foram EXAMINADOS para produzir `unmapped_agent_steps`.
     * Sem isto, lista vazia é ambígua:
     */
    pipelines_evaluated: number;
    knowledge_near_misses: number;
    knowledge_empty: number;
    router_no_match: number;
    router_failed: number;
  };
}

/** Série diária densa: dia sem evento vale 0, nunca some do eixo. */
function serie(days: string[], rows: Array<{ created_at: string }>): Array<{ day: string; value: number }> {
  const contagem = new Map<string, number>();
  for (const r of rows) {
    const d = r.created_at.slice(0, 10);
    contagem.set(d, (contagem.get(d) ?? 0) + 1);
  }
  return days.map((day) => ({ day, value: contagem.get(day) ?? 0 }));
}

function contaPor<T>(rows: T[], chave: (r: T) => string | null): Record<string, number> {
  // ⚠️ SEM PROTÓTIPO, de propósito. As chaves aqui são nome de skill e nome de
  // intenção — texto do cliente (skill vem de .zip enviado;
  const out: Record<string, number> = Object.create(null);
  for (const r of rows) {
    const k = chave(r);
    if (k === null) continue;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function aggregateEvolution(input: EvolutionInput): EvolutionPayload {
  const days = daysBetween(input.range.from, input.range.to);

  // Ordena pelo timestamp CRU e só depois trunca para o dia. Ordenar por `day`
  // desempata pelo bloco de origem (memória → proposta → skill), não pela hora …
  const timeline: TimelineItem[] = [
    ...input.memoryEntries.map((m) => ({ at: m.created_at, kind: 'memory' as const, title: m.title })),
    ...input.proposalsApplied.map((p) => ({
      at: p.applied_at,
      kind: 'proposal' as const,
      title: p.content.slice(0, 120),
    })),
    ...input.skillInstalls.map((s) => ({ at: s.updated_at, kind: 'skill' as const, title: s.name })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map(({ at, kind, title }) => ({ day: at.slice(0, 10), kind, title }));

  // "Quase acertou" é a busca que NÃO trouxe nada e cujo melhor candidato ficou
  // logo abaixo do limiar.
  const PERTO = 0.1;
  // A busca do ATENDENTE não entra aqui: a tela lê `knowledge_empty` como
  // "pergunta de cliente que o agente não soube responder", e a pergunta …
  const buscasDoAgente = input.knowledgeSearches.filter((k) => k.author_kind !== 'human');
  const buscasDaEquipe = input.knowledgeSearches.filter((k) => k.author_kind === 'human');
  let nearMisses = 0;
  let empty = 0;
  for (const k of buscasDoAgente) {
    if (k.hits > 0) continue;
    empty += 1;
    // ⚠️ COERÇÃO OBRIGATÓRIA. `top_score` e `threshold` são `numeric` no Postgres,
    // e `numeric` não tem parser default no node-postgres — chega como STRING …
    const nota = Number(k.top_score ?? NaN);
    const limiar = Number(k.threshold ?? NaN);
    // `nota < limiar` é a metade "abaixo do limiar" da regra. Hoje o único emissor
    // (`search-knowledge.ts`) garante `hits === 0 ⇒ top_score < threshold`, mas essa …
    if (Number.isFinite(nota) && Number.isFinite(limiar) && nota < limiar && nota >= limiar - PERTO) {
      nearMisses += 1;
    }
  }

  const unmapped = input.pipelines
    .map((p) => {
      const declarados = new Set(p.hints.filter((h): h is string => h !== null));
      return {
        pipeline_name: p.name,
        steps: LEAD_STAGES.filter((s) => !declarados.has(s)),
      };
    })
    .filter((p) => p.steps.length > 0);

  // O número sem roteador grava uma linha `no_match` com `router_id` nulo a
  // cada turno (#4340) — e esse é o estado NORMAL de quem nunca criou roteador. …
  const decisoesDeRoteador = input.routerDecisions.filter((r) => r.router_id !== null);

  return {
    range: { from: toUtcDay(input.range.from), to: toUtcDay(input.range.to) },
    learned: {
      memory_entries: input.memoryEntries.length,
      proposals_applied: input.proposalsApplied.length,
      skills_installed: input.skillInstalls.length,
      timeline,
    },
    activity: {
      series: {
        skill_activations: serie(days, input.skillActivations),
        router_decisions: serie(days, decisoesDeRoteador),
        knowledge_searches: serie(days, buscasDoAgente),
        knowledge_searches_equipe: serie(days, buscasDaEquipe),
      },
      by_skill: contaPor(input.skillActivations, (r) => r.skill_name),
      by_intent: contaPor(
        // Só estes três outcomes carregam `intent_name` não-nulo (ver
        // `resolve-turn-agent.ts`);
        decisoesDeRoteador.filter((r) => r.outcome === 'classified' || r.outcome === 'sticky' || r.outcome === 'reclassified'),
        (r) => r.intent_name,
      ),
    },
    outcome: {
      stage_transitions: input.stageTransitions.length,
      won: input.stageTransitions.filter((t) => t.to_stage === 'won').length,
      lost: input.stageTransitions.filter((t) => t.to_stage === 'lost').length,
      handoff_rate: input.inboundCount > 0 ? input.handoffCount / input.inboundCount : 0,
      cost_cents: input.costCents,
      messages_received: input.inboundCount,
    },
    gaps: {
      unmapped_agent_steps: unmapped,
      pipelines_evaluated: input.pipelines.length,
      knowledge_near_misses: nearMisses,
      knowledge_empty: empty,
      router_no_match: decisoesDeRoteador.filter((r) => r.outcome === 'no_match').length,
      router_failed: decisoesDeRoteador.filter((r) => r.outcome === 'classifier_failed').length,
    },
  };
}
