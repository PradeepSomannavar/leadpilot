import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo, RAIZ_DO_REPO } from "./helpers/varrer-codigo";

const ROTAS_QUE_EXIGEM_CONSENTIMENTO = [
  "app/api/v1/voice/sessions/pair/route.ts",
  "app/api/v1/voice/calls/route.ts",
] as const;

const ROTAS_DE_SAIDA = [
  "app/api/v1/voice/sessions/route.ts",
  "app/api/v1/voice/calls/[id]/route.ts",
  "app/api/v1/voice/calls/[id]/reject/route.ts",
] as const;

function chamaAGuarda(relativo: string): boolean {
  const absoluto = path.join(RAIZ_DO_REPO, relativo);
  let texto: string;
  try {
    texto = readFileSync(absoluto, "utf8");
  } catch {
    return false;
  }
  const fonte = ts.createSourceFile(absoluto, texto, ts.ScriptTarget.Latest, true);
  let achou = false;
  const visitar = (no: ts.Node): void => {
    if (
      ts.isCallExpression(no) &&
      ts.isIdentifier(no.expression) &&
      no.expression.text === "exigirVozLigada"
    ) {
      achou = true;
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return achou;
}

describe("o consentimento de chamada de voz é exigido onde a exposição nasce", () => {
  it("CONTROLE: os arquivos de rota existem — sem isto, tudo abaixo passaria por ausência", () => {
    for (const rota of [...ROTAS_QUE_EXIGEM_CONSENTIMENTO, ...ROTAS_DE_SAIDA]) {
      const existe = (() => {
        try {
          readFileSync(path.join(RAIZ_DO_REPO, rota), "utf8");
          return true;
        } catch {
          return false;
        }
      })();
      expect(existe, `\`${rota}\` sumiu — a lista desta sonda envelheceu`).toBe(true);
    }
  });

  it.each(ROTAS_QUE_EXIGEM_CONSENTIMENTO)("`%s` chama `exigirVozLigada`", (rota) => {
    expect(
      chamaAGuarda(rota),
      "esta rota cria exposição (vincula o segundo aparelho, ou disca por ele) e não consulta " +
        "`org_voice_calls.enabled`. A caixa 'eu li o aviso e aceito o risco' da tela de Segurança " +
        "vira enfeite: dá para pular passando por aqui.",
    ).toBe(true);
  });

  it.each(ROTAS_DE_SAIDA)("`%s` NÃO chama a guarda — a porta de saída não depende do interruptor", (rota) => {
    expect(
      chamaAGuarda(rota),
      "exigir a feature ligada para conseguir SAIR dela é o gate no lugar errado: bastaria a " +
        "flag cair para o aparelho ficar vinculado sem caminho de volta.",
    ).toBe(false);
  });

  it("a guarda não volta a ficar órfã — alguém em `app/` a chama", () => {
    const chamadores = arquivosDeCodigo(["app"]).filter((a) =>
      readFileSync(a, "utf8").includes("exigirVozLigada("),
    );
    expect(
      chamadores.map(caminhoRelativo).sort(),
      "`exigirVozLigada` ficou sem nenhum chamador. Ela nasceu assim — definida uma vez, chamada " +
        "por ninguém — e o interruptor da tela não gateava nada.",
    ).not.toEqual([]);
  });
});
