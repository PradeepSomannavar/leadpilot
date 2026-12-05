import { describe, expect, it } from "vitest";

import { CONVERSATION_PROVIDERS, DECISION_PROVIDERS } from "@/lib/ai/pontos/provedores";
import type { ProviderCountry, SupportedProvider } from "@/lib/ai/pontos/provedores";
import { SERVICE_PROVIDERS } from "@/lib/ai/pontos/provedores-de-servico";
import { CONSULTA_DOS_PAISES_EM } from "@/lib/legal/operador";


const VOCABULARY: readonly ProviderCountry[] = ["US", "CN", "UE", "operador", "desconhecido"];


type DeclarationOfCountry = Pick<
  SupportedProvider,
  "id" | "pais" | "sede" | "paisDeclarado" | "fonteDoPais"
>;

const ALL: readonly DeclarationOfCountry[] = [
  ...CONVERSATION_PROVIDERS,
  ...DECISION_PROVIDERS,
  ...SERVICE_PROVIDERS,
];

describe("the catalog declares where the text is processed", () => {
  it("every provider answers the question, even when the answer is 'don't know'", () => {
    const withoutAnswer = ALL.filter((p) => p.pais.trim() === "").map((p) => p.id);
    expect(withoutAnswer, "provedor sem `pais` deixa a cláusula de transferência sem resposta").toEqual([]);
  });

  it("`pais` is always CODE of the closed vocabulary — free text does not enter", () => {
    const out = ALL.filter((p) => !VOCABULARY.includes(p.pais)).map((p) => `${p.id}: ${p.pais}`);
    expect(out, "use o código de `PaisDoProvedor`, não um país por extenso").toEqual([]);
  });

  it("'unknown' and 'operator' do not take source; source, when it exists, has https URL and date", () => {
    const problems: string[] = [];
    for (const p of ALL) {
      const withoutCountry = p.pais === "desconhecido" || p.pais === "operador";
      if (withoutCountry) {
        if (p.fonteDoPais !== null) problems.push(`${p.id}: diz "${p.pais}" e ainda assim traz fonte`);
        continue;
      }
      if (p.fonteDoPais === null) continue;
      if (!/^https:\/\//.test(p.fonteDoPais.url)) problems.push(`${p.id}: fonte sem URL https`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.fonteDoPais.consultadoEm)) {
        problems.push(`${p.id}: fonte sem data de consulta`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("`sede` is where the company is located; `paisDeclarado` only exists WITH source — the two cases do not mix", () => {
    const problems: string[] = [];
    for (const p of ALL) {
      const hasCountryOfTruth = p.pais !== "desconhecido" && p.pais !== "operador";
      if (hasCountryOfTruth) {

        if ((p.paisDeclarado ?? p.sede) !== p.pais) {
          problems.push(`${p.id}: pais "${p.pais}" não é a declaração nem a sede`);
        }
      } else if (p.sede !== null || p.paisDeclarado !== null) {
        problems.push(`${p.id}: diz "${p.pais}" e ainda assim tem sede/declaração`);
      }

      if ((p.paisDeclarado !== null) !== (p.fonteDoPais !== null)) {
        problems.push(`${p.id}: declaração e fonte discordam (${p.paisDeclarado}/${p.fonteDoPais ? "com fonte" : "sem fonte"})`);
      }
    }
    expect(problems).toEqual([]);


    expect(ALL.filter((p) => p.paisDeclarado !== null).map((p) => p.id)).toEqual(["deepseek"]);
    expect(ALL.filter((p) => p.paisDeclarado === null && p.sede !== null).length).toBeGreaterThan(0);
  });

  it("the catalog conference is a real date — it dates the HEADQUARTERS, not a declaration", () => {
    expect(CONSULTA_DOS_PAISES_EM).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const today = new Date().toISOString().slice(0, 10);
    expect(
      CONSULTA_DOS_PAISES_EM <= today,
      `data de conferência no futuro é fonte inventada (${CONSULTA_DOS_PAISES_EM} > ${today})`,
    ).toBe(true);

    const withCountry = ALL.filter((p) => p.pais !== "desconhecido" && p.pais !== "operador");
    expect(withCountry.length, "o catálogo não tem nenhum país registrado — a régua mediria o vazio").toBeGreaterThan(0);
  });

  it("DeepSeek is the transfer case for China, with the company's own source", () => {
    const deepseek = CONVERSATION_PROVIDERS.find((p) => p.id === "deepseek");
    expect(deepseek?.pais).toBe("CN");
    expect(deepseek?.paisDeclarado).toBe("CN");
    expect(deepseek?.fonteDoPais?.url).toContain("deepseek.com");
  });

  it("the appointment date exists, is a calendar date and is not in the future", () => {
    const today = new Date().toISOString().slice(0, 10);
    const problems: string[] = [];
    for (const p of ALL) {
      if (!p.fonteDoPais) continue;
      const { consultadoEm: consultedIn } = p.fonteDoPais;
      const data = new Date(`${consultedIn}T00:00:00Z`);
      if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== consultedIn) {
        problems.push(`${p.id}: "${consultedIn}" não é data de calendário`);
      }


      if (consultedIn > today) problems.push(`${p.id}: consulta datada no futuro (${consultedIn})`);
    }
    expect(problems).toEqual([]);
  });

  it("gateway and endpoint do not pretend to know where they are", () => {
    for (const id of ["custom", "requesty"]) {
      const country = CONVERSATION_PROVIDERS.find((p) => p.id === id)?.pais;
      expect(["desconhecido", "operador"], `${id} não deveria declarar país`).toContain(country);
    }


    expect(CONVERSATION_PROVIDERS.find((p) => p.id === "custom")?.pais).toBe("operador");
  });
});
