import type { Queryable } from "../queue/queue";


export const STYLE_ADJUSTMENTS = ["sem_travessao_longo"] as const;
export type StyleAdjustment = (typeof STYLE_ADJUSTMENTS)[number];


const PREFIX = "estilo:";

export type OrganizationStyleAdjustments = Record<StyleAdjustment, boolean>;

export const DISABLED_ADJUSTMENTS: OrganizationStyleAdjustments = {
  sem_travessao_longo: false,
};

export function persistedAdjustmentKey(adjustment: StyleAdjustment): string {
  return `${PREFIX}${adjustment}`;
}

export function adjustmentFromPersistedKey(layer: string): StyleAdjustment | null {
  if (!layer.startsWith(PREFIX)) return null;
  const adjustment = layer.slice(PREFIX.length);
  return (STYLE_ADJUSTMENTS as readonly string[]).includes(adjustment)
    ? (adjustment as StyleAdjustment)
    : null;
}


export interface AdjustmentReading {
  ajustes: OrganizationStyleAdjustments;

  leituraFalhou: boolean;
}


export async function readOrganizationStyleAdjustments(
  db: Queryable,
  organizationId: string,
): Promise<AdjustmentReading> {
  try {
    const { rows } = await db.query<{ layer: string; enabled: boolean }>(
      `select layer, enabled
         from org_guardrail_layers
        where organization_id = $1
          and layer = any($2::text[])`,
      [organizationId, STYLE_ADJUSTMENTS.map(persistedAdjustmentKey)],
    );
    const adjustments = { ...DISABLED_ADJUSTMENTS };
    for (const row of rows) {
      const adjustment = adjustmentFromPersistedKey(row.layer);
      if (adjustment !== null) adjustments[adjustment] = row.enabled;
    }
    return { ajustes: adjustments, leituraFalhou: false };
  } catch {
    return { ajustes: { ...DISABLED_ADJUSTMENTS }, leituraFalhou: true };
  }
}


export function removeEmDash(text: string): string {
  return text
    .replace(/(^|\r?\n)[ \t]*(?:—[ \t]*)+/g, "$1")
    .replace(/[ \t]*(?:—[ \t]*)+(?=\r?\n|$)/g, "")
    .replace(/([,:;])[ \t]*(?:—[ \t]*)+/g, "$1 ")
    .replace(/[ \t]*(?:—[ \t]*)+/g, ", ");
}


export function applyStyleAdjustments(
  text: string,
  adjustments: OrganizationStyleAdjustments,
): string {
  let result = text;
  if (adjustments.sem_travessao_longo) result = removeEmDash(result);
  return result;
}
