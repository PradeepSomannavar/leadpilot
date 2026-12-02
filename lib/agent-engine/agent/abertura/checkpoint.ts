

import { z } from "zod";

import {
  currentExecutionBoundary,
  guardServiceEffect,
} from "@/lib/atendimento/fronteira-server";
import { extrairJsonDoTexto } from "@/lib/agent-engine/texto/extrair-json-do-texto";

import type { Queryable } from "../../queue/queue";
import {
  DECLARACAO_INSTRUCTION,
  declaracaoDoTurnoSchema,
  instrucaoDeDeclaracao,
  intencaoSchema,
  promessaSchema,
  type DeclaracaoDoTurno,
} from "../declaracao";
import { falaDoMotor, type Idioma } from "../idioma-do-turno";


export const checkpointContentSchema = z.object({
  commitments: z.array(z.string()).default([]),
  objections: z.array(z.string()).default([]),
  next_action: z.string().nullable().default(null),
  rolling_summary: z.string().default(''),

  declaracao: declaracaoDoTurnoSchema.optional(),
});
export type CheckpointContent = z.infer<typeof checkpointContentSchema>;


export interface LeadCheckpointRow extends Omit<CheckpointContent, 'declaracao'> {
  id: string;
  seq: string;
  organization_id: string;
  contact_id: string;
  job_id: string | null;
  created_at: Date;
  declaracao: DeclaracaoDoTurno | null;
}


const CLOSURE_WITHOUT_TEXT_OUTSIDE = ' No text outside the JSON.';

const CHECKPOINT_BASE =
  'Close the turn NOW. Reply ONLY with valid JSON in the format {"commitments": string[], "objections": string[], "next_action": string|null, "rolling_summary": string} — commitments made, the lead\'s objections, the next action and the cumulative summary of the conversation so far (keep what\'s still valid from the previous summary; replace facts superseded by the results of the actions completed in this turn). In `next_action`, write the action that comes AFTER the reply you\'re waiting for — never the question you just asked. If the turn ended with a question, the next action is what to do WITH the answer when it arrives. ';

export const CHECKPOINT_INSTRUCTION = CHECKPOINT_BASE + DECLARACAO_INSTRUCTION + CLOSURE_WITHOUT_TEXT_OUTSIDE;


export function instrucaoDeFechamento(idioma: Idioma = 'en'): string {
  if (idioma === 'en') return CHECKPOINT_INSTRUCTION;
  return falaDoMotor(CHECKPOINT_BASE, idioma) + instrucaoDeDeclaracao(idioma) + falaDoMotor(CLOSURE_WITHOUT_TEXT_OUTSIDE, idioma);
}


export function instrucaoDeFechamentoNoIdioma<T extends object>(
  messages: readonly T[],
  idioma: Idioma,
): T[] {
  if (idioma === 'en') return [...messages];
  const translated = instrucaoDeFechamento(idioma);
  return messages.map((mensagem) =>
    (mensagem as { content?: unknown }).content === CHECKPOINT_INSTRUCTION
      ? ({ ...mensagem, content: translated } as T)
      : mensagem,
  );
}

export async function insertCheckpoint(
  db: Queryable,
  input: { tenantId: string; leadId: string; jobId: string; content: CheckpointContent },
): Promise<void> {
  await guardServiceEffect();
  const boundary = currentExecutionBoundary();
  await db.query(
    `insert into lead_checkpoints (organization_id, contact_id, job_id, commitments, objections, next_action, rolling_summary, declaracao, conversation_id, service_revision, demanda_id, demanda_revision)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      input.tenantId,
      input.leadId,
      input.jobId,
      JSON.stringify(input.content.commitments),
      JSON.stringify(input.content.objections),
      input.content.next_action,
      input.content.rolling_summary,


      input.content.declaracao === undefined ? null : JSON.stringify(input.content.declaracao),
      boundary?.conversation_id ?? null,
      boundary?.service_revision ?? null,
      boundary?.demanda_id ?? null,
      boundary?.demanda_revision ?? null,
    ],
  );
}


export class FechamentoRecusado extends Error {
  constructor(
    message: string,
    readonly problemas: string,
    readonly paraOModelo: string = problemas,
  ) {
    super(message);
    this.name = 'FechamentoRecusado';
  }
}


export function parseCheckpointText(text: string): CheckpointContent {
  const raw = extrairJsonDoTexto(text);
  if (raw === null) {
    throw new FechamentoRecusado(
      'turn closing without checkpoint JSON — run retried by the queue',
      'the response didn\'t have a valid JSON object',
    );
  }
  const parsed = checkpointContentSchema.safeParse(raw);
  if (!parsed.success) {
    const where = (i: (typeof parsed.error.issues)[number]) => `${i.path.join('.') || '(raiz)'}: ${i.code}`;
    const issues = parsed.error.issues.map(where).join('; ');
    const forModel = parsed.error.issues
      .map((i) =>
        i.code === 'unrecognized_keys' ? `${where(i)} (fields that don't exist: ${i.keys.join(', ')})` : where(i),
      )
      .join('; ');
    throw new FechamentoRecusado(
      `closing checkpoint with invalid shape (${issues}) — run retried by the queue`,
      issues,
      forModel,
    );
  }
  return parsed.data;
}


export function correcaoDoFechamento(issuesLocal: string): string {
  const fieldsLocal = (schema: { shape: object }) => Object.keys(schema.shape);
  const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}`);
  const declaracao = fieldsLocal(declaracaoDoTurnoSchema);
  const items: Record<string, string[]> = {
    intencoes: fieldsLocal(intencaoSchema),
    promessas: fieldsLocal(promessaSchema),
  };
  const inside = declaracao
    .map((c) => (items[c] ? `${c} (each item with ${list(items[c])})` : c));
  return (
    `The closing JSON was refused: ${issuesLocal}. The field names are fixed and stay exactly like this: ${list(fieldsLocal(checkpointContentSchema))}; inside declaracao: ${list(inside)}. Reply again with ONLY the JSON, with these names and no others. No text outside the JSON.`
  );
}


export async function fecharOTurno<R extends { text: string; callId?: string | null; model?: string }>(options: {
  pedir: (extra: Array<{ role: 'assistant' | 'user'; content: string }>) => Promise<R>;

  ajustar?: (text: string) => string;

  reserva?: { modelo: string; pedir: () => Promise<R> };
  log?: { warn(msg: string, fields?: Record<string, unknown>): void };
}): Promise<{ content: CheckpointContent; resposta: R; corrigido: boolean }> {
  const ajustar = options.ajustar ?? ((t: string) => t);
  const primeira = await options.pedir([]);
  try {
    return { content: parseCheckpointText(ajustar(primeira.text)), resposta: primeira, corrigido: false };
  } catch (err) {
    if (!(err instanceof FechamentoRecusado)) throw err;
    options.log?.warn('fechamento do turno recusado — pedindo uma correção antes de re-tentar o turno', {
      problemas: err.problemas,
    });
    const segunda = await options.pedir([
      { role: 'assistant', content: primeira.text },
      { role: 'user', content: correcaoDoFechamento(err.paraOModelo) },
    ]);
    try {
      return { content: parseCheckpointText(ajustar(segunda.text)), resposta: segunda, corrigido: true };
    } catch (err2) {
      const reserva = options.reserva;
      if (!(err2 instanceof FechamentoRecusado) || reserva === undefined || segunda.model === undefined || segunda.model === reserva.modelo) {
        throw err2;
      }
      options.log?.warn('fechamento recusado duas vezes no modelo do ponto — repetindo no modelo do agente', {
        problemas: err2.problemas,
        modelo_recusado: segunda.model,
      });
      const third = await reserva.pedir();
      return { content: parseCheckpointText(ajustar(third.text)), resposta: third, corrigido: true };
    }
  }
}


export function tirarLinkDaReuniao(text: string): string {
  return text.replace(/https:\/\/meet\.google\.com\/[a-zA-Z0-9-]+/g, '[link da reunião disponível na Agenda]');
}
