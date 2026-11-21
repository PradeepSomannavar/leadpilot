import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { RAIZ_DO_REPO, arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const POLITICA = "app/legal/privacy/page.tsx";

/** Cada escopo conhecido → o rótulo que a política precisa conter por causa dele. */
const ESCOPOS_DECLARADOS: Record<string, string> = {
  "calendar.events": "Google Calendar:",
  "calendar.readonly": "Google Calendar:",
  "meetings.space.created": "Google Meet:",
  adwords: "Google Ads:",
  datamanager: "Google Ads:",
};

function escoposPedidosPeloCodigo(): Map<string, string[]> {
  const achados = new Map<string, string[]>();
  for (const arquivo of arquivosDeCodigo(["app", "lib"])) {
    const texto = readFileSync(arquivo, "utf8");
    for (const m of texto.matchAll(/googleapis\.com\/auth\/([a-z][a-z0-9._-]*)/g)) {
      const escopo = m[1];
      if (!escopo) continue;
      achados.set(escopo, [...(achados.get(escopo) ?? []), caminhoRelativo(arquivo)]);
    }
  }
  return achados;
}

describe("a política de privacidade cobre os acessos ao Google", () => {
  const pedidos = escoposPedidosPeloCodigo();
  const politica = readFileSync(path.join(RAIZ_DO_REPO, POLITICA), "utf8");

  it("a varredura achou os escopos que o produto pede (controle contra zero vacuoso)", () => {
    expect([...pedidos.keys()].sort()).toEqual(
      expect.arrayContaining(["adwords", "calendar.events", "calendar.readonly", "datamanager"]),
    );
  });

  it("nenhum escopo do Google entra no código sem ter uma frase na política", () => {
    const sem = [...pedidos.entries()]
      .filter(([escopo]) => !(escopo in ESCOPOS_DECLARADOS))
      .map(([escopo, onde]) => `${escopo} (em ${onde[0]})`);
    expect(
      sem,
      `Escopo novo do Google sem frase na política de privacidade: ${sem.join(", ")}. ` +
        `Acrescente, na seção "Dados do Google" de ${POLITICA}, o que esse acesso lê e para quê, ` +
        `e declare o escopo em ESCOPOS_DECLARADOS neste teste.`,
    ).toEqual([]);
  });

  it("cada escopo declarado tem o seu produto citado na seção da política", () => {
    for (const rotulo of new Set(Object.values(ESCOPOS_DECLARADOS))) {
      expect(politica, `a política não cita "${rotulo}"`).toContain(rotulo);
    }
  });

  it("a seção carrega o selo de Uso Limitado e o caminho para revogar", () => {
    expect(politica).toContain("The use and transfer of information received from Google APIs follow the Google API Services User Data Policy, including the Limited Use requirements.");
    expect(politica).toContain("myaccount.google.com/permissions");
  });
});
