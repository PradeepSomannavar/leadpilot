
export const AVISO_ESCRITA =
  "This database user can write. Create a read-only user (SELECT only) for the assistant.";
export const AVISO_LEITURA_AMPLA =
  "This user reads the whole database. Allow only the tables and views the assistant should see.";
export const AVISO_ROLE = "I couldn't check this user's roles. Confirm that it only reads.";
export const AVISO_SEM_CONFERIR = "I couldn't check this user's privileges. Confirm that it only reads.";

const CAP_OF_NOTICE = 500;


const HARMLESS = new Set(["SELECT", "USAGE", "SHOW VIEW", "SHOW DATABASES"]);

const ROW_OF_GRANT = /^GRANT\s+([\s\S]+?)\s+ON\s+([\s\S]+?)\s+TO\s+/i;
const ROW_WITHOUT_TARGET = /^GRANT\s+[\s\S]+?\s+TO\s+/i;
const TARGET = /^(\*|`(?:[^`]|``)*`)\.(\*|`(?:[^`]|``)*`)$/;

function unquote(part: string): string {
  if (part === "*") return "*";
  return part.slice(1, -1).replace(/``/g, "`");
}

function privilegesOf(list: string): string[] {
  // `SELECT (a, b)` (nível de coluna) traz vírgula dentro de parênteses.
  return list
    .replace(/\([^)]*\)/g, "")
    .split(",")
    .map((p) => p.trim().toUpperCase())
    .filter((p) => p.length > 0);
}

export function interpretarGrants(rows: readonly string[], database: string): string | null {
  if (rows.length === 0) return AVISO_SEM_CONFERIR;

  let write = false;
  let readBroad = false;
  let role = false;
  let withoutCheck = false;

  for (const row of rows) {
    const matched = ROW_OF_GRANT.exec(row.trim());
    if (!matched) {
      if (ROW_WITHOUT_TARGET.test(row.trim())) role = true;
      else withoutCheck = true;
      continue;
    }
    const privileges = privilegesOf(matched[1]!);
    const withOption = /\bWITH\s+GRANT\s+OPTION\b/i.test(row);
    const all = privileges.includes("ALL PRIVILEGES") || privileges.includes("ALL");

    if (withOption || all || privileges.some((p) => !HARMLESS.has(p))) write = true;

    const target = TARGET.exec(matched[2]!.trim());
    if (!target) {
      withoutCheck = true;
      continue;
    }
    const databaseLocal = unquote(target[1]!).replace(/\\/g, "");
    const table = unquote(target[2]!);
    const includesSelect = all || privileges.includes("SELECT");
    // `GRANT SELECT (colunas) ON banco.tabela` NÃO é o banco inteiro: só `*.*` e `banco.*`.
    if (includesSelect && table === "*" && (databaseLocal === "*" || databaseLocal === database)) readBroad = true;
  }

  const notices: string[] = [];
  if (write) notices.push(AVISO_ESCRITA);
  if (readBroad) notices.push(AVISO_LEITURA_AMPLA);
  if (role) notices.push(AVISO_ROLE);
  if (withoutCheck) notices.push(AVISO_SEM_CONFERIR);
  if (notices.length === 0) return null;
  return notices.join(" ").slice(0, CAP_OF_NOTICE);
}
