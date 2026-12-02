import type { Queryable } from "../queue/queue";


export const AJUSTES_DE_ESTILO = ["sem_travessao_longo"] as const;
export type AjusteDeEstilo = (typeof AJUSTES_DE_ESTILO)[number];


const PREFIX = "estilo:";

export type AjustesDeEstiloDaOrg = Record<AjusteDeEstilo, boolean>;

export const AJUSTES_DESLIGADOS: AjustesDeEstiloDaOrg = {
  sem_travessao_longo: false,
};

export function chavePersistidaDoAjuste(adjustment: AjusteDeEstilo): string {
  return `${PREFIX}${adjustment}`;
}

export function ajusteDaChavePersistida(layer: string): AjusteDeEstilo | null {
  if (!layer.startsWith(PREFIX)) return null;
  const adjustment = layer.slice(PREFIX.length);
  return (AJUSTES_DE_ESTILO as readonly string[]).includes(adjustment)
    ? (adjustment as AjusteDeEstilo)
    : null;
}


export interface LeituraDosAjustes {
  ajustes: AjustesDeEstiloDaOrg;

  leituraFalhou: boolean;
}


export async function lerAjustesDeEstiloDaOrg(
  db: Queryable,
  organizationId: string,
): Promise<LeituraDosAjustes> {
  try {
    const { rows } = await db.query<{ layer: string; enabled: boolean }>(
      `select layer, enabled
         from org_guardrail_layers
        where organization_id = $1
          and layer = any($2::text[])`,
      [organizationId, AJUSTES_DE_ESTILO.map(chavePersistidaDoAjuste)],
    );
    const adjustments = { ...AJUSTES_DESLIGADOS };
    for (const row of rows) {
      const adjustment = ajusteDaChavePersistida(row.layer);
      if (adjustment !== null) adjustments[adjustment] = row.enabled;
    }
    return { ajustes: adjustments, leituraFalhou: false };
  } catch {
    return { ajustes: { ...AJUSTES_DESLIGADOS }, leituraFalhou: true };
  }
}


export function removerTravessaoLongo(text: string): string {
  return text
    .replace(/(^|\r?\n)[ \t]*(?:—[ \t]*)+/g, "$1")
    .replace(/[ \t]*(?:—[ \t]*)+(?=\r?\n|$)/g, "")
    .replace(/([,:;])[ \t]*(?:—[ \t]*)+/g, "$1 ")
    .replace(/[ \t]*(?:—[ \t]*)+/g, ", ");
}


export function aplicarAjustesDeEstilo(
  text: string,
  adjustments: AjustesDeEstiloDaOrg,
): string {
  let result = text;
  if (adjustments.sem_travessao_longo) result = removerTravessaoLongo(result);
  return result;
}
