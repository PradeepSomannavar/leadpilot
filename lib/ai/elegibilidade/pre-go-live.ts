import { z } from "zod";

import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { parseDialablePhone } from "@/lib/messaging/contact-card";

/**
 * O pré-go-live é uma especialização do gate `allowlist`, não um terceiro
 * motor de autorização.
 */
export const AI_GATE_PRE_GO_LIVE = "pre_go_live" as const;
export const AI_TEST_PHONE_NUMBERS_KEY = "ai_test_phone_numbers" as const;

export const AI_ACCESS_MODES = ["open", "allowlist", "pre_go_live"] as const;
export type AiAccessMode = (typeof AI_ACCESS_MODES)[number];

const testNumberSchema = z.string().transform((value, ctx) => {
  const dialable = parseDialablePhone(value);
  if (dialable === null || !/^\+[1-9][0-9 ()-]*$/.test(value.trim())) {
    ctx.addIssue({
      code: "custom",
      message: "Use a phone number with the country code, e.g. +14155550100.",
    });
    return z.NEVER;
  }
  return canonicalPhoneBR(dialable);
});


export const aiAccessUpdateSchema = z
  .object({
    mode: z.enum(["open", "pre_go_live"]),
    test_phone_numbers: z.array(testNumberSchema),
  })
  .transform((value) => ({
    ...value,
    test_phone_numbers: [...new Set(value.test_phone_numbers)],
  }));

export type AiAccessUpdate = z.output<typeof aiAccessUpdateSchema>;

function asObject(metadata: unknown): Record<string, unknown> {
  return metadata !== null && typeof metadata === "object" && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : {};
}

/** Lê o estado sem transformar allowlist legado em "aberto" por engano. */
export function lerModoDeAcessoDaIa(metadata: unknown): AiAccessMode {
  const value = asObject(metadata);
  if (value.ai_gate !== "allowlist") return "open";
  return value.ai_gate_mode === AI_GATE_PRE_GO_LIVE ? "pre_go_live" : "allowlist";
}

/**
 * Lista validada e canônica. Metadata antiga ou editada manualmente falha
 * fechado: item inválido é ignorado, nunca vira um match permissivo.
 */
export function lerNumerosDeTeste(metadata: unknown): string[] {
  const raw = asObject(metadata)[AI_TEST_PHONE_NUMBERS_KEY];
  if (!Array.isArray(raw)) return [];

  const numbers: string[] = [];
  for (const item of raw) {
    const readValue = testNumberSchema.safeParse(item);
    if (readValue.success) numbers.push(readValue.data);
  }
  return [...new Set(numbers)];
}

export function preGoLiveAtivo(metadata: unknown): boolean {
  return lerModoDeAcessoDaIa(metadata) === "pre_go_live";
}


export function metadataInicialDoCanal(): Record<string, unknown> {
  return {
    ai_gate: "allowlist",
    ai_gate_mode: AI_GATE_PRE_GO_LIVE,
    [AI_TEST_PHONE_NUMBERS_KEY]: [],
  };
}


export function numeroPodeTestar(
  contactPhone: string | null | undefined,
  testNumbers: readonly string[],
): boolean {
  if (!contactPhone) return false;
  const contactVariants = new Set(phoneLookupVariants(contactPhone));
  if (contactVariants.size === 0) return false;
  return testNumbers.some((number) =>
    phoneLookupVariants(number).some((variant) => contactVariants.has(variant)),
  );
}
