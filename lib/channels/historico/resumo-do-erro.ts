/**
 * O erro que a rodada grava em `importacoes_de_historico.erro` é técnico
 * (`messages_consulta:
 */
const LIMITE = 140;

export function resumirErroDaImportacao(erro: string): string {
  const limpo = erro.replace(/waha/gi, "canal").replace(/\s+/g, " ").trim();
  return limpo.length > LIMITE ? `${limpo.slice(0, LIMITE)}…` : limpo;
}
