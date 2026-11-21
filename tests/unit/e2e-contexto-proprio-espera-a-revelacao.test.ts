import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ_E2E = join(__dirname, "../e2e");
const CRIACAO = /\bnewContext\s*\(/;
/** `browser.newPage()`: contexto implícito; o registro é na página, não num `.on("page")`. */
const PAGINA_SOLTA = /\bbrowser\s*\.\s*newPage\s*\(/;
/** `playwright.request.newContext()` devolve APIRequestContext, que não tem evento `page`. */
const DA_API = /\brequest\s*\.\s*newContext\s*\(/;
const DISPENSA = "dispensa-da-espera:";
const REGISTRO = "esperarARevelacaoNasCargas";
/** Uma chamada multi-linha ocupa poucas linhas; o registro cai logo depois dela. */
const JANELA_DE_BUSCA = 6;

type ContextoProprio = {
  /** Linha (1-based) do `newContext(`. */
  linha: number;
  nome: string;
  registrado: boolean;
  dispensado: boolean;
};

/** Nome da variável que recebe o contexto; `null` quando a criação não é atribuída. */
function nomeDoContexto(prefixo: string): string | null {
  const achado = /([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?[^=;]*$/.exec(prefixo);
  if (!achado) return null;
  return achado[1]!;
}

function escapar(nome: string): string {
  return nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function contextosProprios(fonte: string): ContextoProprio[] {
  const linhas = fonte.split("\n");
  const achados: ContextoProprio[] = [];

  linhas.forEach((linha, indice) => {
    const solta = PAGINA_SOLTA.test(linha);
    if (!solta && (!CRIACAO.test(linha) || DA_API.test(linha))) return;
    const nome = nomeDoContexto(linha.split(solta ? "newPage(" : "newContext(", 1)[0]!);
    if (nome === null) return;

    const janela = linhas.slice(Math.max(0, indice - 1), indice + JANELA_DE_BUSCA + 1).join("\n");
    const registro = solta
      ? new RegExp(`${REGISTRO}\\s*\\(\\s*${escapar(nome)}\\s*\\)`)
      : new RegExp(`${escapar(nome)}\\s*\\.on\\(\\s*["']page["']\\s*,\\s*${REGISTRO}\\s*\\)`);
    const dispensadoEm = janela.split("\n").find((l) => l.includes(DISPENSA));
    const motivo = dispensadoEm?.split(DISPENSA)[1]?.trim() ?? "";

    achados.push({
      linha: indice + 1,
      nome,
      registrado: registro.test(janela),
      dispensado: motivo.length >= 10,
    });
  });

  return achados;
}

function specs(): string[] {
  return readdirSync(RAIZ_E2E, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".spec.ts"));
}

describe("contexto próprio das specs e2e espera a revelação (issue #4137)", () => {
  it("a sonda enxerga a criação, o registro e a dispensa", () => {
    const comRegistro = contextosProprios(
      [
        'import { esperarARevelacaoNasCargas, test } from "./helpers/test";',
        "const ctxB = await browser.newContext();",
        'ctxB.on("page", esperarARevelacaoNasCargas);',
        "const pB = await ctxB.newPage();",
      ].join("\n"),
    );
    expect(comRegistro).toEqual([{ linha: 2, nome: "ctxB", registrado: true, dispensado: false }]);

    // Sem o registro e sem dispensa: é o que a varredura tem de reprovar.
    const semNada = contextosProprios("const outro = await browser.newContext();\nawait outro.newPage();\n");
    expect(semNada).toEqual([{ linha: 1, nome: "outro", registrado: false, dispensado: false }]);

    // Multi-linha + registro depois do fecho da chamada.
    const multiLinha = contextosProprios(
      [
        "const contexto = await browser.newContext({",
        '  javaScriptEnabled: true,',
        "});",
        'contexto.on("page", esperarARevelacaoNasCargas);',
      ].join("\n"),
    );
    expect(multiLinha[0]).toMatchObject({ linha: 1, nome: "contexto", registrado: true });

    // APIRequestContext não tem evento `page`: nem entra na conta.
    expect(contextosProprios('const anon = await playwright.request.newContext({ baseURL });\n')).toEqual([]);

    // `browser.newPage()` cria contexto implícito: sem registro na página, reprova.
    expect(contextosProprios("page = await browser.newPage();\nawait page.goto('/app');\n")).toEqual([
      { linha: 1, nome: "page", registrado: false, dispensado: false },
    ]);
    expect(
      contextosProprios("const page = await browser.newPage();\nesperarARevelacaoNasCargas(page);\n")[0],
    ).toMatchObject({ nome: "page", registrado: true });
    // `contexto.newPage()` é página de contexto já coberto: não é criação nova.
    expect(contextosProprios("const p = await contexto.newPage();\n")).toEqual([]);

    // Dispensa com motivo declarado.
    const dispensado = contextosProprios(
      [
        "// dispensa-da-espera: só faz request de API, nunca abre página.",
        "const anonimo = await browser.newContext();",
      ].join("\n"),
    );
    expect(dispensado).toEqual([{ linha: 2, nome: "anonimo", registrado: false, dispensado: true }]);

    // Marcador sem motivo não vale como dispensa.
    const vazia = contextosProprios(
      ["// dispensa-da-espera:", "const anonimo = await browser.newContext();"].join("\n"),
    );
    expect(vazia[0]!.dispensado).toBe(false);
  });

  it("nenhuma spec cria contexto próprio sem registrar a espera nem declarar dispensa", () => {
    const lista = specs();
    expect(lista.length).toBeGreaterThan(0);

    const pendentes: string[] = [];
    for (const arquivo of lista) {
      const fonte = readFileSync(join(RAIZ_E2E, arquivo), "utf8");
      for (const contexto of contextosProprios(fonte)) {
        if (contexto.registrado || contexto.dispensado) continue;
        pendentes.push(
          `tests/e2e/${arquivo}:${contexto.linha} — '${contexto.nome}' sem \`${contexto.nome}.on("page", ${REGISTRO})\` ` +
            `(ou \`${REGISTRO}(${contexto.nome})\`, se é \`browser.newPage()\`) ` +
            `e sem \`// ${DISPENSA} <motivo>\``,
        );
      }
    }

    expect(
      pendentes,
      "todo contexto próprio é um documento que pode ser lido no meio da revelação do streaming SSR " +
        "(duas cópias do boundary, strict mode): registre a espera nele ou declare a dispensa",
    ).toEqual([]);
  });
});
