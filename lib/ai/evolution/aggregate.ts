
import { daysBetween, toUtcDay } from '@/lib/ai/usage/aggregate';
import { LEAD_STAGES } from '@/lib/agent-engine/agent/lead-state';

export interface EvolutionInput {
  range: { from: Date; to: Date };
  memoryEntries: Array<{ created_at: string; title: string }>;
  proposalsApplied: Array<{ applied_at: string; type: string; content: string }>;

  skillInstalls: Array<{ updated_at: string; name: string }>;
  skillActivations: Array<{ created_at: string; skill_name: string }>;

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

      knowledge_searches: Array<{ day: string; value: number }>;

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

    messages_received: number;
  };
  gaps: {
    unmapped_agent_steps: Array<{ pipeline_name: string; steps: string[] }>;

    pipelines_evaluated: number;
    knowledge_near_misses: number;
    knowledge_empty: number;
    router_no_match: number;
    router_failed: number;
  };
}


function series(days: string[], rows: Array<{ created_at: string }>): Array<{ day: string; value: number }> {
  const count = new Map<string, number>();
  for (const r of rows) {
    const d = r.created_at.slice(0, 10);
    count.set(d, (count.get(d) ?? 0) + 1);
  }
  return days.map((day) => ({ day, value: count.get(day) ?? 0 }));
}

function countBy<T>(rows: T[], key: (r: T) => string | null): Record<string, number> {


  const out: Record<string, number> = Object.create(null);
  for (const r of rows) {
    const k = key(r);
    if (k === null) continue;
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function aggregateEvolution(input: EvolutionInput): EvolutionPayload {
  const days = daysBetween(input.range.from, input.range.to);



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



  const NEAR = 0.1;


  const agentSearches = input.knowledgeSearches.filter((k) => k.author_kind !== 'human');
  const teamSearches = input.knowledgeSearches.filter((k) => k.author_kind === 'human');
  let nearMisses = 0;
  let empty = 0;
  for (const k of agentSearches) {
    if (k.hits > 0) continue;
    empty += 1;


    const score = Number(k.top_score ?? NaN);
    const threshold = Number(k.threshold ?? NaN);


    if (Number.isFinite(score) && Number.isFinite(threshold) && score < threshold && score >= threshold - NEAR) {
      nearMisses += 1;
    }
  }

  const unmapped = input.pipelines
    .map((p) => {
      const declaredItems = new Set(p.hints.filter((h): h is string => h !== null));
      return {
        pipeline_name: p.name,
        steps: LEAD_STAGES.filter((s) => !declaredItems.has(s)),
      };
    })
    .filter((p) => p.steps.length > 0);



  const routerDecisions = input.routerDecisions.filter((r) => r.router_id !== null);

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
        skill_activations: series(days, input.skillActivations),
        router_decisions: series(days, routerDecisions),
        knowledge_searches: series(days, agentSearches),
        knowledge_searches_equipe: series(days, teamSearches),
      },
      by_skill: countBy(input.skillActivations, (r) => r.skill_name),
      by_intent: countBy(


        routerDecisions.filter((r) => r.outcome === 'classified' || r.outcome === 'sticky' || r.outcome === 'reclassified'),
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
      router_no_match: routerDecisions.filter((r) => r.outcome === 'no_match').length,
      router_failed: routerDecisions.filter((r) => r.outcome === 'classifier_failed').length,
    },
  };
}
