
import { z } from "zod";


export const art15SettingsSchema = z.object({
  finalidades: z.string().trim().max(2000).nullish(),
  destinatarios: z.string().trim().max(2000).nullish(),
  prazo_conservacao: z.string().trim().max(500).nullish(),
});

export type Art15Settings = z.infer<typeof art15SettingsSchema>;


export interface Art15DoControlador {
  finalidades: string | null;
  destinatarios: string | null;
  prazo_conservacao: string | null;
}

const EMPTY: Art15DoControlador = {
  finalidades: null,
  destinatarios: null,
  prazo_conservacao: null,
};


export function art15DoControlador(settings: unknown): Art15DoControlador {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return EMPTY;
  const raw = (settings as Record<string, unknown>).art15;
  const parse = art15SettingsSchema.safeParse(raw);
  if (!parse.success) return EMPTY;
  return {
    finalidades: parse.data.finalidades || null,
    destinatarios: parse.data.destinatarios || null,
    prazo_conservacao: parse.data.prazo_conservacao || null,
  };
}


export function alineasDoArt15Visiveis(country: string | null): boolean {
  return (country ?? "BR") !== "BR";
}


export const NAO_INFORMADO_PELO_CONTROLADOR = "not provided by the controller";


export function naoInformadoPelo(roleOfController: string): string {
  return `not provided by the ${roleOfController.toLocaleLowerCase("pt-BR")}`;
}


export const DIREITOS_DA_ALINEA_E =
  "The right to ask the controller to rectify or erase your personal data and to restrict the processing concerning you, as well as the right to object to that processing (Articles 16, 17, 18 and 21 of the GDPR).";


export const COPIA_DO_NUMERO_3 =
  "A copy of your personal data being processed, in a commonly used electronic format, in the data.json file that accompanies this report (Art. 15(3)). Each section of the file has a maximum number of records; those that reached it, and may have more, are listed in secoes_no_limite.";
