import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const FILES_MENU = [
  "components/shell/Sidebar.tsx",
  "components/shell/BarraInferior.tsx",
];

function source(relativo: string): string {
  return readFileSync(join(process.cwd(), relativo), "utf8");
}


function tagsLink(text: string): string[] {
  const tags: string[] = [];
  let ofValue = text.indexOf("<Link");
  while (ofValue !== -1) {
    const end = text.indexOf(">", ofValue);
    tags.push(text.slice(ofValue, end === -1 ? undefined : end));
    ofValue = text.indexOf("<Link", end === -1 ? text.length : end);
  }
  return tags;
}


const ASK_BY_INTENTION = /\{\.\.\.[A-Za-z_$][\w$]*\(\s*[\w.$[\]'"]+\s*\)\}/;
const PREFETCH_DISABLED = /prefetch\s*=\s*\{false\}/;

describe("#3170 — menu does not prefetch the entire tree", () => {
  for (const file of FILES_MENU) {
    it(`${file}: every <Link> declares prefetch by intent`, () => {
      const tags = tagsLink(source(file));
      expect(tags.length, `${file} não tem <Link> nenhum — a cerca perdeu o alvo`).toBeGreaterThan(0);
      const withoutPrefetch = tags.filter(
        (tag) => !ASK_BY_INTENTION.test(tag) && !PREFETCH_DISABLED.test(tag),
      );
      expect(
        withoutPrefetch,
        `Todo <Link> do menu precisa de \`{...intencao(href)}\` (ou \`prefetch={false}\`). ` +
          `Sem isso o Next prefetcha a tela inteira sozinho e disputa o servidor com o clique:\n` +
          withoutPrefetch.join("\n---\n"),
      ).toEqual([]);
    });
  }

  it("the hook that turns off automatic prefetch exists and is from the navigation module", () => {
    const text = source("hooks/navigation/prefetchPorIntencao.ts");
    expect(text).toContain("export function usePrefetchPorIntencao");
    expect(text).toContain("prefetch: false as const");
    expect(text).toContain("router.prefetch(href)");
  });
});
