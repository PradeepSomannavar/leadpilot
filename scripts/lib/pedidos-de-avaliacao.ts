



import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { z } from "zod";

import { buildOpeningMessage, type FormatoDoHistorico } from "@/lib/agent-engine/agent/abertura/ritual";
import { corpusSchema } from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";
import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { esquemaParaOProvedor } from "@/lib/agent-engine/edge/llm/stable-prefix";
import { getToolByName } from "@/lib/mcp/tools";
import { renderAgora } from "@/lib/tempo/agora";

import { AGORA, checkpointAnterior, contextoDaConversa, FUSO, NATIVAS_DO_TURNO, PERSONAS, type Conversa, type PersonaId } from "./corpus-de-avaliacao";


export function abertura(c: Conversa, format: FormatoDoHistorico): string {

  const text = buildOpeningMessage(checkpointAnterior(c), null, contextoDaConversa(c).context, "", false, [], "", undefined, undefined, "", format);
  return `${text}\n\n${renderAgora(new Date(AGORA), FUSO)}`;
}


export async function pesoDasFerramentas(persona: PersonaId, withoutDefault: boolean): Promise<number> {
  let total = 0;
  for (const nameLocal of NATIVAS_DO_TURNO) {
    const d = AGENT_TOOL_DEFS[nameLocal];
    total += countTokens(JSON.stringify({ name: nameLocal, description: d.description, parameters: await esquemaParaOProvedor(d.inputSchema, { semPadrao: withoutDefault }) }));
  }
  for (const nameLocal2 of PERSONAS[persona].ferramentas) {
    const t = getToolByName(nameLocal2);
    if (t === undefined) throw new Error(`a capacidade ${nameLocal2} do agente ${persona} não existe no catálogo`);
    // ponytail: `z.object` direto, e não `shapeToZodObject` (que só difere no shape vazio — nenhuma ferramenta compilada tem).
    total += countTokens(JSON.stringify({ name: nameLocal2, description: t.description, parameters: await esquemaParaOProvedor(z.object(t.inputSchema), { semPadrao: withoutDefault }) }));
  }
  return total;
}





export function pedidosDoFechamento(conversations: readonly Conversa[]) {
  return corpusSchema.parse(
    conversations.map((c) => {
      const tape = [...(c.acoes ?? []), ...c.resposta.map((body) => `send_message ${JSON.stringify({ body })} → enviada`)].join("\n");
      const previous = checkpointAnterior(c);
      return {
        id: c.id,
        system: PERSONAS[c.persona].prompt,
        mensagens: [
          { role: "user", content: abertura(c, "json") },
          { role: "assistant", content: tape },
        ],
        anterior:
          previous === null
            ? null
            : { commitments: previous.commitments, objections: previous.objections, next_action: previous.next_action, rolling_summary: previous.rolling_summary },
      };
    }),
  );
}
