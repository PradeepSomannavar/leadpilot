
import type { CatalogRow } from "./openrouter";


export interface ExistingModel {
  model_id: string;
  deprecated_at: string | null;
}

export interface SyncPlan {

  paraGravar: CatalogRow[];

  paraDepreciar: string[];

  paraRessuscitar: string[];
}


export const MIN_EXPECTED_MODEL_COUNT = 0.5;

export class SuspectCatalogError extends Error {
  constructor(
    readonly recebidos: number,
    readonly conhecidos: number,
  ) {
    super(
      `the source returned ${recebidos} models against ${conhecidos} already known — below the floor of ${Math.round(MIN_EXPECTED_MODEL_COUNT * 100)}%; round aborted so as not to deprecate the catalog in bulk`,
    );
    this.name = "CatalogoSuspeitoError";
  }
}

export function planSync(
  fromOrigin: readonly CatalogRow[],
  inDatabase: readonly ExistingModel[],
): SyncPlan {
  const knownActive = inDatabase.filter((m) => m.deprecated_at === null).length;



  if (knownActive > 0 && fromOrigin.length < knownActive * MIN_EXPECTED_MODEL_COUNT) {
    throw new SuspectCatalogError(fromOrigin.length, knownActive);
  }

  const originIds = new Set(fromOrigin.map((l) => l.model_id));

  const toDeprecate = inDatabase
    .filter((m) => m.deprecated_at === null && !originIds.has(m.model_id))
    .map((m) => m.model_id);

  const toResurrect = inDatabase
    .filter((m) => m.deprecated_at !== null && originIds.has(m.model_id))
    .map((m) => m.model_id);

  return { paraGravar: [...fromOrigin], paraDepreciar: toDeprecate, paraRessuscitar: toResurrect };
}
