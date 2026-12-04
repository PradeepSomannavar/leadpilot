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
  const text = (body ?? "").trim();
  if (text === "") return null;
  const who = direction === "inbound" ? "Client" : "Agent";
  return `${who}: ${text}`;
}


export function montarTranscricao(messagesLocal: Array<{ direction: string; body: string | null }>): string {
  return messagesLocal
    .map((m) => linhaDaMensagem(m.direction, m.body))
    .filter((row): row is string => row !== null)
    .join("\n");
}

const responseShape = {
  sugestoes: z
    .array(z.object({ campo: z.string(), valor: z.string() }))
    .describe(
      "Only the fields from the received list that the conversation REALLY answered. Don't make up a value for what wasn't said, and don't suggest a field outside the list.",
    ),
};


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
      sugerir_valores: tool({ inputSchema: z.object(responseShape), execute: async (args) => args }),
    },
  });

  const call = result.toolCalls?.find((c) => c.toolName === "sugerir_valores");
  if (!call) return [];
  const parsed = z.object(responseShape).safeParse(call.input);
  if (!parsed.success) return [];

  const byPath = new Map(input.campos.map((c) => [c.caminho, c.rotulo]));
  return parsed.data.sugestoes
    .filter((s) => byPath.has(s.campo) && s.valor.trim() !== "")
    .map((s) => ({ campo: s.campo, rotulo: byPath.get(s.campo)!, valor: s.valor.trim() }));
}
