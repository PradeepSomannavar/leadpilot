
import { IDS_DE_PROVEDOR } from "@/lib/ai/pontos/provedores";
import { lerTransporteDeWhatsapp, type TransporteDeWhatsapp } from "@/lib/channels/transporte";


export type FonteDeAmbiente = Record<string, string | undefined>;

export interface AmbienteDaInstalacao {

  chavesDeProvedor: Record<string, boolean>;

  gateway: boolean;

  email: boolean;

  transporteDeWhatsapp: TransporteDeWhatsapp;
}


const VARIABLE_OF_KEY: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

function filled(source: FonteDeAmbiente, name: string | undefined): boolean {
  if (!name) return false;


  return (source[name] ?? "").trim() !== "";
}

export function lerAmbiente(source: FonteDeAmbiente = process.env): AmbienteDaInstalacao {
  const keysOfProvider: Record<string, boolean> = {};
  for (const id of IDS_DE_PROVEDOR) {
    keysOfProvider[id] = filled(source, VARIABLE_OF_KEY[id]);
  }

  return {
    chavesDeProvedor: keysOfProvider,
    gateway: filled(source, "AI_GATEWAY_API_KEY"),


    email: filled(source, "RESEND_API_KEY") || filled(source, "SMTP_HOST"),
    transporteDeWhatsapp: lerTransporteDeWhatsapp(source),
  };
}


export const NOME_PLACEHOLDER_DA_INSTALACAO = "Minha Empresa";
export const SLUG_PLACEHOLDER_DA_INSTALACAO = "minha-empresa";


export function nomeAindaEhPlaceholder(org: {
  slug?: string | null;
  display_name?: string | null;
}): boolean {
  return (
    org.slug === SLUG_PLACEHOLDER_DA_INSTALACAO ||
    org.display_name?.trim() === NOME_PLACEHOLDER_DA_INSTALACAO
  );
}
