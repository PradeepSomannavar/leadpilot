import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CLIENTE = "app/app/agenda/_client.tsx";
const SERVIDOR = "app/app/agenda/page.tsx";

const semProsa = (caminho: string) =>
  readFileSync(caminho, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\/.*$/gm, "");

describe("a âncora da agenda", () => {
  it("no CLIENTE, não nasce nem volta ao relógio do navegador", () => {
    const fonte = semProsa(CLIENTE);

    expect(
      /useState\(\(\)\s*=>\s*new Date\(\)\)/.test(fonte),
      "a âncora voltou a nascer de `new Date()` — é o relógio do NAVEGADOR, e o " +
        "servidor desenha no da organização. Use `ancoraLocalDoDia(hojeNaOrganizacao)`.",
    ).toBe(false);

    expect(
      /(?:setAncora|setAnchorDate)\(\s*new Date\(\)\s*\)/.test(fonte),
      'o botão "Hoje" voltou a usar o relógio do navegador: ele desfaz a âncora do ' +
        "servidor a um clique, e o defeito volta sem passar por nenhum outro teste.",
    ).toBe(false);

    expect(
      /ancoraLocalDoDia\((?:hojeNaOrganizacao|todayInOrganization)\)/.test(fonte),
      "o cliente não ancora mais na data que o servidor resolveu",
    ).toBe(true);
  });

  it("no SERVIDOR, a semana sai do fuso da ORGANIZAÇÃO e a data viaja como prop", () => {
    const fonte = semProsa(SERVIDOR);

    expect(
      /fusoUtilizavel\(\s*activeOrg\.timezone\s*\)/.test(fonte),
      "a semente da semana deixou de sair de `organizations.timezone`",
    ).toBe(true);

    expect(
      /fusoUtilizavel\([^)]*(?:fusoDeApresentacao|displayTimeZone)/.test(fonte),
      "o fuso da PESSOA voltou a decidir a semana — a decisão do dono é que o " +
        "relógio é da organização (#1350)",
    ).toBe(false);

    expect(
      /hojeNaOrganizacao=\{(?:hojeNaOrganizacao|todayInOrganization)\}/.test(fonte),
      "a data resolvida parou de viajar ao cliente — sem ela ele recalcula sozinho",
    ).toBe(true);
  });

  it("a varredura ENCONTRA os dois arquivos — regex quebrado passaria por vacuidade", () => {
    expect(semProsa(CLIENTE)).toMatch(/setAncora|setAnchorDate/);
    expect(semProsa(SERVIDOR)).toMatch(/semanaSemente\(/);
  });
});
