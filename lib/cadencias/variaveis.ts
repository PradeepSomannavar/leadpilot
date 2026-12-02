

export interface VariavelDoEmail {
  chave: string;
  rotulo: string;
  exemplo: string;
}

export const VARIAVEIS_DO_EMAIL: VariavelDoEmail[] = [
  { chave: "primeiro_nome", rotulo: "First name", exemplo: "Mariana" },
  { chave: "nome", rotulo: "Full name", exemplo: "Mariana Souza" },
  { chave: "segmento", rotulo: "Segment", exemplo: "Papel e celulose" },
  { chave: "vendedor", rotulo: "Salesperson name", exemplo: "Luiz" },
];

const DEFAULT = /\{\{\s*([a-z_]+)\s*\}\}/g;


export function renderizarExemplo(text: string): string {
  const byKey = new Map(VARIAVEIS_DO_EMAIL.map((v) => [v.chave, v.exemplo]));
  return text.replace(DEFAULT, (integer, key: string) => byKey.get(key) ?? integer);
}


export function variaveisDesconhecidas(text: string): string[] {
  const valid = new Set(VARIAVEIS_DO_EMAIL.map((v) => v.chave));
  const out = new Set<string>();
  for (const m of text.matchAll(DEFAULT)) {
    if (m[1] && !valid.has(m[1])) out.add(m[1]);
  }
  return [...out];
}
