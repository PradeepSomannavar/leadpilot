/** Recorte 1 do #636 — o checkpoint do turno, fora do arquivo do turno. */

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

/** Conteúdo do checkpoint — o modelo devolve, o Zod valida, o Postgres guarda. */
export const checkpointContentSchema = z.object({
  commitments: z.array(z.string()).default([]),
  objections: z.array(z.string()).default([]),
  next_action: z.string().nullable().default(null),
  rolling_summary: z.string().default(''),
  /** A declaração do turno (spec 16 §5) — a fronteira entre FALAR e OPERAR. */
  declaracao: declaracaoDoTurnoSchema.optional(),
});
export type CheckpointContent = z.infer<typeof checkpointContentSchema>;

/**
 * A ROW como o Postgres a devolve. `declaracao` é `Omit`-ada e redeclarada porque
 * o "não sei" tem representação DIFERENTE nas duas pontas:
 */
export interface LeadCheckpointRow extends Omit<CheckpointContent, 'declaracao'> {
  id: string;
  seq: string;
  organization_id: string;
  contact_id: string;
  job_id: string | null;
  created_at: Date;
  declaracao: DeclaracaoDoTurno | null;
}

/** Instrução FIXA do fechamento — o runtime a impõe; o teste a usa como marcador. */
const FECHO_SEM_TEXTO_FORA = ' No text outside the JSON.';

const CHECKPOINT_BASE =
  'Close the turn NOW. Reply ONLY with valid JSON in the format {"commitments": string[], "objections": string[], "next_action": string|null, "rolling_summary": string} — commitments made, the lead\'s objections, the next action and the cumulative summary of the conversation so far (keep what\'s still valid from the previous summary; replace facts superseded by the results of the actions completed in this turn). In `next_action`, write the action that comes AFTER the reply you\'re waiting for — never the question you just asked. If the turn ended with a question, the next action is what to do WITH the answer when it arrives. ';

export const CHECKPOINT_INSTRUCTION = CHECKPOINT_BASE + DECLARACAO_INSTRUCTION + FECHO_SEM_TEXTO_FORA;

/** A instrução de fechamento no idioma da organização (#4260, item 1). */
export function instrucaoDeFechamento(idioma: Idioma = 'en'): string {
  if (idioma === 'en') return CHECKPOINT_INSTRUCTION;
  return falaDoMotor(CHECKPOINT_BASE, idioma) + instrucaoDeDeclaracao(idioma) + falaDoMotor(FECHO_SEM_TEXTO_FORA, idioma);
}

/** As mensagens do fechamento com a PRIMEIRA pergunta no idioma da organização. */
export function instrucaoDeFechamentoNoIdioma<T extends object>(
  mensagens: readonly T[],
  idioma: Idioma,
): T[] {
  if (idioma === 'en') return [...mensagens];
  const traduzida = instrucaoDeFechamento(idioma);
  return mensagens.map((mensagem) =>
    (mensagem as { content?: unknown }).content === CHECKPOINT_INSTRUCTION
      ? ({ ...mensagem, content: traduzida } as T)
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
      // NULL (não `'{}'`) quando o modelo não declarou: a coluna preserva a
      // distinção "não declarou" × "declarou que não havia nada" que o schema …
      input.content.declaracao === undefined ? null : JSON.stringify(input.content.declaracao),
      boundary?.conversation_id ?? null,
      boundary?.service_revision ?? null,
      boundary?.demanda_id ?? null,
      boundary?.demanda_revision ?? null,
    ],
  );
}

/**
 * O fechamento veio fora do contrato. `problemas` diz O QUE falhou — caminho e
 * código de cada problema do Zod, ou a ausência de JSON —, nunca o texto do …
 */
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

/**
 * Extrai e valida o JSON do fechamento. Tolerante a cerca de código, prosa em
 * volta e repetição (`extrairJsonDoTexto`);
 */
export function parseCheckpointText(text: string): CheckpointContent {
  const bruto = extrairJsonDoTexto(text);
  if (bruto === null) {
    throw new FechamentoRecusado(
      'turn closing without checkpoint JSON — run retried by the queue',
      'the response didn\'t have a valid JSON object',
    );
  }
  const parsed = checkpointContentSchema.safeParse(bruto);
  if (!parsed.success) {
    const onde = (i: (typeof parsed.error.issues)[number]) => `${i.path.join('.') || '(raiz)'}: ${i.code}`;
    const issues = parsed.error.issues.map(onde).join('; ');
    const paraOModelo = parsed.error.issues
      .map((i) =>
        i.code === 'unrecognized_keys' ? `${onde(i)} (fields that don't exist: ${i.keys.join(', ')})` : onde(i),
      )
      .join('; ');
    throw new FechamentoRecusado(
      `closing checkpoint with invalid shape (${issues}) — run retried by the queue`,
      issues,
      paraOModelo,
    );
  }
  return parsed.data;
}

/**
 * A correção pedida ao modelo quando o fechamento volta fora do contrato. Diz o
 * problema — com os campos que não existem — e os nomes CERTOS;
 */
export function correcaoDoFechamento(problemas: string): string {
  const campos = (schema: { shape: object }) => Object.keys(schema.shape);
  const lista = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}`);
  const declaracao = campos(declaracaoDoTurnoSchema);
  const itens: Record<string, string[]> = {
    intencoes: campos(intencaoSchema),
    promessas: campos(promessaSchema),
  };
  const dentro = declaracao
    .map((c) => (itens[c] ? `${c} (each item with ${lista(itens[c])})` : c));
  return (
    `The closing JSON was refused: ${problemas}. The field names are fixed and stay exactly like this: ${lista(campos(checkpointContentSchema))}; inside declaracao: ${lista(dentro)}. Reply again with ONLY the JSON, with these names and no others. No text outside the JSON.`
  );
}

/** O fechamento do turno, com UMA correção antes de desistir. */
export async function fecharOTurno<R extends { text: string; callId?: string | null; model?: string }>(opcoes: {
  pedir: (extra: Array<{ role: 'assistant' | 'user'; content: string }>) => Promise<R>;
  /** Ajuste do texto antes do parse (hoje: tirar o link da reunião). */
  ajustar?: (text: string) => string;
  /** O modelo do agente e o pedido de base nele (`runModelCall` com `reservaDeFormato`). */
  reserva?: { modelo: string; pedir: () => Promise<R> };
  log?: { warn(msg: string, fields?: Record<string, unknown>): void };
}): Promise<{ content: CheckpointContent; resposta: R; corrigido: boolean }> {
  const ajustar = opcoes.ajustar ?? ((t: string) => t);
  const primeira = await opcoes.pedir([]);
  try {
    return { content: parseCheckpointText(ajustar(primeira.text)), resposta: primeira, corrigido: false };
  } catch (err) {
    if (!(err instanceof FechamentoRecusado)) throw err;
    opcoes.log?.warn('fechamento do turno recusado — pedindo uma correção antes de re-tentar o turno', {
      problemas: err.problemas,
    });
    const segunda = await opcoes.pedir([
      { role: 'assistant', content: primeira.text },
      { role: 'user', content: correcaoDoFechamento(err.paraOModelo) },
    ]);
    try {
      return { content: parseCheckpointText(ajustar(segunda.text)), resposta: segunda, corrigido: true };
    } catch (err2) {
      const reserva = opcoes.reserva;
      if (!(err2 instanceof FechamentoRecusado) || reserva === undefined || segunda.model === undefined || segunda.model === reserva.modelo) {
        throw err2;
      }
      opcoes.log?.warn('fechamento recusado duas vezes no modelo do ponto — repetindo no modelo do agente', {
        problemas: err2.problemas,
        modelo_recusado: segunda.model,
      });
      const terceira = await reserva.pedir();
      return { content: parseCheckpointText(ajustar(terceira.text)), resposta: terceira, corrigido: true };
    }
  }
}

/** O link cru da reunião não vai para a memória do lead: a Agenda é quem o mostra. */
export function tirarLinkDaReuniao(text: string): string {
  return text.replace(/https:\/\/meet\.google\.com\/[a-zA-Z0-9-]+/g, '[link da reunião disponível na Agenda]');
}
