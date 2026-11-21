import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const RAIZ = resolve(__dirname, "../..");
const DIR_ACTIONS = resolve(RAIZ, "app/actions/onboarding");

const ACTIONS = readdirSync(DIR_ACTIONS).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

/** Um destino DENTRO do wizard, isto é, com segmento depois de /onboarding. */
const DESTINO_FIXO = /["'`]\/onboarding\/[a-z-]+["'`]/;

describe("as actions do onboarding", () => {
  it("existem actions para vigiar (guarda de vacuidade)", () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(4);
  });

  it("nenhuma manda a pessoa para um passo ESPECÍFICO", () => {
    const comDestinoFixo = ACTIONS.filter((arquivo) => {
      const fonte = readFileSync(resolve(DIR_ACTIONS, arquivo), "utf8");
      // Só o que está em código; comentário citando um caminho é prosa.
      const semComentarios = fonte
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return DESTINO_FIXO.test(semComentarios);
    });

    expect(
      comDestinoFixo,
      "destino fixo numa sequência que muda pula o passo novo em silêncio — " +
        "termine em `/onboarding` e deixe o roteador escolher",
    ).toEqual([]);
  });

  it("e as telas do wizard também não", () => {
    // O mesmo vale para `window.location.href` nos botões de escape: eles
    // levavam para o passo seguinte de então, não para o seguinte de agora.
    const telas = readdirSync(resolve(RAIZ, "app/onboarding"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
      .flatMap((d) =>
        readdirSync(resolve(RAIZ, "app/onboarding", d.name))
          .filter((f) => f.endsWith(".tsx"))
          .map((f) => `${d.name}/${f}`),
      );

    const comDestinoFixo = telas.filter((rel) => {
      const fonte = readFileSync(resolve(RAIZ, "app/onboarding", rel), "utf8");
      const semComentarios = fonte
        .replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return /location\.href\s*=\s*["'`]\/onboarding\/[a-z-]+["'`]/.test(semComentarios);
    });

    expect(comDestinoFixo).toEqual([]);
  });
});
