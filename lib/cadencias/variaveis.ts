

export interface EmailVariable {
  chave: string;
  rotulo: string;
  exemplo: string;
}

export const EMAIL_VARIABLES: EmailVariable[] = [
  { chave: "primeiro_nome", rotulo: "First name", exemplo: "Mariana" },
  { chave: "nome", rotulo: "Full name", exemplo: "Mariana Souza" },
  { chave: "segmento", rotulo: "Segment", exemplo: "Papel e celulose" },
  { chave: "vendedor", rotulo: "Salesperson name", exemplo: "Luiz" },
];

const DEFAULT = /\{\{\s*([a-z_]+)\s*\}\}/g;


export function renderExample(text: string): string {
  const byKey = new Map(EMAIL_VARIABLES.map((v) => [v.chave, v.exemplo]));
  return text.replace(DEFAULT, (integer, key: string) => byKey.get(key) ?? integer);
}


export function unknownVariables(text: string): string[] {
  const valid = new Set(EMAIL_VARIABLES.map((v) => v.chave));
  const out = new Set<string>();
  for (const m of text.matchAll(DEFAULT)) {
    if (m[1] && !valid.has(m[1])) out.add(m[1]);
  }
  return [...out];
}
