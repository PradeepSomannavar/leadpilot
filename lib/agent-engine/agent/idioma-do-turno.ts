/** O IDIOMA DO TURNO — a única porta por onde a prosa do motor muda de língua. */
import { traduzir } from '@/lib/i18n/dicionario';
import { normalizarIdioma, type Idioma } from '@/lib/i18n/idiomas';

export type { Idioma };

/**
 * As frases em português medidas no item 1 da #4260 — o inventário que o teste
 * usa como régua. Elas são o que o modelo lia TODO turno, em qualquer idioma.
 */
export const FRASES_PT_DO_ITEM_1: readonly string[] = [
  'You are the internal assistant of this support team.',
  'Never make things up: without an excerpt that supports it, don\'t declare it.',
  'Never make up progress without evidence in the conversation.',
  'Never make up a `slug`',
  'You are the system operator.',
];

/** O idioma gravado na organização, degradando para o padrão do produto. */
export function idiomaDoMotor(bruto: string | null | undefined): Idioma {
  return normalizarIdioma(bruto);
}

/** A prosa do motor no idioma pedido — a ÚNICA função de resolução. */
export const falaDoMotor = (texto: string, idioma: Idioma): string => traduzir(texto, idioma);

/** As ferramentas com a descrição no idioma do turno. */
export function ferramentasNoIdioma<T extends object>(
  tools: Record<string, T>,
  idioma: Idioma,
): Record<string, T> {
  const saida: Record<string, T> = {};
  for (const [nome, tool] of Object.entries(tools)) {
    const descricao = (tool as { description?: unknown }).description;
    if (typeof descricao !== 'string') {
      saida[nome] = tool;
      continue;
    }
    saida[nome] = { ...tool, description: falaDoMotor(descricao, idioma) } as T;
  }
  return saida;
}

/**
 * A passada de idioma dos blocos residentes do `system` — UMA, depois da
 * montagem.
 */
export function blocosNoIdioma(blocos: readonly string[], idioma: Idioma): string[] {
  return blocos.map((bloco) => falaDoMotor(bloco, idioma));
}

/** O bloco do prompt que nomeia a língua do atendimento — em português, a chave. */
export const DIRETIVA_DE_IDIOMA_PT =
  '## Conversation language\nThis organization serves customers in English. Reply to the lead in that language and in the language they write in — follow the person, don\'t impose yours. The text of your internal instructions isn\'t the language of the conversation: if the lead writes in Spanish or Portuguese, the reply goes out in Spanish or Portuguese, even if the rules above are in English.';

/** A diretiva de idioma do turno. */
export function diretivaDeIdioma(idioma: Idioma): string {
  return falaDoMotor(DIRETIVA_DE_IDIOMA_PT, idioma);
}
