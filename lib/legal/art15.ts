
import { z } from "zod";


export const art15SettingsSchema = z.object({
  finalidades: z.string().trim().max(2000).nullish(),
  destinatarios: z.string().trim().max(2000).nullish(),
  prazo_conservacao: z.string().trim().max(500).nullish(),
});

export type Art15Settings = z.infer<typeof art15SettingsSchema>;


export interface ControllerArt15 {
  finalidades: string | null;
  destinatarios: string | null;
  prazo_conservacao: string | null;
}

const EMPTY: ControllerArt15 = {
  finalidades: null,
  destinatarios: null,
  prazo_conservacao: null,
};


export function controllerArt15(settings: unknown): ControllerArt15 {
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


export function visibleArt15Subparagraphs(country: string | null): boolean {
  return (country ?? "BR") !== "BR";
}


export const NOT_PROVIDED_BY_CONTROLLER = "not provided by the controller";


export function notProvidedBy(roleOfController: string): string {
  return `not provided by the ${roleOfController.toLocaleLowerCase("pt-BR")}`;
}


export const SUBPARAGRAPH_E_RIGHTS =
  "The right to ask the controller to rectify or erase your personal data and to restrict the processing concerning you, as well as the right to object to that processing (Articles 16, 17, 18 and 21 of the GDPR).";


export const PARAGRAPH_3_COPY =
  "A copy of your personal data being processed, in a commonly used electronic format, in the data.json file that accompanies this report (Art. 15(3)). Each section of the file has a maximum number of records; those that reached it, and may have more, are listed in secoes_no_limite.";
