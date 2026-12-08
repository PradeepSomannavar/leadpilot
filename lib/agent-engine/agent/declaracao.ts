
import { z } from 'zod';

import { engineLine, type Idioma } from './idioma-do-turno';


export const intentSchema = z.object({
  o_que: z.string().min(1).describe('in business language: "wants to reschedule", "gave up because of price"'),
  evidencia: z.string().min(1).describe('the excerpt of the conversation that supports it'),
});


export const promiseSchema = z.object({
  o_que: z.string().min(1).describe('what was promised, as the lead understood it'),
  prazo: z.string().nullable().default(null).describe('ISO 8601 date/time when there is one, otherwise null'),
});


export const turnDeclarationSchema = z
  .object({
    intencoes: z.array(intentSchema).default([]),
    promessas: z.array(promiseSchema).default([]),
    nada_a_declarar: z
      .boolean()
      .default(false)
      .describe('true = I evaluated the turn and there was no intention or promise'),
  })
  .strict();

export type Intent = z.infer<typeof intentSchema>;
export type PromiseDeclaration = z.infer<typeof promiseSchema>;
export type TurnDeclaration = z.infer<typeof turnDeclarationSchema>;


export const DECLARATION_INSTRUCTION =
  'Also include the "declaracao" field, with what you understood from this turn: {"intencoes": [{"o_que": "…", "evidencia": "…"}], "promessas": [{"o_que": "…", "prazo": "…"|null}], "nada_a_declarar": false}. In "intencoes", what the person wants, in plain language ("wants to reschedule", "gave up because of the price"), with the excerpt of the conversation that shows it. In "promessas", everything you promised them — including "I\'ll check and let you know" — with the deadline when one was agreed. If the turn had neither an intent nor a promise, send "nada_a_declarar": true and both lists empty. Never make things up: without an excerpt to support it, don\'t declare it.';


export function declarationInstruction(idioma: Idioma = 'en'): string {
  return engineLine(DECLARATION_INSTRUCTION, idioma);
}


export function renderDeclarationForHuman(declaracao: TurnDeclaration | null): string {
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


export function openPromises(declaracao: TurnDeclaration | null): PromiseDeclaration[] {
  return declaracao === null ? [] : declaracao.promessas;
}
