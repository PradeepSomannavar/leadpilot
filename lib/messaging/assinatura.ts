/** Assinatura do emissor nas mensagens enviadas ao cliente (issue #2066). */
import { z } from "zod";

export interface ConfigAssinatura {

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

/**
 * Lê a config de `organizations.settings`. Nunca lança: um jsonb torto não pode
 * derrubar um envio — degrada para o padrão (tudo desligado).
 */
export function configAssinatura(settings: unknown): ConfigAssinatura {
  const root =
    settings && typeof settings === "object" && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : undefined;
  const parsed = signatureSchema.parse(root?.assinatura_mensagens ?? {});
  return { humanos: parsed.humanos, ia: parsed.ia, nomeIa: parsed.nome_ia, porAgente: parsed.por_agente };
}


export function capitalizarIniciais(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * A linha de assinatura em negrito (`*Nome*\n`) que abre o que vai ao canal,
 * ou `null` quando não há o que assinar (config desligada para esta origem, ou …
 */
export function linhaDeAssinatura(
  config: ConfigAssinatura,
  origin: "user" | "ai",
  nameHuman?: string | null,

  nameOfAgent?: string | null,
): string | null {
  if (origin === "ai") {
    if (!config.ia) return null;
    // Para a IA o relato não pede capitalização — o nome é o que a organização

    return `*${config.porAgente ? nomeDaAssinaturaDaIA(config, nameOfAgent) : config.nomeIa}*\n`;
  }
  if (!config.humanos) return null;
  const name = nameHuman?.trim();
  if (!name) return null;
  return `*${capitalizarIniciais(name)}*\n`;
}

/**
 * Aplica a linha de assinatura sobre o texto que sai ao canal. Com assinatura
 * ausente ou texto vazio/nulo devolve o texto como veio — uma mídia sem legenda …
 */
export function aplicarAssinatura(
  signature: string | null,
  text: string | null | undefined,
): string | null | undefined {
  if (!signature || !text) return text;
  return signature + text;
}


export const assinaturaEntradaSchema = z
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


export function nomeDaAssinaturaDaIA(
  config: ConfigAssinatura,
  nameOfAgent?: string | null,
): string {
  const ofAgent = nameOfAgent?.trim();
  if (!ofAgent || NAME_THAT_DISASSEMBLES_A_ROW.test(ofAgent)) return config.nomeIa;
  return ofAgent;
}


const NAME_THAT_DISASSEMBLES_A_ROW = /[*\r\n]/;

/**
 * O texto sem a linha de assinatura do começo, se houver. Quem precisa é a
 * guarda de eco da ingestão do canal:
 */
export function semAssinatura(text: string): string {
  return text.replace(ROW_OF_SIGNATURE, "");
}
