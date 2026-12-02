import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { chaveDoDia, diaDe, LIMITE_DO_INTERVALO } from "@/lib/kanban/calendario-do-funil";


export interface NegocioComDatas {
  id: string;
  titulo: string;
  funilId: string;
  funilNome: string;
  etapaNome: string | null;
  campos: Record<string, unknown>;
}

export interface ItemDeDataDoNegocio {
  negocio: Omit<NegocioComDatas, "campos">;
  dia: string;
  rotulos: string[];
}

export interface EscolhaDeDatas {
  campo: string;
  rotulo: string;
  campoFim?: string | null;
  rotuloFim?: string | null;
  rotuloMeio?: string | null;
}

export interface JanelaDeDias {
  de: string;
  ate: string;
}

export const ROTULO_DO_MEIO = "In progress";

export const TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO = LIMITE_DO_INTERVALO;

export interface FunilComDatas {
  id: string;
  nome: string;
  campos: Array<{ key: string; label: string }>;
}

export function funisComCamposDeData(
  pipelines: ReadonlyArray<{
    id: string;
    nome: string;
    settings: Record<string, unknown> | null | undefined;
  }>,
): FunilComDatas[] {
  const out: FunilComDatas[] = [];
  for (const pipeline of pipelines) {
    const fields = camposDeDataDoNegocio(pipeline.settings).map((field) => ({
      key: field.key,
      label: field.label,
    }));
    if (fields.length > 0) out.push({ id: pipeline.id, nome: pipeline.nome, campos: fields });
  }
  return out;
}

export { diaDe as diaDoCampo };

function nextDay(day: string): string {
  const [year, month, d] = day.split("-").map(Number);
  const data = new Date(year!, month! - 1, d!);
  data.setDate(data.getDate() + 1);
  return chaveDoDia(data);
}

export function itensDaCamada(
  deals: readonly NegocioComDatas[],
  choice: EscolhaDeDatas,
  window: JanelaDeDias,
): ItemDeDataDoNegocio[] {
  const items: ItemDeDataDoNegocio[] = [];
  const endField =
    choice.campoFim && choice.campoFim !== choice.campo ? choice.campoFim : null;
  const endLabel = choice.rotuloFim ?? endField ?? "";
  const middleLabel = choice.rotuloMeio?.trim() || ROTULO_DO_MEIO;

  for (const deal of deals) {
    const start = diaDe(deal.campos?.[choice.campo]);
    if (!start) continue;

    const end = endField ? diaDe(deal.campos[endField]) : null;
    const sameDay = end !== null && end === start;
    const isEndValid = end !== null && end > start;

    const { campos: _fields, ...withoutFields } = deal;
    void _fields;

    if (start >= window.de && start <= window.ate) {
      items.push({
        negocio: withoutFields,
        dia: start,
        rotulos: sameDay ? [choice.rotulo, endLabel] : [choice.rotulo],
      });
    }

    if (isEndValid && end >= window.de && end <= window.ate) {
      items.push({ negocio: withoutFields, dia: end, rotulos: [endLabel] });
    }

    if (isEndValid) {
      let day = start < window.de ? window.de : nextDay(start);
      let issued = 0;
      while (day < end && day <= window.ate && issued < TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO) {
        items.push({ negocio: withoutFields, dia: day, rotulos: [middleLabel] });
        issued += 1;
        day = nextDay(day);
      }
    }
  }

  return items.sort((a, b) => {
    if (a.dia !== b.dia) return a.dia < b.dia ? -1 : 1;
    const byTitle = a.negocio.titulo.localeCompare(b.negocio.titulo, "pt-BR");
    if (byTitle !== 0) return byTitle;
    return a.negocio.id < b.negocio.id ? -1 : a.negocio.id > b.negocio.id ? 1 : 0;
  });
}
