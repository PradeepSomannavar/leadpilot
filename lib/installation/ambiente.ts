
import { PROVIDER_IDS } from "@/lib/ai/pontos/provedores";
import { readWhatsAppTransport, type WhatsAppTransport } from "@/lib/channels/transporte";


export type EnvironmentSource = Record<string, string | undefined>;

export interface InstallationEnvironment {

  chavesDeProvedor: Record<string, boolean>;

  gateway: boolean;

  email: boolean;

  transporteDeWhatsapp: WhatsAppTransport;
}


const VARIABLE_OF_KEY: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

function filled(source: EnvironmentSource, name: string | undefined): boolean {
  if (!name) return false;


  return (source[name] ?? "").trim() !== "";
}

export function readEnvironment(source: EnvironmentSource = process.env): InstallationEnvironment {
  const keysOfProvider: Record<string, boolean> = {};
  for (const id of PROVIDER_IDS) {
    keysOfProvider[id] = filled(source, VARIABLE_OF_KEY[id]);
  }

  return {
    chavesDeProvedor: keysOfProvider,
    gateway: filled(source, "AI_GATEWAY_API_KEY"),


    email: filled(source, "RESEND_API_KEY") || filled(source, "SMTP_HOST"),
    transporteDeWhatsapp: readWhatsAppTransport(source),
  };
}


export const INSTALLATION_NAME_PLACEHOLDER = "Minha Empresa";
export const INSTALLATION_SLUG_PLACEHOLDER = "minha-empresa";


export function isNameStillPlaceholder(org: {
  slug?: string | null;
  display_name?: string | null;
}): boolean {
  return (
    org.slug === INSTALLATION_SLUG_PLACEHOLDER ||
    org.display_name?.trim() === INSTALLATION_NAME_PLACEHOLDER
  );
}
