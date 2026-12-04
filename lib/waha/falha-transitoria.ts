
export const PREFIXO_TRANSITORIA = "transitoria:";

export interface ErroDoBanco {
  code?: string | null;
  message?: string | null;
}

const PERMANENT = /^(22|23|42)[0-9A-Z]{3}$|^P0001$|^PGRST1\d\d$/;

export function ehFalhaTransitoria(error: ErroDoBanco): boolean {
  const code = (error.code ?? "").trim();
  if (code === "") return true;
  return !PERMANENT.test(code);
}

export class FalhaTransitoriaDeIngestao extends Error {
  readonly etapa: string;
  readonly codigo: string | null;

  constructor(stage: string, errorLocal: ErroDoBanco) {
    super(`${stage}: ${errorLocal.code ?? "sem_codigo"} ${errorLocal.message ?? ""}`.trim());
    this.name = "FalhaTransitoriaDeIngestao";
    this.etapa = stage;
    this.codigo = errorLocal.code ?? null;
  }
}

export class FalhaPermanenteDeIngestao extends Error {
  readonly etapa: string;
  readonly codigo: string | null;

  constructor(stageLocal: string, errorLocal2: ErroDoBanco) {
    super(`${stageLocal}: ${errorLocal2.code ?? "sem_codigo"} ${errorLocal2.message ?? ""}`.trim());
    this.name = "FalhaPermanenteDeIngestao";
    this.etapa = stageLocal;
    this.codigo = errorLocal2.code ?? null;
  }
}

export function lancarFalhaDeIngestao(stageLocal2: string, errorLocal3: ErroDoBanco): never {
  if (ehFalhaTransitoria(errorLocal3)) throw new FalhaTransitoriaDeIngestao(stageLocal2, errorLocal3);
  throw new FalhaPermanenteDeIngestao(stageLocal2, errorLocal3);
}
