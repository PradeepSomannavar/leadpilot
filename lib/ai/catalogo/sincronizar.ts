/** A REGRA da sincronização do catálogo. Sem HTTP, sem Supabase — só a decisão. */
import type { LinhaDeCatalogo } from "./openrouter";

/** O que o banco já tem, para a fonte desta execução. */
export interface ModeloExistente {
  model_id: string;
  deprecated_at: string | null;
}

export interface PlanoDeSincronizacao {
  /** Entram ou são atualizados (upsert por `(provider, model_id)`). */
  paraGravar: LinhaDeCatalogo[];
  /** Estavam ativos e sumiram da origem → recebem `deprecated_at`. */
  paraDepreciar: string[];
  /** Estavam depreciados e voltaram → `deprecated_at = null`. */
  paraRessuscitar: string[];
}

/**
 * Quando a origem devolve MENOS que esta fração do que já conhecíamos, a
 * execução é abortada em vez de depreciar em massa.
 */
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
  daOrigem: readonly LinhaDeCatalogo[],
  noBanco: readonly ModeloExistente[],
): PlanoDeSincronizacao {
  const ativosConhecidos = noBanco.filter((m) => m.deprecated_at === null).length;

  // O piso só se aplica quando JÁ havia catálogo — a primeira execução parte de
  // zero e qualquer quantidade é progresso.
  if (ativosConhecidos > 0 && daOrigem.length < ativosConhecidos * PISO_DE_SANIDADE) {
    throw new CatalogoSuspeitoError(daOrigem.length, ativosConhecidos);
  }

  const idsDaOrigem = new Set(daOrigem.map((l) => l.model_id));

  const paraDepreciar = noBanco
    .filter((m) => m.deprecated_at === null && !idsDaOrigem.has(m.model_id))
    .map((m) => m.model_id);

  const paraRessuscitar = noBanco
    .filter((m) => m.deprecated_at !== null && idsDaOrigem.has(m.model_id))
    .map((m) => m.model_id);

  return { paraGravar: [...daOrigem], paraDepreciar, paraRessuscitar };
}
