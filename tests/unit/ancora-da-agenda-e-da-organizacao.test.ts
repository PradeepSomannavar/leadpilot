import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CUSTOMER = "app/app/agenda/_client.tsx";
const SERVER = "app/app/agenda/page.tsx";

const withoutProse = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\/.*$/gm, "");

describe("the anchor of the agenda", () => {
  it("in the CLIENT, it does not rise or return to the browser clock", () => {
    const source = withoutProse(CUSTOMER);

    expect(
      /useState\(\(\)\s*=>\s*new Date\(\)\)/.test(source),
      "a âncora voltou a nascer de `new Date()` — é o relógio do NAVEGADOR, e o " +
        "servidor desenha no da organização. Use `ancoraLocalDoDia(hojeNaOrganizacao)`.",
    ).toBe(false);

    expect(
      /(?:setAncora|setAnchorDate)\(\s*new Date\(\)\s*\)/.test(source),
      'o botão "Hoje" voltou a usar o relógio do navegador: ele desfaz a âncora do ' +
        "servidor a um clique, e o defeito volta sem passar por nenhum outro teste.",
    ).toBe(false);

    expect(
      /ancoraLocalDoDia\((?:hojeNaOrganizacao|todayInOrganization)\)/.test(source),
      "o cliente não ancora mais na data que o servidor resolveu",
    ).toBe(true);
  });

  it("on the SERVER, the week leaves the ORGANIZATION time zone and the date travels as a prop", () => {
    const source = withoutProse(SERVER);

    expect(
      /fusoUtilizavel\(\s*activeOrg\.timezone\s*\)/.test(source),
      "a semente da semana deixou de sair de `organizations.timezone`",
    ).toBe(true);

    expect(
      /fusoUtilizavel\([^)]*(?:fusoDeApresentacao|displayTimeZone)/.test(source),
      "o fuso da PESSOA voltou a decidir a semana — a decisão do dono é que o " +
        "relógio é da organização (#1350)",
    ).toBe(false);

    expect(
      /hojeNaOrganizacao=\{(?:hojeNaOrganizacao|todayInOrganization)\}/.test(source),
      "a data resolvida parou de viajar ao cliente — sem ela ele recalcula sozinho",
    ).toBe(true);
  });

  it("the scan FINDS both files — broken regex would pass for emptiness", () => {
    expect(withoutProse(CUSTOMER)).toMatch(/setAncora|setAnchorDate/);
    expect(withoutProse(SERVER)).toMatch(/semanaSemente\(/);
  });
});
