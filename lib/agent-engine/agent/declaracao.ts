/** A DECLARAÇÃO DO TURNO — a fronteira entre FALAR e OPERAR (spec 16 §5). */
import { z } from 'zod';

import { falaDoMotor, type Idioma } from './idioma-do-turno';

/** Uma intenção lida da conversa. `evidencia` não é burocracia: */
export const intencaoSchema = z.object({
  o_que: z.string().min(1).describe('in business language: "wants to reschedule", "gave up because of price"'),
  evidencia: z.string().min(1).describe('the excerpt of the conversation that supports it'),
});

/**
 * Uma promessa feita ao lead. É o campo com consequência: promessa declarada é
 * OBRIGAÇÃO — alguém tem de quitá-la ou registrar por que não deu.
 */
export const promessaSchema = z.object({
  o_que: z.string().min(1).describe('what was promised, as the lead understood it'),
  prazo: z.string().nullable().default(null).describe('ISO 8601 date/time when there is one, otherwise null'),
});

/**
 * O contrato. `.strict()` de propósito — campo extra aqui é sinal de que o modelo
 * inventou estrutura, e o padrão desta base é que isso vire ERRO DE ENSINO, nunca …
 */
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

/** O pedaço da instrução de fechamento que cobre a declaração. */
export const DECLARACAO_INSTRUCTION =
  'Also include the "declaracao" field, with what you understood from this turn: {"intencoes": [{"o_que": "…", "evidencia": "…"}], "promessas": [{"o_que": "…", "prazo": "…"|null}], "nada_a_declarar": false}. In "intencoes", what the person wants, in plain language ("wants to reschedule", "gave up because of the price"), with the excerpt of the conversation that shows it. In "promessas", everything you promised them — including "I\'ll check and let you know" — with the deadline when one was agreed. If the turn had neither an intent nor a promise, send "nada_a_declarar": true and both lists empty. Never make things up: without an excerpt to support it, don\'t declare it.';

/** A mesma instrução no idioma da organização (#4260, item 1). */
export function instrucaoDeDeclaracao(idioma: Idioma = 'en'): string {
  return falaDoMotor(DECLARACAO_INSTRUCTION, idioma);
}

/** A declaração vista por um HUMANO que vai assumir a conversa. */
export function renderDeclaracaoParaHumano(declaracao: DeclaracaoDoTurno | null): string {
  if (declaracao === null) return '';
  const linhas: string[] = [];
  if (declaracao.intencoes.length > 0) {
    linhas.push(`What the person wants: ${declaracao.intencoes.map((i) => i.o_que).join('; ')}`);
  }
  if (declaracao.promessas.length > 0) {
    // O prazo entra colado na promessa, não numa lista à parte: quem assume
    // precisa ver "o quê" e "até quando" na mesma linha para agir.
    linhas.push(
      `What they were promised: ${declaracao.promessas
        .map((p) => (p.prazo === null ? p.o_que : `${p.o_que} (by ${p.prazo})`))
        .join('; ')}`,
    );
  }
  return linhas.join('\n');
}

/** As promessas ainda EM ABERTO — a lista que alguém tem de quitar. */
export function promessasEmAberto(declaracao: DeclaracaoDoTurno | null): Promessa[] {
  return declaracao === null ? [] : declaracao.promessas;
}
