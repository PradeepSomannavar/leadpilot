/**
 * O retrato do que a INSTALAÇÃO já trouxe pronta — lido do ambiente do próprio
 * processo, sem banco.
 */
import { IDS_DE_PROVEDOR } from "@/lib/ai/pontos/provedores";
import { lerTransporteDeWhatsapp, type TransporteDeWhatsapp } from "@/lib/channels/transporte";

/**
 * A fonte é um mapa simples, e não `NodeJS.ProcessEnv`: o tipo global é
 * aumentado por declarações do projeto, e exigir a forma completa obrigaria …
 */
export type FonteDeAmbiente = Record<string, string | undefined>;

export interface AmbienteDaInstalacao {
  /** Por provedor: existe chave de plataforma no `.env` desta instalação? */
  chavesDeProvedor: Record<string, boolean>;
  /** Gateway de IA configurado (alternativa a chave direta de provedor). */
  gateway: boolean;
  /** Envio de e-mail configurado — falso em toda instalação pelo kit hoje. */
  email: boolean;
  /** O transporte de WhatsApp está apontado e com chave? */
  transporteDeWhatsapp: TransporteDeWhatsapp;
}

/** O nome da variável de chave de plataforma de cada provedor. */
const VARIAVEL_DA_CHAVE: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  // O Google não tem chave de plataforma: `resolveOrgLlmConfig` não tem ramo de
  // fallback para ele, e nenhuma variável existe em `lib/env.ts` nem no
  // `.env.example`. Declarar aqui um nome inventado faria o leitor prometer um
  // caminho que o runtime recusa.
};

function preenchida(source: FonteDeAmbiente, nome: string | undefined): boolean {
  if (!nome) return false;
  // Vazio é ausente — é o contrato do `.env` do projeto: o template gera
  // `CHAVE=` e o README promete "deixe vazio e cadastre depois na tela".
  return (source[nome] ?? "").trim() !== "";
}

export function lerAmbiente(source: FonteDeAmbiente = process.env): AmbienteDaInstalacao {
  const chavesDeProvedor: Record<string, boolean> = {};
  for (const id of IDS_DE_PROVEDOR) {
    chavesDeProvedor[id] = preenchida(source, VARIAVEL_DA_CHAVE[id]);
  }

  return {
    chavesDeProvedor,
    gateway: preenchida(source, "AI_GATEWAY_API_KEY"),
    // Dois transportes, e a pergunta aqui é "esta instalação consegue mandar
    // e-mail?" — não "qual provedor ela usa".
    email: preenchida(source, "RESEND_API_KEY") || preenchida(source, "SMTP_HOST"),
    transporteDeWhatsapp: lerTransporteDeWhatsapp(source),
  };
}

/**
 * O nome que o instalador dá à organização quando ninguém perguntou o nome real
 * do negócio.
 */
export const NOME_PLACEHOLDER_DA_INSTALACAO = "Minha Empresa";
export const SLUG_PLACEHOLDER_DA_INSTALACAO = "minha-empresa";

/** A organização ainda está com o nome que o instalador deixou? */
export function nomeAindaEhPlaceholder(org: {
  slug?: string | null;
  display_name?: string | null;
}): boolean {
  return (
    org.slug === SLUG_PLACEHOLDER_DA_INSTALACAO ||
    org.display_name?.trim() === NOME_PLACEHOLDER_DA_INSTALACAO
  );
}
