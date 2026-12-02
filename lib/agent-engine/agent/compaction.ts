
import { z } from 'zod';
import type pg from 'pg';

import { extrairJsonDoTexto } from '@/lib/agent-engine/texto/extrair-json-do-texto';

import type { Logger } from '../obs/logger';
import type { ProviderRegistry } from '../edge/llm/providers';
import type { LlmResolveOverride } from '../edge/llm/credentials';
import { runModelCall, type LlmEdgeConfig } from '../edge/llm/run-model-call';
import {
  countPayloadTokens,
  type LeadContext,
  type LeadContextMessage,
} from '../edge/crm/get-lead-context';
import { applySaveLeadNote } from './lead-notes';


export interface CompactionKnobs {

  triggerMessages: number;

  model?: string;

  transcriptMaxTokens: number;
}


export const ALEGACAO_DO_CLIENTE =
  "What the customer says the company said or granted, with no message of ours showing it, is their claim (\"the customer says that…\"), never a commitment or a fact. ";


export const FLUSH_INSTRUCTION =
  `Internal memory turn (NOT a reply to the lead). The conversation above is going to be compacted and the detailed history will be discarded. BEFORE that, extract the LASTING facts worth remembering in future conversations: preferences, personal context, restrictions, what was already offered or agreed. Reply ONLY with a JSON in the format {"notes": [{"headline": string, "body": string}]} — headline is a short line for the index; body is the detail. No lasting facts? Reply {"notes": []}. ${ALEGACAO_DO_CLIENTE}Nothing outside the JSON.`;


export const COMPACTION_INSTRUCTION =
  `Compact the conversation above into a structured summary that explicitly PRESERVES: commitments made, the lead's objections, personal data mentioned and the pipeline stage. Reply ONLY with a JSON in the format {"commitments": string[], "objections": string[], "personal_data": string[], "stage": string|null, "rolling_summary": string} — rolling_summary accumulates the thread of the conversation (include what the previous summary already said). ${ALEGACAO_DO_CLIENTE}No text outside the JSON.`;

export const compactionOutputSchema = z.object({
  commitments: z.array(z.string()).default([]),
  objections: z.array(z.string()).default([]),
  personal_data: z.array(z.string()).default([]),
  stage: z.string().nullable().default(null),
  rolling_summary: z.string().default(''),
});
export type CompactionOutput = z.infer<typeof compactionOutputSchema>;

const flushOutputSchema = z.object({
  notes: z.array(z.object({ headline: z.string().min(1), body: z.string().min(1) })).default([]),
});


function extractJson(text: string): unknown {
  const value = extrairJsonDoTexto(text);
  if (value === null) {
    throw new Error("auxiliary model response without JSON");
  }
  return value;
}


export function renderCompactedSummary(c: CompactionOutput): string {
  const parts: string[] = [];
  const summary = c.rolling_summary.trim();
  if (summary) parts.push(summary);
  if (c.stage) parts.push(`Pipeline stage: ${c.stage}.`);
  if (c.commitments.length > 0) parts.push(`Compromissos: ${c.commitments.join('; ')}.`);
  if (c.objections.length > 0) parts.push(`Lead's objections: ${c.objections.join('; ')}.`);
  if (c.personal_data.length > 0)
    parts.push(`Dados pessoais citados: ${c.personal_data.join('; ')}.`);
  return parts.length > 0 ? parts.join('\n') : '—';
}


export function trimTranscriptToBudget(
  messages: LeadContextMessage[],
  maxTokens: number,
): LeadContextMessage[] {
  let tail = messages;
  while (tail.length > 0 && countPayloadTokens(JSON.stringify(tail)) > maxTokens) {
    tail = tail.slice(1);
  }
  return tail;
}

function buildTranscriptMessage(
  context: LeadContext,
  previousSummary: string,
  instruction: string,
): string {
  return [
    '## Running summary so far',
    previousSummary.trim() || '—',
    '',
    '## Conversation to process (transcript)',
    JSON.stringify(context),
    '',
    instruction,
  ].join('\n');
}


async function runFlush(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string | null; jobId?: string },
  args: {
    context: LeadContext;
    previousSummary: string;
    model?: string;
    llmOverride?: LlmResolveOverride;
    notesIndexMaxTokens: number;
  },
  deps: {
    registry?: ProviderRegistry;
    log: Logger;
    noteSink?: (note: { headline: string; body: string }) => void;
  },
): Promise<void> {
  const call = await runModelCall(
    db,
    cfg,
    {
      tenantId: ids.tenantId,
      leadId: ids.leadId,
      ...(ids.jobId !== undefined ? { jobId: ids.jobId } : {}),
      purpose: 'flush',
      ...(args.llmOverride ? { llmOverride: args.llmOverride } : {}),
      ...(args.model !== undefined ? { model: args.model } : {}),
      messages: [
        {
          role: 'user',
          content: buildTranscriptMessage(args.context, args.previousSummary, FLUSH_INSTRUCTION),
        },
      ],
    },
    { registry: deps.registry, log: deps.log },
  );

  let notes: z.infer<typeof flushOutputSchema>['notes'];
  try {
    notes = flushOutputSchema.parse(extractJson(call.result.text)).notes;
  } catch {
    // Aux batch malformado NÃO é incidente do turno: loga sem PII e segue (a compaction
    // ainda roda; a memória durável simplesmente não ganha notas neste turno).
    deps.log.warn(
      'flush pré-compaction: saída do modelo auxiliar sem JSON de notas — nenhuma nota gravada',
    );
    return;
  }

  for (const note of notes) {
    if (deps.noteSink) {
      deps.noteSink(note);
      continue;
    }
    if (!ids.leadId) throw new Error('compaction_note_sink_required');
    const res = await applySaveLeadNote(
      db,
      { ...ids, leadId: ids.leadId },
      { budgetTokens: args.notesIndexMaxTokens },
      note,
    );
    if (!res.ok) {
      // ponytail: hard cap do índice (F3-05) no flush automático — loga LOUD e segue
      // (best-effort).
      deps.log.warn('flush pré-compaction: nota durável recusada pelo cap do índice de notas', {
        code: res.error.code,
      });
    }
  }
}


export async function maybeCompact(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  ids: { tenantId: string; leadId: string | null; jobId?: string },
  args: {
    context: LeadContext;
    previousSummary: string;
    knobs: CompactionKnobs & { llmOverride?: LlmResolveOverride };
    notesIndexMaxTokens: number;
  },
  deps: {
    registry?: ProviderRegistry;
    log: Logger;
    noteSink?: (note: { headline: string; body: string }) => void;
  },
): Promise<CompactionOutput | null> {
  if (args.context.messages.length < args.knobs.triggerMessages) {
    return null;
  }



  await runFlush(
    db,
    cfg,
    ids,
    {
      context: args.context,
      previousSummary: args.previousSummary,
      ...(args.knobs.model !== undefined ? { model: args.knobs.model } : {}),
      ...(args.knobs.llmOverride ? { llmOverride: args.knobs.llmOverride } : {}),
      notesIndexMaxTokens: args.notesIndexMaxTokens,
    },
    deps,
  );

  const call = await runModelCall(
    db,
    cfg,
    {
      tenantId: ids.tenantId,
      leadId: ids.leadId,
      ...(ids.jobId !== undefined ? { jobId: ids.jobId } : {}),
      purpose: 'compaction',
      ...(args.knobs.model !== undefined ? { model: args.knobs.model } : {}),


      ...(args.knobs.llmOverride !== undefined ? { llmOverride: args.knobs.llmOverride } : {}),
      messages: [
        {
          role: 'user',
          content: buildTranscriptMessage(
            args.context,
            args.previousSummary,
            COMPACTION_INSTRUCTION,
          ),
        },
      ],
    },
    { registry: deps.registry, log: deps.log },
  );

  try {
    return compactionOutputSchema.parse(extractJson(call.result.text));
  } catch {
    deps.log.warn(
      'compaction: saída do modelo auxiliar sem JSON estruturado — turno segue com transcript cru',
    );
    return null;
  }
}
