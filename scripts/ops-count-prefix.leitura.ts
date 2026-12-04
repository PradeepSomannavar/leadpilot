



import type { ToolSet } from "ai";
import { countTokens } from "gpt-tokenizer";

import { serializeStablePrefix } from "@/lib/agent-engine/edge/llm/stable-prefix";





export const FERRAMENTAS_CONDICIONAIS: ReadonlySet<string> = new Set([
  "send_template",
  "schedule_followup",
  "read_skill_reference",
  "request_human_handoff",
  "open_human_case",
  "provide_case_update",
  "search_knowledge",
  "crm_draft_proposal",
  "crm_preparar_proposta",
]);

export interface LinhaMedida {
  nome: string;
  chars: number;
  tokens: number;
  condicional: boolean;
}

export interface MedidaDoPrefixo {
  blocos: LinhaMedida[];

  ferramentas: LinhaMedida[];
  totalBlocos: { chars: number; tokens: number };

  totalFerramentas: { chars: number; tokens: number };
}

function measure(name: string, text: string, conditional = false): LinhaMedida {
  return { nome: name, chars: text.length, tokens: countTokens(text), condicional: conditional };
}

export async function medirPrefixo(input: {
  blocos: ReadonlyArray<readonly [string, string]>;
  ferramentas: ToolSet;

  esquemaSemPadrao?: boolean | undefined;
}): Promise<MedidaDoPrefixo> {
  const blocks = input.blocos.filter(([, textLocal]) => textLocal !== "").map(([nameLocal, textLocal2]) => measure(nameLocal, textLocal2));
  const toolsLocal: LinhaMedida[] = [];
  for (const [nameLocal2, t] of Object.entries(input.ferramentas)) {
    const textLocal3 = await serializeStablePrefix({ tools: { [nameLocal2]: t }, esquemaSemPadrao: input.esquemaSemPadrao });
    toolsLocal.push(measure(nameLocal2, textLocal3, FERRAMENTAS_CONDICIONAIS.has(nameLocal2)));
  }
  toolsLocal.sort((a, b) => b.chars - a.chars || a.nome.localeCompare(b.nome));
  const sum = (ls: LinhaMedida[], sep: number) => ({
    chars: ls.reduce((n, l) => n + l.chars, 0) + Math.max(0, ls.length - 1) * sep,
    tokens: ls.reduce((n, l) => n + l.tokens, 0),
  });
  return {
    blocos: blocks,
    ferramentas: toolsLocal,


    totalBlocos: sum(blocks, 2),
    totalFerramentas: sum(toolsLocal, 2),
  };
}


export function formatarMedida(m: MedidaDoPrefixo): string {
  const row = (l: LinhaMedida) =>
    `  ${l.nome.padEnd(36)} ${String(l.chars).padStart(8)} chars ${String(l.tokens).padStart(7)} tok${l.condicional ? "  condicional" : ""}`;
  return [
    "SISTEMA POR BLOCO",
    ...m.blocos.map(row),
    `  ${"TOTAL".padEnd(36)} ${String(m.totalBlocos.chars).padStart(8)} chars ${String(m.totalBlocos.tokens).padStart(7)} tok`,
    "",
    "FERRAMENTAS CANDIDATAS (maior primeiro)",
    ...m.ferramentas.map(row),
    `  ${"TOTAL".padEnd(36)} ${String(m.totalFerramentas.chars).padStart(8)} chars ${String(m.totalFerramentas.tokens).padStart(7)} tok`,
  ].join("\n");
}
