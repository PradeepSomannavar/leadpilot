/**
 * O ART. 15.º DO RGPD NO DOCUMENTO DE ACESSO — as alíneas que o relatório tem
 * de entregar, e de onde vem cada valor (issue #2340, continuação do doc 88).
 */
import { z } from "zod";

/**
 * `organizations.settings.art15` — só as alíneas que o responsável preenche.
 * String vazia ou só espaço vira `null` (`trim`):
 */
export const art15SettingsSchema = z.object({
  finalidades: z.string().trim().max(2000).nullish(),
  destinatarios: z.string().trim().max(2000).nullish(),
  prazo_conservacao: z.string().trim().max(500).nullish(),
});

export type Art15Settings = z.infer<typeof art15SettingsSchema>;

/** O que o responsável preencheu, com `null` onde não preencheu. */
export interface Art15DoControlador {
  finalidades: string | null;
  destinatarios: string | null;
  prazo_conservacao: string | null;
}

const VAZIO: Art15DoControlador = {
  finalidades: null,
  destinatarios: null,
  prazo_conservacao: null,
};

/**
 * Lê `organizations.settings.art15`. NUNCA lança: settings corrompido, string
 * no lugar de objeto ou valor fora do schema devolve o bloco vazio — o …
 */
export function art15DoControlador(settings: unknown): Art15DoControlador {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return VAZIO;
  const bruto = (settings as Record<string, unknown>).art15;
  const parse = art15SettingsSchema.safeParse(bruto);
  if (!parse.success) return VAZIO;
  return {
    finalidades: parse.data.finalidades || null,
    destinatarios: parse.data.destinatarios || null,
    prazo_conservacao: parse.data.prazo_conservacao || null,
  };
}

/** O cartão das alíneas (Configurações › Empresa) existe fora do Brasil. */
export function alineasDoArt15Visiveis(pais: string | null): boolean {
  return (pais ?? "BR") !== "BR";
}

/** O que o relatório imprime onde o responsável deixou a alínea em branco. */
export const NAO_INFORMADO_PELO_CONTROLADOR = "not provided by the controller";

/**
 * A mesma frase no vocabulário do PAÍS: recebe `perfil.papel.controlador`
 * ("Controlador" → o texto brasileiro byte a byte;
 */
export function naoInformadoPelo(papelDoControlador: string): string {
  return `not provided by the ${papelDoControlador.toLocaleLowerCase("pt-BR")}`;
}

/**
 * Alínea e) — o texto da lei, o mesmo para todo país que cita o art. 15.º.
 * Art. 15.º, n.º 1, al. e) do RGPD: direito de retificação (art.
 */
export const DIREITOS_DA_ALINEA_E =
  "The right to ask the controller to rectify or erase your personal data and to restrict the processing concerning you, as well as the right to object to that processing (Articles 16, 17, 18 and 21 of the GDPR).";

/** A linha do n.º 3 que o relatório promete e que o worker cumpre: */
export const COPIA_DO_NUMERO_3 =
  "A copy of your personal data being processed, in a commonly used electronic format, in the data.json file that accompanies this report (Art. 15(3)). Each section of the file has a maximum number of records; those that reached it, and may have more, are listed in secoes_no_limite.";
