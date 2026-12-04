
import { z } from 'zod';

import { falaDoMotor, type Idioma } from './idioma-do-turno';


export const intencaoSchema = z.object({
  o_que: z.string().min(1).describe('in business language: "wants to reschedule", "gave up because of price"'),
  evidencia: z.string().min(1).describe('the excerpt of the conversation that supports it'),
});


export const promessaSchema = z.object({
  o_que: z.string().min(1).describe('what was promised, as the lead understood it'),
  prazo: z.string().nullable().default(null).describe('ISO 8601 date/time when there is one, otherwise null'),
});


export const declaracaoDoTurnoSchema = z
  .object({
    intencoes: z.array(intencaoSchema).default([]),
    promessas: z.array(promessaSchema).default([]),
    nada_a_declarar: z
      .boolean()
      .default(false)
      .describe('true = I evaluated the turn and there was no intention or promise'),
  })
  .strict();

export type Intencao = z.infer<typeof intencaoSchema>;
export type Promessa = z.infer<typeof promessaSchema>;
export type DeclaracaoDoTurno = z.infer<typeof declaracaoDoTurnoSchema>;


export const DECLARACAO_INSTRUCTION =
  'Also include the "declaracao" field, with what you understood from this turn: {"intencoes": [{"o_que": "…", "evidencia": "…"}], "promessas": [{"o_que": "…", "prazo": "…"|null}], "nada_a_declarar": false}. In "intencoes", what the person wants, in plain language ("wants to reschedule", "gave up because of the price"), with the excerpt of the conversation that shows it. In "promessas", everything you promised them — including "I\'ll check and let you know" — with the deadline when one was agreed. If the turn had neither an intent nor a promise, send "nada_a_declarar": true and both lists empty. Never make things up: without an excerpt to support it, don\'t declare it.';


export function instrucaoDeDeclaracao(idioma: Idioma = 'en'): string {
  return falaDoMotor(DECLARACAO_INSTRUCTION, idioma);
}


export function renderDeclaracaoParaHumano(declaracao: DeclaracaoDoTurno | null): string {
  if (declaracao === null) return '';
  const rows: string[] = [];
  if (declaracao.intencoes.length > 0) {
    rows.push(`What the person wants: ${declaracao.intencoes.map((i) => i.o_que).join('; ')}`);
  }
  if (declaracao.promessas.length > 0) {


    rows.push(
      `What they were promised: ${declaracao.promessas
        .map((p) => (p.prazo === null ? p.o_que : `${p.o_que} (by ${p.prazo})`))
        .join('; ')}`,
    );
  }
  return rows.join('\n');
}


export function promessasEmAberto(declaracao: DeclaracaoDoTurno | null): Promessa[] {
  return declaracao === null ? [] : declaracao.promessas;
}
