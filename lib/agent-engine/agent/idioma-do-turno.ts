
import { traduzir } from '@/lib/i18n/dicionario';
import { normalizarIdioma, type Idioma } from '@/lib/i18n/idiomas';

export type { Idioma };


export const FRASES_PT_DO_ITEM_1: readonly string[] = [
  'You are the internal assistant of this support team.',
  'Never make things up: without an excerpt that supports it, don\'t declare it.',
  'Never make up progress without evidence in the conversation.',
  'Never make up a `slug`',
  'You are the system operator.',
];


export function idiomaDoMotor(raw: string | null | undefined): Idioma {
  return normalizarIdioma(raw);
}


export const falaDoMotor = (text: string, idioma: Idioma): string => traduzir(text, idioma);


export function ferramentasNoIdioma<T extends object>(
  tools: Record<string, T>,
  idioma: Idioma,
): Record<string, T> {
  const output: Record<string, T> = {};
  for (const [name, tool] of Object.entries(tools)) {
    const descriptionLocal = (tool as { description?: unknown }).description;
    if (typeof descriptionLocal !== 'string') {
      output[name] = tool;
      continue;
    }
    output[name] = { ...tool, description: falaDoMotor(descriptionLocal, idioma) } as T;
  }
  return output;
}


export function blocosNoIdioma(blocks: readonly string[], idioma: Idioma): string[] {
  return blocks.map((block) => falaDoMotor(block, idioma));
}


export const DIRETIVA_DE_IDIOMA_PT =
  '## Conversation language\nThis organization serves customers in English. Reply to the lead in that language and in the language they write in — follow the person, don\'t impose yours. The text of your internal instructions isn\'t the language of the conversation: if the lead writes in Spanish or Portuguese, the reply goes out in Spanish or Portuguese, even if the rules above are in English.';


export function diretivaDeIdioma(idioma: Idioma): string {
  return falaDoMotor(DIRETIVA_DE_IDIOMA_PT, idioma);
}
