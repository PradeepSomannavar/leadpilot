import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROTA = "app/api/v1/ai/agents/[id]/duplicate/route.ts";
const ACAO = "app/app/ai/agents/_actions.ts";

function fonte(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}

/** Recorta o bloco `metadata: { ... }` que acompanha `ai_agent.duplicated`. */
function metadataDoDuplicated(rel: string): string {
  const src = fonte(rel);
  const i = src.indexOf('action: "ai_agent.duplicated"');
  expect(i, `emissor de ai_agent.duplicated sumiu de ${rel}`).toBeGreaterThan(-1);
  const j = src.indexOf("metadata:", i);
  expect(j, `bloco metadata sumiu de ${rel}`).toBeGreaterThan(i);
  return src.slice(j, j + 400);
}

describe("audit de duplicação diz de qual versão veio a cópia", () => {
  it.each([
    ["rota REST", ROTA],
    ["botão da lista", ACAO],
  ])("%s emite source_version_id", (_n, rel) => {
    expect(metadataDoDuplicated(rel)).toMatch(/source_version_id/);
  });

  it.each([
    ["rota REST", ROTA],
    ["botão da lista", ACAO],
  ])("%s continua emitindo source_agent_id (não trocar um pelo outro)", (_n, rel) => {
    expect(metadataDoDuplicated(rel)).toMatch(/source_agent_id/);
  });

  it("os dois emissores da MESMA ação têm a mesma forma de metadata", () => {
    // Sem isto, um emissor evolui e o outro fica para trás — foi assim que a
    // divergência nasceu. Compara o CONJUNTO de chaves, não a ordem.
    const chaves = (rel: string) =>
      [...metadataDoDuplicated(rel).matchAll(/^\s*([a-z_]+):/gm)]
        .map((m) => m[1])
        .filter((k) => k !== "metadata")
        .sort();

    const daRota = chaves(ROTA);
    expect(daRota.length, "controle de vacuidade: nenhuma chave extraída").toBeGreaterThan(1);
    expect(chaves(ACAO)).toEqual(daRota);
  });

  it("o helper devolve a versão de ORIGEM, que é o que torna o campo possível", () => {
    // Âncora no fonte: se `sourceVersionId` sumir do retorno, os emissores acima
    // passam a mandar `undefined` — e `undefined` em metadata some no JSON, sem erro.
    const src = fonte("lib/ai/agents/duplicate.ts");
    expect(src, "o tipo do resultado não expõe a versão de origem").toMatch(
      /sourceVersionId:\s*string \| null/,
    );
    const retornos = [...src.matchAll(/ok:\s*true,/g)];
    expect(retornos.length, "controle de vacuidade: nenhum return de sucesso achado").toBeGreaterThanOrEqual(1);
    for (const r of retornos) {
      const corpo = src.slice(r.index, src.indexOf("}", r.index));
      expect(corpo, "return de sucesso sem sourceVersionId").toMatch(/sourceVersionId:/);
    }
  });
});
