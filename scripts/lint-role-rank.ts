/**
 * Invariante do `lib/auth/require-role.ts`: "nenhuma rota deve reimplementar a
 * checagem [de papel] na mão" (comparação com `ROLE_RANK` direto numa rota é o …
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "app/api";

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const arquivos = walk(ROOT)
  .map((f) => f.replace(/\\/g, "/"))
  .filter((f) => !/\.test\.tsx?$/.test(f));

const offenders = arquivos
  .filter((f) => readFileSync(f, "utf8").includes("ROLE_RANK["))
  .sort();

if (offenders.length) {
  console.error(
    "ROLE_RANK[ comparado na mão fora de lib/auth/ (require-role.ts, invariante G2-01):",
  );
  for (const f of offenders) console.error(`  ${f}`);
  console.error(
    "\nUse requireRole(min, { requestId, resource }) — é o único lugar que aplica o\n" +
      "gate de MFA. Para uma leitura de rank que NÃO decide 401/403 sozinha (ex.:\n" +
      "campo informativo, regra de escopo sobre um role já resolvido), use\n" +
      "roleAtLeast(role, min) de lib/auth/types.ts. Se nenhum dos dois servir,\n" +
      "documente a exceção aqui como um allowlist explícito, com a razão escrita.",
  );
  process.exit(1);
}

console.info("lint-role-rank: ok (nenhum ROLE_RANK[ fora de lib/auth/ em app/api)");
