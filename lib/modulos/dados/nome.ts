/** A regra de NOME da tabela de um objeto declarado — pura, sem dependência de servidor. */
export function nomeDaTabela(publicador: string, modulo: string, objeto: string): string {
  const limpo = (s: string) => s.replaceAll("-", "_");
  return `m_${limpo(publicador)}_${limpo(modulo)}_${objeto}`;
}
