/** PARADA DO LAÇO DEPOIS DO ENVIO FINAL DECLARADO (knob AGENT_STOP_AFTER_FINAL_SEND). */
import type { StopCondition, ToolSet } from 'ai';
import { z } from 'zod';

import { anunciaVerificacaoDeAgenda } from '../guardrails/before-send';
import { detectHumanPromise } from '../guardrails/human-promise';
import { detectarPromessaDeRetornoDoAssistente } from '../guardrails/retorno-do-assistente';

/** `off` = hoje, byte a byte; `observe` = só expõe e registra a marca; `on` = para. */
export type ModoDaParada = 'off' | 'observe' | 'on';

/**
 * O campo acrescentado ao schema do `send_message` com o knob ≠ off, e só no
 * `inbound_turn` de produção. `AGENT_TOOL_DEFS` não muda:
 */
export const CAMPO_ENCERRA_TURNO = {
  encerra_turno: z
    .boolean()
    .optional()
    .describe(
      "true ONLY if this is your last action this turn. If after it you'll still call any tool (another message, hand over to the team, schedule a follow-up, record a note, tag or stage), don't mark it. Marking it doesn't excuse you from any of those actions.",
    ),
};

/** `simulated` (prévia) fica fora: a prévia nunca para. */
const ENVIO_ACEITO: ReadonlySet<string> = new Set(['enviada', 'aceita_aguardando_canal']);

function campo(valor: unknown, chave: string): unknown {
  if (typeof valor !== 'object' || valor === null) return undefined;
  return (valor as Record<string, unknown>)[chave];
}

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor : '';
}

/**
 * True quando o corpo anuncia uma ação que ainda não aconteceu neste turno —
 * aí o laço NÃO para, qualquer que seja a marca.
 */
export function envioAnunciaAcaoSeguinte(
  body: string,
  handoffKeywords: readonly string[],
  feito: { humanoAcionado: boolean; retornoGarantido: boolean },
): boolean {
  return (
    anunciaVerificacaoDeAgenda(body) ||
    (!feito.humanoAcionado && detectHumanPromise(body, handoffKeywords)) ||
    (!feito.retornoGarantido && detectarPromessaDeRetornoDoAssistente(body))
  );
}

export function criarParadaAposEnvioFinal(opcoes: {
  handoffKeywords: readonly string[];
  casoAbertoNesteTurno: () => boolean;
  retornoAgendadoNesteTurno: () => boolean;
}): StopCondition<ToolSet> {
  return ({ steps }) => {
    const passo = steps.at(-1);
    if (passo === undefined || passo.toolCalls.length === 0) return false;
    // Chamada que lançou ou com argumento inválido não tem resultado: não é envio aceito.
    if (passo.toolResults.length !== passo.toolCalls.length) return false;
    if (!passo.toolCalls.every((c) => c.toolName === 'send_message')) return false;
    const todosAceitos = passo.toolResults.every(
      (r) =>
        campo(r.output, 'ok') === true &&
        ENVIO_ACEITO.has(texto(campo(r.output, 'status'))) &&
        campo(r.output, 'aviso') === undefined,
    );
    if (!todosAceitos) return false;
    if (!passo.toolResults.some((r) => campo(r.input, 'encerra_turno') === true)) return false;

    const humanoAcionado =
      opcoes.casoAbertoNesteTurno() ||
      steps.some((s) =>
        s.toolResults.some(
          (r) => r.toolName === 'request_human_handoff' && campo(r.output, 'ok') === true,
        ),
      );
    const retornoGarantido = humanoAcionado || opcoes.retornoAgendadoNesteTurno();
    // A trava olha TODO envio que saiu no turno, não só o do último passo:
    return !steps.some((s) =>
      s.toolResults.some(
        (r) =>
          r.toolName === 'send_message' &&
          campo(r.output, 'ok') === true &&
          envioAnunciaAcaoSeguinte(texto(campo(r.input, 'body')), opcoes.handoffKeywords, {
            humanoAcionado,
            retornoGarantido,
          }),
      ),
    );
  };
}
