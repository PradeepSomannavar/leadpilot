
export const TRANSIENT_PREFIX = "transient:";
export const LEGACY_TRANSIENT_PREFIX = "transitoria:";

export interface DatabaseError {
  code?: string | null;
  message?: string | null;
}

const PERMANENT = /^(22|23|42)[0-9A-Z]{3}$|^P0001$|^PGRST1\d\d$/;

export function isTransientFailure(error: DatabaseError): boolean {
  const code = (error.code ?? "").trim();
  if (code === "") return true;
  return !PERMANENT.test(code);
}

export class TransientIngestionFailure extends Error {
  readonly etapa: string;
  readonly codigo: string | null;

  constructor(stage: string, errorLocal: DatabaseError) {
    super(`${stage}: ${errorLocal.code ?? "sem_codigo"} ${errorLocal.message ?? ""}`.trim());
    this.name = "FalhaTransitoriaDeIngestao";
    this.etapa = stage;
    this.codigo = errorLocal.code ?? null;
  }
}

export class PermanentIngestionFailure extends Error {
  readonly etapa: string;
  readonly codigo: string | null;

  constructor(stageLocal: string, errorLocal2: DatabaseError) {
    super(`${stageLocal}: ${errorLocal2.code ?? "sem_codigo"} ${errorLocal2.message ?? ""}`.trim());
    this.name = "FalhaPermanenteDeIngestao";
    this.etapa = stageLocal;
    this.codigo = errorLocal2.code ?? null;
  }
}

export function throwIngestionFailure(stageLocal2: string, errorLocal3: DatabaseError): never {
  if (isTransientFailure(errorLocal3)) throw new TransientIngestionFailure(stageLocal2, errorLocal3);
  throw new PermanentIngestionFailure(stageLocal2, errorLocal3);
}
