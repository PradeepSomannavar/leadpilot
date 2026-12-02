import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { llmEdgeConfigFromEnv } from "@/lib/agent-engine/edge/llm/credentials";
import { runModelCall, tool, type ModelMessage } from "@/lib/agent-engine/edge/llm/run-model-call";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { env } from "@/lib/env";
import { montarTranscricao } from "@/lib/propostas/preencher-com-conversa";

const LIMIT_OF_MESSAGES = 80;

const VALUE_MAXIMUM = 10_000_000;

export type LeituraDoValor =
  | {
      ok: true;
      valorCentavos: number;
      moeda: string;
      produto: string | null;
      trecho: string;
    }
  | { ok: false; motivo: string };

const responseShape = z.object({
  houve_valor: z
    .boolean()
    .describe("true only if the conversation EXPLICITLY states the final amount the customer bought or paid."),
  valor: z
    .number()
    .nullable()
    .describe("The final amount in the currency's unit (e.g.: 497.9 for $497.90). null if there isn't one."),
  moeda: z.string().nullable().describe("ISO-4217 code (BRL, USD, EUR). null if it can't be known."),
  produto: z.string().nullable().describe("Short name of what was bought, as it appears in the conversation."),
  trecho: z
    .string()
    .nullable()
    .describe("The sentence from the conversation where the final amount appears, copied EXACTLY as it is."),
});

const SYSTEM =
  "You read a WhatsApp sales conversation and report the closed sale's amount, calling the informar_venda tool. Rules: (1) only report an amount the conversation explicitly STATES — never add, multiply, calculate installments or infer; (2) if there was a discount or negotiation, the amount is the LAST one agreed; (3) if several options were offered and it's not clear which the customer bought, houve_valor=false; (4) the excerpt must be copied literally from the conversation and contain the amount's number; (5) when in doubt, houve_valor=false — a wrong amount is worse than none.";

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function valuesOfExcerpt(excerpt: string): number[] {
  const values: number[] = [];
  for (const numberLocal of excerpt.match(/\d[\d.,]*\d|\d/g) ?? []) {
    const last = Math.max(numberLocal.lastIndexOf(","), numberLocal.lastIndexOf("."));
    if (last < 0) {
      values.push(Number(numberLocal));
      continue;
    }
    const whole = numberLocal.slice(0, last).replace(/[.,]/g, "");
    const fraction = numberLocal.slice(last + 1);
    values.push(Number(`${whole}.${fraction}`));
    if (fraction.length === 3) values.push(Number(`${whole}${fraction}`));
  }
  return values.filter(Number.isFinite);
}

export function trechoSustentaOValor(excerptLocal: string, transcription: string, value: number): boolean {
  const t = normalize(excerptLocal);
  if (t.length < 3 || !normalize(transcription).includes(t)) return false;
  return valuesOfExcerpt(excerptLocal).some((v) => Math.abs(v - value) < 0.005);
}

export interface DependenciasDaLeitura {
  chamarModelo?: (transcriptionLocal: string, organizationId: string) => Promise<unknown>;
}

async function callTemplateDefault(transcriptionLocal2: string, organizationId: string): Promise<unknown> {
  const messages: ModelMessage[] = [{ role: "user", content: `Conversation with the customer:
${transcriptionLocal2}` }];
  const { result } = await runModelCall(getSkillsPool(), llmEdgeConfigFromEnv(env), {
    tenantId: organizationId,
    purpose: "conversion_value_from_conversation",
    system: SYSTEM,
    messages,
    tools: {
      informar_venda: tool({ inputSchema: responseShape, execute: async (args) => args }),
    },
  });
  return result.toolCalls?.find((c) => c.toolName === "informar_venda")?.input ?? null;
}

/**
 * ⚠️ `organization_id` no filtro mesmo com o id do contato: o client é
 * service-role e bypassa RLS — a mesma regra de `leitura-da-atribuicao.ts`.
 */
export async function lerValorDaConversa(
  admin: SupabaseClient,
  organizationId: string,
  contactId: string | null,
  currencyDefault: string,
  deps: DependenciasDaLeitura = {},
): Promise<LeituraDoValor> {
  if (!contactId) return { ok: false, motivo: "Lead without a contact: there's no conversation to read the amount from." };

  try {
    const { data, error } = await admin
      .from("messages")
      .select("direction, body, media_derived_text")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .in("direction", ["inbound", "outbound"])
      .order("created_at", { ascending: false })
      .limit(LIMIT_OF_MESSAGES);
    if (error) return { ok: false, motivo: "Couldn't read the conversation to find the amount." };

    const rows = ((data ?? []) as Array<{
      direction: string;
      body: string | null;
      media_derived_text: string | null;
    }>)
      .slice()
      .reverse()
      .map((m) => ({ direction: m.direction, body: m.body ?? m.media_derived_text }));
    const transcriptionLocal3 = montarTranscricao(rows);
    if (!transcriptionLocal3) return { ok: false, motivo: "The conversation has no text to read the amount from." };

    const raw = await (deps.chamarModelo ?? callTemplateDefault)(transcriptionLocal3, organizationId);
    const parsed = responseShape.safeParse(raw);
    if (!parsed.success || !parsed.data.houve_valor) {
      return { ok: false, motivo: "The AI didn't find the sale amount stated in the conversation." };
    }

    const { valor: valueLocal, trecho: excerptLocal2 } = parsed.data;
    if (valueLocal === null || !Number.isFinite(valueLocal) || valueLocal <= 0 || valueLocal > VALUE_MAXIMUM) {
      return { ok: false, motivo: "The AI didn't find a valid sale amount in the conversation." };
    }
    if (!excerptLocal2 || !trechoSustentaOValor(excerptLocal2, transcriptionLocal3, valueLocal)) {
      return {
        ok: false,
        motivo: "The amount the AI read doesn't appear written in the conversation; nothing was sent so as not to risk a wrong amount.",
      };
    }

    const currency = (parsed.data.moeda ?? "").trim().toUpperCase();
    const product = (parsed.data.produto ?? "").trim().slice(0, 100);
    return {
      ok: true,
      valorCentavos: Math.round(valueLocal * 100),
      moeda: /^[A-Z]{3}$/.test(currency) ? currency : currencyDefault,
      produto: product || null,
      trecho: excerptLocal2.replace(/\s+/g, " ").trim().slice(0, 160),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, motivo: `The AI couldn't read the amount: ${detail.slice(0, 160)}` };
  }
}
