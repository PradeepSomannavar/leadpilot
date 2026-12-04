import { readFileSync } from "node:fs";
import path from "node:path";

import { type Contexto, confirmarVersaoDaInstalacao, versaoDasFotos } from "../semear-demonstracao";

export async function semear(_c: Contexto) {
  const newValue = versaoDasFotos();
  const changelog = readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "CHANGELOG.md"), "utf8");
  const sections = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)];
  const i = sections.findIndex((m) => m[1] === newValue);
  const previous = sections[i + 1];
  if (i < 0 || !previous) throw new Error(`CHANGELOG.md sem as seções ${newValue} e a anterior`);
  const segment = changelog.slice(sections[i]!.index, sections[i + 2]?.index ?? changelog.length);
  await confirmarVersaoDaInstalacao(previous[1], newValue, segment);
  console.info(`atualizacao: instalada ${previous[1]}, nova ${newValue}`);
}
