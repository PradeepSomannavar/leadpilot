/** Reconcilia `docs/design-system/screen-flow/03-screen-inventory.md` com o disco. */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  conferirVacuidade,
  lerInventario,
  reconciliar,
  rotasNoDisco,
} from "./inventario-de-telas.leitura";

const DOC = "docs/design-system/screen-flow/03-screen-inventory.md";
const ROOT_OF_PAGES = "app";

const inventory = lerInventario(readFileSync(DOC, "utf8"));
const routes = rotasNoDisco(ROOT_OF_PAGES, (dir) =>
  readdirSync(dir, { withFileTypes: true }).map((e) => ({
    nome: e.name,
    diretorio: e.isDirectory(),
  })),
).sort();

try {
  conferirVacuidade(inventory, routes);
} catch (errorLocal) {
  console.error(errorLocal instanceof Error ? errorLocal.message : String(errorLocal));
  process.exit(1);
}

const r = reconciliar(inventory, routes);

console.info(`Inventário: ${inventory.linhas.length} linhas numeradas em ${inventory.secoes.length} seções`);
console.info(`Disco: ${routes.length} páginas (${join(ROOT_OF_PAGES, "**/page.tsx")})\n`);

for (const s of inventory.secoes) {
  const mark = s.declarado === s.contadas ? "ok" : `DIVERGE (cabeçalho ${s.declarado})`;
  console.info(`  ${s.letra}. ${s.contadas} linhas — ${mark}`);
}

console.info(`\nPlanejadas e ainda não construídas: ${r.fantasmas.length} linhas`);
for (const l of r.fantasmas) console.info(`  #${l.numero} ${l.rota}`);

console.info(`\nConstruídas fora deste plano: ${r.foraDoInventario.length} páginas`);
for (const route of r.foraDoInventario) console.info(`  ${route}`);

const failures: string[] = [];
if (r.curadas.length > 0) {
  failures.push(
    `A lista de não-construído tem rota que JÁ existe no disco — ela só encolhe:\n    ` +
      r.curadas.join("\n    ") +
      `\n  Apague a linha da lista em ${DOC}.`,
  );
}
if (r.naoDeclarados.length > 0) {
  failures.push(
    `Linha do doc sem rota no disco e sem declaração:\n    ` +
      r.naoDeclarados.map((l) => `#${l.numero} ${l.rota}`).join("\n    "),
  );
}
if (r.inventadas.length > 0) {
  failures.push(`Rota declarada que não tem linha numerada:\n    ` + r.inventadas.join("\n    "));
}

if (failures.length > 0) {
  console.error(`\n${failures.join("\n\n  ")}`);
  process.exit(1);
}

console.info("\ninventario-de-telas: ok");
