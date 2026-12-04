
import type { LinhaDeCatalogo } from "./openrouter";


export interface ModeloExistente {
  model_id: string;
  deprecated_at: string | null;
}

export interface PlanoDeSincronizacao {

  paraGravar: LinhaDeCatalogo[];

  paraDepreciar: string[];

  paraRessuscitar: string[];
}


export const PISO_DE_SANIDADE = 0.5;

export class CatalogoSuspeitoError extends Error {
  constructor(
    readonly recebidos: number,
    readonly conhecidos: number,
  ) {
    super(
      `the source returned ${recebidos} models against ${conhecidos} already known — below the floor of ${Math.round(PISO_DE_SANIDADE * 100)}%; round aborted so as not to deprecate the catalog in bulk`,
    );
    this.name = "CatalogoSuspeitoError";
  }
}

export function planejarSincronizacao(
  fromOrigin: readonly LinhaDeCatalogo[],
  inDatabase: readonly ModeloExistente[],
): PlanoDeSincronizacao {
  const knownActive = inDatabase.filter((m) => m.deprecated_at === null).length;



  if (knownActive > 0 && fromOrigin.length < knownActive * PISO_DE_SANIDADE) {
    throw new CatalogoSuspeitoError(fromOrigin.length, knownActive);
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
