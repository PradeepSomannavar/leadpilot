
import { type MidiaDeTemplate } from "@/lib/templates/midias";


export interface Feature {
  id: string;
  title: string;
  body: string;
  midias?: readonly MidiaDeTemplate[] | null;

  mostrar_na_barra?: boolean | null;

  grupo_id?: string | null;
}


export function barFeatures(features: readonly Feature[]): Feature[] {
  return features.filter((feature) => feature.mostrar_na_barra !== false);
}
