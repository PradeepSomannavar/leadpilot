import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const DIR = resolve(__dirname, "../../components/auth");

/** Os formulários que carregam segredo: senha, código de verificação, e-mail. */
const FORMULARIOS = readdirSync(DIR).filter((f) => f.endsWith("Form.tsx"));

describe("formulários de autenticação", () => {
  it("existem formulários para vigiar (guarda de vacuidade)", () => {
    // Sem isto, renomear a pasta deixaria o teste abaixo verde por não ter o
    // que verificar.
    expect(FORMULARIOS.length).toBeGreaterThanOrEqual(5);
  });

  it("nenhum deles faz submit em GET — credencial nunca vai para a URL", () => {
    const semMethod = FORMULARIOS.filter((arquivo) => {
      const fonte = readFileSync(resolve(DIR, arquivo), "utf8");
      if (!/<form\b/.test(fonte)) return false;
      return !/method="post"/.test(fonte);
    });

    expect(
      semMethod,
      "sem `method=\"post\"`, o submit nativo (bundle que não carregou) manda " +
        "senha e código na query string — histórico, log e Referer",
    ).toEqual([]);
  });
});
