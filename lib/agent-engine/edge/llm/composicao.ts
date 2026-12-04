
import { createHash } from 'node:crypto';

import type { ModelMessage, ToolSet } from 'ai';

import { serializeStablePrefix } from './stable-prefix';

export interface RequestComposition {
  charsSistema: number;

  charsFerramentas: number;

  charsMensagens: number;

  partesDeMidia: number;

  prefixoHash: string;
}

export async function measureComposition(input: {
  system?: string | undefined;
  tools?: ToolSet | undefined;

  esquemaSemPadrao?: boolean | undefined;
  messages: ModelMessage[];
}): Promise<RequestComposition> {
  const prefix = await serializeStablePrefix({
    system: input.system,
    tools: input.tools,
    esquemaSemPadrao: input.esquemaSemPadrao,
  });
  const systemChars = input.system?.length ?? 0;
  const hasTools = input.tools !== undefined && Object.keys(input.tools).length > 0;

  let messageChars = 0;
  let mediaParts = 0;
  for (const m of input.messages) {
    if (typeof m.content === 'string') {
      messageChars += m.content.length;
      continue;
    }
    for (const part of m.content) {
      if (part.type === 'text' || part.type === 'reasoning') messageChars += part.text.length;
      else if (part.type === 'tool-call') messageChars += JSON.stringify(part.input ?? null).length;
      else if (part.type === 'tool-result') messageChars += JSON.stringify(part.output ?? null).length;
      else if (part.type === 'file' || part.type === 'image') mediaParts += 1;
    }
  }

  return {
    charsSistema: systemChars,
    charsFerramentas: hasTools ? prefix.length - systemChars : 0,
    charsMensagens: messageChars,
    partesDeMidia: mediaParts,
    prefixoHash: createHash('sha256').update(prefix, 'utf8').digest('hex'),
  };
}
