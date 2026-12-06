import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo, RAIZ_DO_REPO } from "./helpers/varrer-codigo";

const ROUTES_THAT_DEMAND_CONSENT = [
  "app/api/v1/voice/sessions/pair/route.ts",
  "app/api/v1/voice/calls/route.ts",
] as const;

const ROUTES_OF_OUTPUT = [
  "app/api/v1/voice/sessions/route.ts",
  "app/api/v1/voice/calls/[id]/route.ts",
  "app/api/v1/voice/calls/[id]/reject/route.ts",
] as const;

function callsStores(relativo: string): boolean {
  const absoluto = path.join(RAIZ_DO_REPO, relativo);
  let text: string;
  try {
    text = readFileSync(absoluto, "utf8");
  } catch {
    return false;
  }
  const source = ts.createSourceFile(absoluto, text, ts.ScriptTarget.Latest, true);
  let found = false;
  const visitar = (inValue: ts.Node): void => {
    if (
      ts.isCallExpression(inValue) &&
      ts.isIdentifier(inValue.expression) &&
      inValue.expression.text === "requireVoiceEnabled"
    ) {
      found = true;
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);
  return found;
}

describe("voice call consent is required where the exposure arises", () => {
  it("CONTROL: route files exist — without this, everything below would be absent", () => {
    for (const route of [...ROUTES_THAT_DEMAND_CONSENT, ...ROUTES_OF_OUTPUT]) {
      const there = (() => {
        try {
          readFileSync(path.join(RAIZ_DO_REPO, route), "utf8");
          return true;
        } catch {
          return false;
        }
      })();
      expect(there, `\`${route}\` sumiu — a lista desta sonda envelheceu`).toBe(true);
    }
  });

  it.each(ROUTES_THAT_DEMAND_CONSENT)("`%s` calls `exigirVozLigada`", (route) => {
    expect(
      callsStores(route),
      "esta rota cria exposição (vincula o segundo aparelho, ou disca por ele) e não consulta " +
        "`org_voice_calls.enabled`. A caixa 'eu li o aviso e aceito o risco' da tela de Segurança " +
        "vira enfeite: dá para pular passando por aqui.",
    ).toBe(true);
  });

  it.each(ROUTES_OF_OUTPUT)("`%s` DOES NOT call the guard — the exit door does not depend on the switch", (route) => {
    expect(
      callsStores(route),
      "exigir a feature ligada para conseguir SAIR dela é o gate no lugar errado: bastaria a " +
        "flag cair para o aparelho ficar vinculado sem caminho de volta.",
    ).toBe(false);
  });

  it("the guard never becomes an orphan again — someone in `app/` calls her", () => {
    const callers = arquivosDeCodigo(["app"]).filter((a) =>
      readFileSync(a, "utf8").includes("requireVoiceEnabled("),
    );
    expect(
      callers.map(caminhoRelativo).sort(),
      "`exigirVozLigada` ficou sem nenhum chamador. Ela nasceu assim — definida uma vez, chamada " +
        "por ninguém — e o interruptor da tela não gateava nada.",
    ).not.toEqual([]);
  });
});
