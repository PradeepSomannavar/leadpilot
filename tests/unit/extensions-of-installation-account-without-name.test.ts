import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const SCREEN = "app/admin/(protected)/extensoes/page.tsx";

describe("the installation extensions screen", () => {
  const source = readFileSync(SCREEN, "utf8");
  const withoutProse = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("reads `organization_extensions` without bringing the column that identifies the company", () => {
    const select = withoutProse.match(
      /from\("organization_extensions"\)\s*\.select\(\s*"([^"]*)"/,
    )?.[1];
    expect(select, `nenhum \`select\` sobre organization_extensions em ${SCREEN}`).toBeTruthy();
    expect(
      select!.split(",").map((c) => c.trim()),
      "a tela passou a trazer a coluna da organização. Contagem é agregado e não " +
        "identifica ninguém; mostrar QUAIS empresas é leitura de dado de inquilino e " +
        "precisa de decisão própria — ver o cabeçalho deste arquivo.",
    ).toEqual(["installation_id", "enabled"]);
  });

  it("does not call the extension installed that the operator has already removed", () => {
    const start = withoutProse.indexOf('from("extension_installations")');
    expect(start, `nenhuma leitura de extension_installations em ${SCREEN}`).toBeGreaterThan(-1);
    const next = withoutProse.indexOf('.from("', start + 1);
    const query = withoutProse.slice(start, next === -1 ? undefined : next);
    expect(
      query,
      "a consulta das instaladas não filtra `removed_at`. Ver o cabeçalho deste caso.",
    ).toContain('.is("removed_at", null)');
  });

  it("the scan FINDS the select — a broken regex would pass for emptiness", () => {


    expect(withoutProse).toMatch(/from\("organization_extensions"\)/);
  });
});
