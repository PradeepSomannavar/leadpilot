
import { readFileSync, writeFileSync } from "node:fs";

import { generateText } from "ai";
import { z } from "zod";

import {
  evaluateConversation,
  corpusSchema,
  summarize,
  EVALUATION_OUTPUT_CAP,
  type ConversationEvaluation,
  type Call,
} from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";

import { custoDosTokens, idNaOpenRouter, precoDaOpenRouter, tokensDoUso, type Preco } from "./lib/avaliacao-de-tokens";
import { modeloDireto } from "./lib/fabricas-diretas";

const env = z
  .object({
    CORPUS: z.string().min(1),
    SAIDA: z.string().min(1),
    PROVEDOR: z.string().min(1),
    MODELO_AGENTE: z.string().min(1),
    MODELO_ECONOMICO: z.string().min(1),
    PRECOS: z.string().min(1),
    TETO_USD: z.coerce.number().positive(),
  })
  .parse(process.env);

let spentUsd = 0;
const prices = new Map<string, Preco>();


const call: Call = async (modelLocal, system, messagesLocal) => {
  try {
    const r = await generateText({ model: modeloDireto(env.PROVEDOR, modelLocal), system, messages: messagesLocal, maxOutputTokens: EVALUATION_OUTPUT_CAP });
    const price = prices.get(modelLocal);
    if (price !== undefined) spentUsd += custoDosTokens(tokensDoUso(r.usage), price);
    return { text: r.text };
  } catch (err) {
    console.error(`chamada a ${modelLocal} falhou: ${err instanceof Error ? err.message : String(err)}`);
    throw err;
  }
};

async function main(): Promise<void> {
  const corpus = corpusSchema.parse(JSON.parse(readFileSync(env.CORPUS, "utf8")));

  const catalog: unknown = JSON.parse(readFileSync(env.PRECOS, "utf8"));
  for (const m of [env.MODELO_AGENTE, env.MODELO_ECONOMICO]) prices.set(m, precoDaOpenRouter(catalog, idNaOpenRouter(env.PROVEDOR, m)));


  modeloDireto(env.PROVEDOR, env.MODELO_AGENTE);
  const conversations: ConversationEvaluation[] = [];
  let interrupted: string | null = null;
  for (const c of corpus) {
    if (spentUsd >= env.TETO_USD) {
      interrupted = `teto de US$ ${env.TETO_USD} atingido (gasto US$ ${spentUsd.toFixed(4)})`;
      console.error(interrupted);
      process.exitCode = 3;
      break;
    }
    conversations.push(await evaluateConversation(c, call, { agente: env.MODELO_AGENTE, economico: env.MODELO_ECONOMICO }));
    console.info(`${conversations.length}/${corpus.length} ${c.id} · US$ ${spentUsd.toFixed(4)}`);
  }
  const summary = summarize(conversations);
  writeFileSync(
    env.SAIDA,
    JSON.stringify(
      { gerado_em: new Date().toISOString(), provedor: env.PROVEDOR, agente: env.MODELO_AGENTE, economico: env.MODELO_ECONOMICO, gasto_usd: spentUsd, interrompido: interrupted, resumo: summary, conversas: conversations },
      null,
      2,
    ),
  );
  console.info(JSON.stringify(summary, null, 2));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
