import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROUTE = "app/api/v1/ai/agents/[id]/duplicate/route.ts";
const ACTION = "app/app/ai/agents/_actions.ts";

function source(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8");
}


function metadataDoDuplicated(rel: string): string {
  const src = source(rel);
  const i = src.indexOf('action: "ai_agent.duplicated"');
  expect(i, `emissor de ai_agent.duplicated sumiu de ${rel}`).toBeGreaterThan(-1);
  const j = src.indexOf("metadata:", i);
  expect(j, `bloco metadata sumiu de ${rel}`).toBeGreaterThan(i);
  return src.slice(j, j + 400);
}

describe("duplication audit tells which version the copy came from", () => {
  it.each([
    ["rota REST", ROUTE],
    ["botão da lista", ACTION],
  ])("%s outputs source_version_id", (n, rel) => {
    expect(metadataDoDuplicated(rel)).toMatch(/source_version_id/);
  });

  it.each([
    ["rota REST", ROUTE],
    ["botão da lista", ACTION],
  ])("%s keeps issuing source_agent_id (don't swap one for the other)", (n, rel) => {
    expect(metadataDoDuplicated(rel)).toMatch(/source_agent_id/);
  });

  it("both issuers of the SAME share have the same metadata form", () => {


    const keys = (rel: string) =>
      [...metadataDoDuplicated(rel).matchAll(/^\s*([a-z_]+):/gm)]
        .map((m) => m[1])
        .filter((k) => k !== "metadata")
        .sort();

    const ofRoute = keys(ROUTE);
    expect(ofRoute.length, "controle de vacuidade: nenhuma chave extraída").toBeGreaterThan(1);
    expect(keys(ACTION)).toEqual(ofRoute);
  });

  it("the helper returns the SOURCE version, which is what makes the field possible", () => {


    const src = source("lib/ai/agents/duplicate.ts");
    expect(src, "o tipo do resultado não expõe a versão de origem").toMatch(
      /sourceVersionId:\s*string \| null/,
    );
    const returns = [...src.matchAll(/ok:\s*true,/g)];
    expect(returns.length, "controle de vacuidade: nenhum return de sucesso achado").toBeGreaterThanOrEqual(1);
    for (const r of returns) {
      const body = src.slice(r.index, src.indexOf("}", r.index));
      expect(body, "return de sucesso sem sourceVersionId").toMatch(/sourceVersionId:/);
    }
  });
});
