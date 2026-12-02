
import type { StopCondition, ToolSet } from 'ai';
import { z } from 'zod';

import { anunciaVerificacaoDeAgenda } from '../guardrails/before-send';
import { detectHumanPromise } from '../guardrails/human-promise';
import { detectarPromessaDeRetornoDoAssistente } from '../guardrails/retorno-do-assistente';


export type ModoDaParada = 'off' | 'observe' | 'on';


export const CAMPO_ENCERRA_TURNO = {
  encerra_turno: z
    .boolean()
    .optional()
    .describe(
      "true ONLY if this is your last action this turn. If after it you'll still call any tool (another message, hand over to the team, schedule a follow-up, record a note, tag or stage), don't mark it. Marking it doesn't excuse you from any of those actions.",
    ),
};


const SEND_ACCEPTED: ReadonlySet<string> = new Set(['enviada', 'aceita_aguardando_canal']);

function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
}

function text(valueLocal: unknown): string {
  return typeof valueLocal === 'string' ? valueLocal : '';
}


export function envioAnunciaAcaoSeguinte(
  body: string,
  handoffKeywords: readonly string[],
  done: { humanoAcionado: boolean; retornoGarantido: boolean },
): boolean {
  return (
    anunciaVerificacaoDeAgenda(body) ||
    (!done.humanoAcionado && detectHumanPromise(body, handoffKeywords)) ||
    (!done.retornoGarantido && detectarPromessaDeRetornoDoAssistente(body))
  );
}

export function criarParadaAposEnvioFinal(options: {
  handoffKeywords: readonly string[];
  casoAbertoNesteTurno: () => boolean;
  retornoAgendadoNesteTurno: () => boolean;
}): StopCondition<ToolSet> {
  return ({ steps }) => {
    const step = steps.at(-1);
    if (step === undefined || step.toolCalls.length === 0) return false;

    if (step.toolResults.length !== step.toolCalls.length) return false;
    if (!step.toolCalls.every((c) => c.toolName === 'send_message')) return false;
    const allAccepted = step.toolResults.every(
      (r) =>
        field(r.output, 'ok') === true &&
        SEND_ACCEPTED.has(text(field(r.output, 'status'))) &&
        field(r.output, 'aviso') === undefined,
    );
    if (!allAccepted) return false;
    if (!step.toolResults.some((r) => field(r.input, 'encerra_turno') === true)) return false;

    const humanTriggered =
      options.casoAbertoNesteTurno() ||
      steps.some((s) =>
        s.toolResults.some(
          (r) => r.toolName === 'request_human_handoff' && field(r.output, 'ok') === true,
        ),
      );
    const returnGuaranteed = humanTriggered || options.retornoAgendadoNesteTurno();

    return !steps.some((s) =>
      s.toolResults.some(
        (r) =>
          r.toolName === 'send_message' &&
          field(r.output, 'ok') === true &&
          envioAnunciaAcaoSeguinte(text(field(r.input, 'body')), options.handoffKeywords, {
            humanoAcionado: humanTriggered,
            retornoGarantido: returnGuaranteed,
          }),
      ),
    );
  };
}
