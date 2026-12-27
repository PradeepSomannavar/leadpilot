import { z } from "zod";

export interface SignatureConfig {

  humanos: boolean;

  ia: boolean;

  nomeIa: string;

  porAgente: boolean;
}

const signatureSchema = z
  .object({
    humanos: z.boolean().catch(false),
    ia: z.boolean().catch(false),
    nome_ia: z.string().trim().min(1).max(120).catch("Assistente Virtual"),
    por_agente: z.boolean().catch(false),
  })
  .catch({ humanos: false, ia: false, nome_ia: "Assistente Virtual", por_agente: false });

export function signatureConfig(settings: unknown): SignatureConfig {
  const root =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const parsed = signatureSchema.parse(root?.assinatura_mensagens ?? {});
  return { humanos: parsed.humanos, ia: parsed.ia, nomeIa: parsed.nome_ia, porAgente: parsed.por_agente };
}


export function capitalizeInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function signatureLine(
  config: SignatureConfig,
  origin: "user" | "ai",
  nameHuman?: string | null,

  nameOfAgent?: string | null,
): string | null {
  if (origin === "ai") {
    if (!config.ia) return null;

    return `*${config.porAgente ? aiSignatureName(config, nameOfAgent) : config.nomeIa}*\n`;
  }
  if (!config.humanos) return null;
  const name = nameHuman?.trim();
  if (!name) return null;
  return `*${capitalizeInitials(name)}*\n`;
}

export function applySignature(
  signature: string | null,
  text: string | null | undefined,
): string | null | undefined {
  if (!signature || !text) return text;
  return signature + text;
}


export const signatureInputSchema = z
  .object({
    humanos: z.boolean(),
    ia: z.boolean(),
    nome_ia: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^*\r\n]+$/),

    por_agente: z.boolean().optional(),
  })
  .strict();

const ROW_OF_SIGNATURE = /^\*[^*\n]+\*\n/;


export function aiSignatureName(
  config: SignatureConfig,
  nameOfAgent?: string | null,
): string {
  const ofAgent = nameOfAgent?.trim();
  if (!ofAgent || NAME_THAT_DISASSEMBLES_A_ROW.test(ofAgent)) return config.nomeIa;
  return ofAgent;
}


const NAME_THAT_DISASSEMBLES_A_ROW = /[*\r\n]/;

export function withoutSignature(text: string): string {
  return text.replace(ROW_OF_SIGNATURE, "");
}
