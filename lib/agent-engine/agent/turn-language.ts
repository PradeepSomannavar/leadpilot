
import { translate } from '@/lib/i18n/dicionario';
import { normalizeLanguage, type Idioma } from '@/lib/i18n/idiomas';

export type { Idioma };


export const ITEM_1_PT_PHRASES: readonly string[] = [
  'You are the internal assistant of this support team.',
  'Never make things up: without an excerpt that supports it, don\'t declare it.',
  'Never make up progress without evidence in the conversation.',
  'Never make up a `slug`',
  'You are the system operator.',
];


export function engineLanguage(raw: string | null | undefined): Idioma {
  return normalizeLanguage(raw);
}


export const engineLine = (text: string, idioma: Idioma): string => translate(text, idioma);


export function localizedTools<T extends object>(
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
    output[name] = { ...tool, description: engineLine(descriptionLocal, idioma) } as T;
  }
  return output;
}


export function localizedBlocks(blocks: readonly string[], idioma: Idioma): string[] {
  return blocks.map((block) => engineLine(block, idioma));
}


export const PT_LANGUAGE_DIRECTIVE =
  '## Conversation language\nThis organization serves customers in English. Reply to the lead in that language and in the language they write in — follow the person, don\'t impose yours. The text of your internal instructions isn\'t the language of the conversation: if the lead writes in Spanish or Portuguese, the reply goes out in Spanish or Portuguese, even if the rules above are in English.';


export function languageDirective(idioma: Idioma): string {
  return engineLine(PT_LANGUAGE_DIRECTIVE, idioma);
}
