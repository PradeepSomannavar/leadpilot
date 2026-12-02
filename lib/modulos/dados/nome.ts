
export function nomeDaTabela(publisher: string, module: string, object: string): string {
  const clean = (s: string) => s.replaceAll("-", "_");
  return `m_${clean(publisher)}_${clean(module)}_${object}`;
}
