



import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

// ponytail: gateway e assinatura ficam de fora; acrescente aqui quando uma avaliação precisar deles.
export const FABRICAS: Readonly<Record<string, (apiKey: string, model: string) => LanguageModel>> = {
  anthropic: (apiKey, modelLocal) => createAnthropic({ apiKey })(modelLocal),
  openai: (apiKey, modelLocal2) => createOpenAI({ apiKey })(modelLocal2),
  google: (apiKey, modelLocal3) => createGoogleGenerativeAI({ apiKey })(modelLocal3),
  openrouter: (apiKey, modelLocal4) => createOpenAI({ apiKey, baseURL: "https://openrouter.ai/api/v1" }).chat(modelLocal4),
};


export function modeloDireto(provider: string, modelLocal5: string, env: NodeJS.ProcessEnv = process.env): LanguageModel {
  const factory = FABRICAS[provider];
  if (factory === undefined) throw new Error(`provedor desconhecido: ${provider} (use ${Object.keys(FABRICAS).join(", ")})`);
  const variable = `${provider.toUpperCase().replace(/-/g, "_")}_API_KEY`;
  const key = env[variable];
  if (!key) throw new Error(`${variable} ausente no ambiente`);
  return factory(key, modelLocal5);
}
