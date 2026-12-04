


export type FonteDaAncora = "stage_changed_at" | "created_at";


export interface LeadEmMedicao {
  stage_id: string | null;
  stage_changed_at: string | null;
  created_at: string;
  /** Aceito para a linha chegar inteira; nunca lido por este módulo. */
  last_activity_at?: string | null;
}


export interface EtapaMedida {

  stageId: string | null;

  quantidade: number;

  horasMedia: number | null;

  horasMediana: number | null;

  comCarimbo: number;
  semCarimbo: number;
}


export function fonteDaAncora(lead: LeadEmMedicao): FonteDaAncora {
  return lead.stage_changed_at ? "stage_changed_at" : "created_at";
}


export function entradaNaEtapa(lead: LeadEmMedicao): string {
  return lead.stage_changed_at ?? lead.created_at;
}

/**
 * Horas desde a entrada na etapa, arredondadas a zero: um carimbo no futuro
 * (relógio dessincronizado, escrita adiantada) devolve 0, nunca idade negativa. …
 */
export function horasNaEtapa(lead: LeadEmMedicao, now: Date): number {
  const anchor = new Date(entradaNaEtapa(lead)).getTime();
  if (Number.isNaN(anchor)) return 0;
  return Math.max(0, (now.getTime() - anchor) / 3_600_000);
}


export function agregarPorEtapa(
  leads: readonly LeadEmMedicao[],
  now: Date,
): EtapaMedida[] {
  const groups = new Map<string | null, number[]>();
  const sources = new Map<string | null, { comCarimbo: number; semCarimbo: number }>();

  for (const lead of leads) {
    const hours = horasNaEtapa(lead, now);
    const list = groups.get(lead.stage_id);
    if (list) list.push(hours);
    else groups.set(lead.stage_id, [hours]);

    const source = sources.get(lead.stage_id) ?? { comCarimbo: 0, semCarimbo: 0 };
    if (lead.stage_changed_at) source.comCarimbo += 1;
    else source.semCarimbo += 1;
    sources.set(lead.stage_id, source);
  }

  return [...groups.entries()].map(([stageId, hours]) => {


    const source = sources.get(stageId) ?? { comCarimbo: 0, semCarimbo: 0 };
    return {
      stageId,
      quantidade: hours.length,
      horasMedia: media(hours),
      horasMediana: median(hours),
      comCarimbo: source.comCarimbo,
      semCarimbo: source.semCarimbo,
    };
  });
}

function media(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}


function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);


  const ofMid = sorted.slice(sorted.length % 2 === 0 ? mid - 1 : mid, mid + 1);
  return ofMid.reduce((sum, v) => sum + v, 0) / ofMid.length;
}
