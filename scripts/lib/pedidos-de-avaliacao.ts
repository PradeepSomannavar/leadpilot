



import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import { z } from "zod";

import { buildOpeningMessage, type HistoryFormat } from "@/lib/agent-engine/agent/abertura/ritual";
import { corpusSchema } from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";
import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";
import { schemaForProvider } from "@/lib/agent-engine/edge/llm/stable-prefix";
import { getToolByName } from "@/lib/mcp/tools";
import { renderNow } from "@/lib/tempo/agora";

import { NOW, previousCheckpoint, conversationContext, TIME_ZONE, NATIVE_TURN_TOOLS, PERSONAS, type Conversation, type PersonaId } from "./corpus-de-avaliacao";


export function opening(c: Conversation, format: HistoryFormat): string {

  const text = buildOpeningMessage(previousCheckpoint(c), null, conversationContext(c).context, "", false, [], "", undefined, undefined, "", format);
  return `${text}\n\n${renderNow(new Date(NOW), TIME_ZONE)}`;
}


export async function toolWeight(persona: PersonaId, withoutDefault: boolean): Promise<number> {
  let total = 0;
  for (const nameLocal of NATIVE_TURN_TOOLS) {
    const d = AGENT_TOOL_DEFS[nameLocal];
    total += countTokens(JSON.stringify({ name: nameLocal, description: d.description, parameters: await schemaForProvider(d.inputSchema, { semPadrao: withoutDefault }) }));
  }
  for (const nameLocal2 of PERSONAS[persona].ferramentas) {
    const t = getToolByName(nameLocal2);
    if (t === undefined) throw new Error(`a capacidade ${nameLocal2} do agente ${persona} não existe no catálogo`);
    // ponytail: `z.object` direto, e não `shapeToZodObject` (que só difere no shape vazio — nenhuma ferramenta compilada tem).
    total += countTokens(JSON.stringify({ name: nameLocal2, description: t.description, parameters: await schemaForProvider(z.object(t.inputSchema), { semPadrao: withoutDefault }) }));
  }
  return total;
}





export function closingRequests(conversations: readonly Conversation[]) {
  return corpusSchema.parse(
    conversations.map((c) => {
      const tape = [...(c.acoes ?? []), ...c.resposta.map((body) => `send_message ${JSON.stringify({ body })} → enviada`)].join("\n");
      const previous = previousCheckpoint(c);
      return {
        id: c.id,
        system: PERSONAS[c.persona].prompt,
        mensagens: [
          { role: "user", content: opening(c, "json") },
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
