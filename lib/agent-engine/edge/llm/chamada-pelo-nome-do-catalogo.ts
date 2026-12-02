
import { NoSuchToolError, type ToolCallRepairFunction, type ToolSet } from 'ai';

import { COBERTA_PELA_NATIVA } from '@/lib/mcp/tools/ferramentas-do-harness';

export const chamadaPeloNomeDoCatalogo: ToolCallRepairFunction<ToolSet> = async ({ toolCall, tools, inputSchema, error }) => {
  if (!NoSuchToolError.isInstance(error)) return null;
  const native = COBERTA_PELA_NATIVA[toolCall.toolName]?.nativa;


  if (native === undefined || !(native in tools)) return null;
  let input: unknown;
  try {
    input = JSON.parse(toolCall.input);
  } catch {
    return null; // entrada ilegível: o erro original segue para o modelo
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const { properties } = (await inputSchema({ toolName: native })) as { properties?: Record<string, unknown> };
  const fields = properties ?? {};
  const fromNative = Object.fromEntries(Object.entries(input).filter(([field]) => Object.hasOwn(fields, field)));
  return { ...toolCall, toolName: native, input: JSON.stringify(fromNative) };
};
