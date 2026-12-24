
import { z } from 'zod';

import { engineLine, type Idioma } from './turn-language';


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


const databaseIntentSchema = z
  .object({
    what: z.string().min(1),
    evidence: z.string().min(1),
  })
  .strict();

const databasePromiseSchema = z
  .object({
    what: z.string().min(1),
    deadline: z.string().nullable(),
  })
  .strict();

const databaseDeclarationSchema = z
  .object({
    intents: z.array(databaseIntentSchema).default([]),
    promises: z.array(databasePromiseSchema).default([]),
    nothing_to_declare: z.boolean().default(false),
  })
  .strict()
  .nullable();

export interface DatabaseTurnDeclaration {
  intents: Array<{ what: string; evidence: string }>;
  promises: Array<{ what: string; deadline: string | null }>;
  nothing_to_declare: boolean;
}


/** Internal Portuguese declaration → English JSON stored in lead_checkpoints.declaration (05-db jsonKeys). */
export function toDatabaseDeclaration(declaracao: TurnDeclaration): DatabaseTurnDeclaration {
  return {
    intents: declaracao.intencoes.map((i) => ({ what: i.o_que, evidence: i.evidencia })),
    promises: declaracao.promessas.map((p) => ({ what: p.o_que, deadline: p.prazo })),
    nothing_to_declare: declaracao.nada_a_declarar,
  };
}


/** English JSON from lead_checkpoints.declaration → internal Portuguese declaration; null when absent or malformed. */
export function fromDatabaseDeclaration(value: unknown): TurnDeclaration | null {
  const parsed = databaseDeclarationSchema.safeParse(value);
  if (!parsed.success || parsed.data === null) return null;
  return {
    intencoes: parsed.data.intents.map((i) => ({ o_que: i.what, evidencia: i.evidence })),
    promessas: parsed.data.promises.map((p) => ({ o_que: p.what, prazo: p.deadline })),
    nada_a_declarar: parsed.data.nothing_to_declare,
  };
}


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
