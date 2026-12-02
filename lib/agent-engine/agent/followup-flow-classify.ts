
import type pg from 'pg';

import type { Logger } from '../obs/logger';
import type { ProviderRegistry } from '../edge/llm/providers';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import type { LeadContext } from '../edge/crm/get-lead-context';
import { extrairObjetoJsonDoTexto } from '@/lib/agent-engine/texto/extrair-json-do-texto';
import { fusoDaOrganizacao } from './fuso-da-org';
import { renderAgora } from '@/lib/tempo/agora';

const CLASSIFY_INSTRUCTION =
  "You're an auxiliary follow-up classifier (you DON'T reply to the lead). Classify the lead's LAST message below into ONE of the listed classes. Reply ONLY with JSON, without explanation: {\"class\": \"<one of the classes, exactly as listed>\"}.";

function buildClassifyMessage(candidate: string, classes: string[], hint?: string): string {
  return [
    CLASSIFY_INSTRUCTION,
    '',
    '## Possible classes',
    classes.map((c) => `- ${c}`).join('\n'),
    ...(hint ? ['', '## Additional hint from the flow', hint] : []),
    '',
    '## Lead message to classify',
    candidate,
  ].join('\n');
}


export function parseFollowupClassification(text: string, classes: string[]): string | null {
  const raw = extrairObjetoJsonDoTexto(text);
  if (raw === null || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const value = typeof obj.class === 'string' ? obj.class : null;
  return value !== null && classes.includes(value) ? value : null;
}


export async function classifyFollowupReply(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string; jobId: string },
  args: { candidateText: string; classes: string[]; hint?: string; model?: string },
  deps: { registry?: ProviderRegistry; log: Logger },
): Promise<string> {
  const call = await runModelCall(
    db,
    cfg,
    {
      tenantId: ids.tenantId,
      leadId: ids.leadId,
      jobId: ids.jobId,
      purpose: 'followup_classify',
      ...(args.model !== undefined ? { model: args.model } : {}),
      messages: [{ role: 'user', content: buildClassifyMessage(args.candidateText, args.classes, args.hint) }],
    },
    { registry: deps.registry, log: deps.log },
  );
  const cls = parseFollowupClassification(call.result.text, args.classes);
  if (cls === null) {
    throw new Error(
      'follow-up classifier: model output with no recognizable class among the configured ones — turn retried by the queue',
    );
  }
  return cls;
}

const PLAN_INSTRUCTION =
  "You're an auxiliary follow-up planner (you DON'T reply to the lead). Below are the adaptive WAITS of a follow-up flow, in the order they'll happen. Choose how long to wait in EACH one, thinking about the whole sequence — the pace between waits matters as much as each one on its own. Respect each wait's range (minimum/maximum). Reply ONLY with JSON, without explanation: {\"esperas\": [{\"node_id\": \"<wait id>\", \"aguardar_ms\": <integer in milliseconds>, \"motivo\": \"<short sentence in English explaining the choice for a human to read>\"}]}.";


export interface EsperaParaPlanejar {
  node_id: string;
  label: string;
  min_ms: number;
  max_ms: number;
  guidance?: string;
}


export interface PropostaDeEsperaBruta {
  node_id: string;
  aguardar_ms: number;
  motivo: string;
}

function buildPlanMessage(
  context: LeadContext,
  now: Date,
  waits: EsperaParaPlanejar[],
  timeZone: string,
): string {
  return [
    PLAN_INSTRUCTION,
    '',


    renderAgora(now, timeZone),
    '',
    '## Flow waits, in order',
    ...waits.map((e, i) =>
      [
        `${i + 1}. node_id: ${e.node_id} — "${e.label}"`,
        `   intervalo permitido: de ${e.min_ms}ms a ${e.max_ms}ms`,
        ...(e.guidance ? [`   flow guidance: ${e.guidance}`] : []),
      ].join('\n'),
    ),
    '',
    '## Lead context (contact + latest messages)',
    JSON.stringify(context),
  ].join('\n');
}


export function parsePlanoDeEsperas(text: string, nodeIdsOfFlow: string[]): PropostaDeEsperaBruta[] {
  const rawLocal = extrairObjetoJsonDoTexto(text);
  if (rawLocal === null || typeof rawLocal !== 'object') return [];
  const obj = rawLocal as Record<string, unknown>;
  if (!Array.isArray(obj.esperas)) return [];

  const known = new Set(nodeIdsOfFlow);
  const seen = new Set<string>();
  const proposals: PropostaDeEsperaBruta[] = [];
  for (const item of obj.esperas) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Record<string, unknown>;
    const nodeId = typeof row.node_id === 'string' ? row.node_id : null;
    if (nodeId === null || !known.has(nodeId) || seen.has(nodeId)) continue;
    const ms = typeof row.aguardar_ms === 'number' ? row.aguardar_ms : Number(row.aguardar_ms);
    if (!Number.isFinite(ms)) continue;
    seen.add(nodeId);
    proposals.push({
      node_id: nodeId,
      aguardar_ms: ms,
      motivo: typeof row.motivo === 'string' && row.motivo.trim() !== ''
        ? row.motivo.trim()
        : 'the model didn\'t explain the choice',
    });
  }
  return proposals;
}


export async function planFollowupTiming(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string; jobId: string },
  args: { context: LeadContext; esperas: EsperaParaPlanejar[]; model?: string },
  deps: { registry?: ProviderRegistry; log: Logger; clock?: () => Date },
): Promise<{ propostas: PropostaDeEsperaBruta[]; modelo: string }> {
  const now = (deps.clock ?? ((): Date => new Date()))();
  const call = await runModelCall(
    db,
    cfg,
    {
      tenantId: ids.tenantId,
      leadId: ids.leadId,
      jobId: ids.jobId,
      purpose: 'followup_decide_timing',
      ...(args.model !== undefined ? { model: args.model } : {}),
      messages: [
        {
          role: 'user',
          content: buildPlanMessage(
            args.context,
            now,
            args.esperas,
            await fusoDaOrganizacao(db, ids.tenantId, deps.log),
          ),
        },
      ],
    },
    { registry: deps.registry, log: deps.log },
  );
  const proposalsLocal = parsePlanoDeEsperas(call.result.text, args.esperas.map((e) => e.node_id));
  if (proposalsLocal.length === 0) {
    throw new Error(
      'follow-up timing planner: model output with no recognizable wait — turn retried by the queue',
    );
  }
  return { propostas: proposalsLocal, modelo: call.model };
}
