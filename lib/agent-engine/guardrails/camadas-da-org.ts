/** AS CAMADAS DE SEGURANÇA QUE SÃO ESCOLHA DA ORGANIZAÇÃO. */
import type pg from 'pg';


export const SEMANTIC_LAYERS = ['promessa_semantica', 'jailbreak', 'afirmacao_clinica'] as const;

export type SemanticLayer = (typeof SEMANTIC_LAYERS)[number];


export const COMMERCIAL_RESTRICTION_LAYER = 'restricao_comercial' as const;

/** Tudo que a tela de Segurança deixa ligar ou desligar — o que a rota aceita. */
export const CONFIGURABLE_LAYERS = [...SEMANTIC_LAYERS, COMMERCIAL_RESTRICTION_LAYER] as const;

export type ConfigurableLayer = (typeof CONFIGURABLE_LAYERS)[number];


export type LayerSelection = Record<SemanticLayer, boolean | null>;


export const NO_SELECTION: LayerSelection = {
  promessa_semantica: null,
  jailbreak: null,
  afirmacao_clinica: null,
};


export function isLayerEnabled(orgChoice: boolean | null, environmentDefault: boolean): boolean {
  return orgChoice ?? environmentDefault;
}


export async function readOrganizationLayers(db: pg.Pool, organizationId: string): Promise<LayerSelection> {
  try {
    const { rows } = await db.query<{ layer: string; enabled: boolean }>(
      `select layer, enabled from org_guardrail_layers where organization_id = $1`,
      [organizationId],
    );
    return selectionFromRows(rows);
  } catch {
    return { ...NO_SELECTION };
  }
}


export function selectionFromRows(rows: ReadonlyArray<{ layer: string; enabled: boolean }>): LayerSelection {
  const choice: LayerSelection = { ...NO_SELECTION };
  for (const r of rows) {

    if ((SEMANTIC_LAYERS as readonly string[]).includes(r.layer)) {
      choice[r.layer as SemanticLayer] = r.enabled;
    }
  }
  return choice;
}


export function environmentLayerDefaults(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<ConfigurableLayer, boolean> {
  return {
    promessa_semantica: env.PROMISE_SEMANTIC_ENABLED === 'true',
    jailbreak: true,
    afirmacao_clinica: false,

    restricao_comercial: false,
  };
}


export function effectiveLayers(
  rows: ReadonlyArray<{ layer: string; enabled: boolean }>,
  defaultValue: Record<SemanticLayer, boolean> = environmentLayerDefaults(),
): Record<SemanticLayer, boolean> {
  const choice = selectionFromRows(rows);
  return {
    promessa_semantica: isLayerEnabled(choice.promessa_semantica, defaultValue.promessa_semantica),
    jailbreak: isLayerEnabled(choice.jailbreak, defaultValue.jailbreak),
    afirmacao_clinica: isLayerEnabled(choice.afirmacao_clinica, defaultValue.afirmacao_clinica),
  };
}
