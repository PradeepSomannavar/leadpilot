
import { LeituraInvalidaError } from "../montagem";

const FORBIDDEN_TEXT = ["--", "/*", "#"];

const FORBIDDEN_WORD: ReadonlyArray<{ nome: string; regex: RegExp }> = [
  { nome: "INTO", regex: /\bINTO\b/i },
  { nome: "FOR UPDATE", regex: /\bFOR\s+UPDATE\b/i },
  { nome: "LOCK", regex: /\bLOCK\b/i },
  { nome: "SLEEP(", regex: /\bSLEEP\s*\(/i },
  { nome: "BENCHMARK(", regex: /\bBENCHMARK\s*\(/i },
  { nome: "LOAD_FILE", regex: /\bLOAD_FILE\b/i },
  { nome: "OUTFILE", regex: /\bOUTFILE\b/i },
];


function tablesOfSql(sql: string): string[] {
  const found: string[] = [];
  const re = /\b(?:from|join)\s+([`"']?)([a-zA-Z0-9_]+)\1(?!\w)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    found.push(m[2]!);
  }
  return found;
}

export function validarConsultaDeReceita(sql: string, tablesAllowed: readonly string[]): void {
  const trim = sql.trim();


  if (trim.includes(";")) {
    throw new LeituraInvalidaError("consulta_nao_pode_ter_mais_de_um_comando");
  }


  if (!/^select\b/i.test(trim)) {
    throw new LeituraInvalidaError("consulta_deve_comecar_com_select");
  }


  for (const forbidden of FORBIDDEN_TEXT) {
    if (trim.includes(forbidden)) {
      throw new LeituraInvalidaError(`comentario_proibido:${forbidden}`);
    }
  }


  const withoutIdentifiers = trim.replace(/`(?:[^`]|``)*`/g, "``");
  for (const { nome, regex } of FORBIDDEN_WORD) {
    if (regex.test(withoutIdentifiers)) {
      throw new LeituraInvalidaError(`palavra_proibida:${nome}`);
    }
  }


  const allowed = new Set(tablesAllowed.map((t) => t.toLowerCase()));
  for (const table of tablesOfSql(sql)) {
    if (!allowed.has(table.toLowerCase())) {
      throw new LeituraInvalidaError(`tabela_nao_liberada:${table}`);
    }
  }
}
