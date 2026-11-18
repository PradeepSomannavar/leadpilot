import { z } from "zod";
import type pg from "pg";
import { tool, type ModelMessage, runModelCall, type LlmEdgeConfig } from "@/lib/agent-engine/edge/llm/run-model-call";

export interface CampoParaSugestao {
  caminho: string;
  rotulo: string;
}

export interface SugestaoDeValor {
  campo: string;
  rotulo: string;
  valor: string;
}

/** `null` para mensagem sem corpo textual (mídia sem transcrição) — nunca vira linha vazia. */
export function linhaDaMensagem(direction: string, body: string | null): string | null {
  const texto = (body ?? "").trim();
  if (texto === "") return null;
  const quem = direction === "inbound" ? "Client" : "Agent";
  return `${quem}: ${texto}`;
}

/**
 * Monta o texto da conversa na ordem em que as mensagens chegam (mais antiga
 * primeiro — quem chama já ordena assim, ver Task 4). Mensagem de mídia sem
 * texto derivado é pulada, nunca vira "Cliente: " vazio.
 */
export function montarTranscricao(mensagens: Array<{ direction: string; body: string | null }>): string {
  return mensagens
    .map((m) => linhaDaMensagem(m.direction, m.body))
    .filter((linha): linha is string => linha !== null)
    .join("\n");
}

const respostaShape = {
  sugestoes: z
    .array(z.object({ campo: z.string(), valor: z.string() }))
    .describe(
      "Only the fields from the received list that the conversation REALLY answered. Don't make up a value for what wasn't said, and don't suggest a field outside the list.",
    ),
};

/**
 * Sugere valores para os campos que faltam no documento, lendo a conversa —
 * D5/D6 da spec de 26/09: a IA só sugere (nunca grava) e só o que está
 * vazio (a lista `campos` já vem filtrada pelo chamador para os que faltam).
 *
 * Sem campos ou sem transcrição, nem chama o modelo — não há o que sugerir e
 * a chamada custaria orçamento à toa.
 */
export async function sugerirValoresDaConversa(input: {
  campos: CampoParaSugestao[];
  transcricao: string;
  pool: pg.Pool;
  cfg: LlmEdgeConfig;
  tenantId: string;
}): Promise<SugestaoDeValor[]> {
  if (input.campos.length === 0 || input.transcricao.trim() === "") return [];

  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        "Fields still to be filled in on this proposal — answer ONLY the ones the conversation below truly answered:",
        ...input.campos.map((c) => `- ${c.caminho}: ${c.rotulo}`),
        "",
        "Conversation with the customer:",
        input.transcricao,
      ].join("\n"),
    },
  ];

  const { result } = await runModelCall(input.pool, input.cfg, {
    tenantId: input.tenantId,
    purpose: "proposal_fill_from_conversation",
    system:
      "You read a support conversation and suggest values only for the fields the list asks for, calling the sugerir_valores tool. Rules: (1) only suggest a field that's in the received list — never make up a new path; (2) only suggest a value the conversation really stated — never infer or complete on your own; (3) a field without a clear answer in the conversation stays out of the list, never with an empty or guessed value.",
    messages,
    tools: {
      sugerir_valores: tool({ inputSchema: z.object(respostaShape), execute: async (args) => args }),
    },
  });

  const chamada = result.toolCalls?.find((c) => c.toolName === "sugerir_valores");
  if (!chamada) return [];
  const parsed = z.object(respostaShape).safeParse(chamada.input);
  if (!parsed.success) return [];

  const porCaminho = new Map(input.campos.map((c) => [c.caminho, c.rotulo]));
  return parsed.data.sugestoes
    .filter((s) => porCaminho.has(s.campo) && s.valor.trim() !== "")
    .map((s) => ({ campo: s.campo, rotulo: porCaminho.get(s.campo)!, valor: s.valor.trim() }));
}
