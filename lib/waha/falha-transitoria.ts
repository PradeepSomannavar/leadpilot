/** FALHA DO BANCO NA INGESTÃO NÃO PODE SUMIR COM A MENSAGEM DO CLIENTE. */

export const PREFIXO_TRANSITORIA = "transitoria:";

export interface ErroDoBanco {
  code?: string | null;
  message?: string | null;
}

const PERMANENTE = /^(22|23|42)[0-9A-Z]{3}$|^P0001$|^PGRST1\d\d$/;

export function ehFalhaTransitoria(erro: ErroDoBanco): boolean {
  const code = (erro.code ?? "").trim();
  if (code === "") return true;
  return !PERMANENTE.test(code);
}

/**
 * Lançada pela ingestão quando o banco falhou de um jeito que uma nova
 * tentativa pode resolver.
 */
export class FalhaTransitoriaDeIngestao extends Error {
  readonly etapa: string;
  readonly codigo: string | null;

  constructor(etapa: string, erro: ErroDoBanco) {
    super(`${etapa}: ${erro.code ?? "sem_codigo"} ${erro.message ?? ""}`.trim());
    this.name = "FalhaTransitoriaDeIngestao";
    this.etapa = etapa;
    this.codigo = erro.code ?? null;
  }
}

/**
 * Falha que tentar de novo não conserta. Continua virando 200 para o WAHA (não
 * adianta martelar), mas deixa de ser silenciosa:
 */
export class FalhaPermanenteDeIngestao extends Error {
  readonly etapa: string;
  readonly codigo: string | null;

  constructor(etapa: string, erro: ErroDoBanco) {
    super(`${etapa}: ${erro.code ?? "sem_codigo"} ${erro.message ?? ""}`.trim());
    this.name = "FalhaPermanenteDeIngestao";
    this.etapa = etapa;
    this.codigo = erro.code ?? null;
  }
}

/**
 * O ponto único onde a ingestão desiste de uma escrita que o banco recusou:
 * sempre lança, com a classe que diz a quem recebe se vale tentar de novo.
 */
export function lancarFalhaDeIngestao(etapa: string, erro: ErroDoBanco): never {
  if (ehFalhaTransitoria(erro)) throw new FalhaTransitoriaDeIngestao(etapa, erro);
  throw new FalhaPermanenteDeIngestao(etapa, erro);
}
