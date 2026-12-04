import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT_AND_2_AND = join(__dirname, "../e2e");
const CREATION = /\bnewContext\s*\(/;

const PAGE_LOOSE = /\bbrowser\s*\.\s*newPage\s*\(/;

const OF_API = /\brequest\s*\.\s*newContext\s*\(/;
const EXEMPTION = "dispensa-da-espera:";
const RECORD = "esperarARevelacaoNasCargas";

const WINDOW_OF_SEARCH = 6;

type ContextOwn = {

  linha: number;
  nome: string;
  registrado: boolean;
  dispensado: boolean;
};


function nameDoContext(prefix: string): string | null {
  const find = /([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?[^=;]*$/.exec(prefix);
  if (!find) return null;
  return find[1]!;
}

function escapar(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function contextosProprios(source: string): ContextOwn[] {
  const rows = source.split("\n");
  const achados: ContextOwn[] = [];

  rows.forEach((row, index) => {
    const loose = PAGE_LOOSE.test(row);
    if (!loose && (!CREATION.test(row) || OF_API.test(row))) return;
    const name = nameDoContext(row.split(loose ? "newPage(" : "newContext(", 1)[0]!);
    if (name === null) return;

    const window = rows.slice(Math.max(0, index - 1), index + WINDOW_OF_SEARCH + 1).join("\n");
    const record = loose
      ? new RegExp(`${RECORD}\\s*\\(\\s*${escapar(name)}\\s*\\)`)
      : new RegExp(`${escapar(name)}\\s*\\.on\\(\\s*["']page["']\\s*,\\s*${RECORD}\\s*\\)`);
    const dispensadoIn = window.split("\n").find((l) => l.includes(EXEMPTION));
    const reason = dispensadoIn?.split(EXEMPTION)[1]?.trim() ?? "";

    achados.push({
      linha: index + 1,
      nome: name,
      registrado: record.test(window),
      dispensado: reason.length >= 10,
    });
  });

  return achados;
}

function specs(): string[] {
  return readdirSync(ROOT_AND_2_AND, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".spec.ts"));
}

describe("context of the e2e specs awaits revelation (issue #4137)", () => {
  it("the probe sees the creation, registration and dispensation", () => {
    const withRecord = contextosProprios(
      [
        'import { esperarARevelacaoNasCargas, test } from "./helpers/test";',
        "const ctxB = await browser.newContext();",
        'ctxB.on("page", esperarARevelacaoNasCargas);',
        "const pB = await ctxB.newPage();",
      ].join("\n"),
    );
    expect(withRecord).toEqual([{ linha: 2, nome: "ctxB", registrado: true, dispensado: false }]);


    const withoutNothing = contextosProprios("const outro = await browser.newContext();\nawait outro.newPage();\n");
    expect(withoutNothing).toEqual([{ linha: 1, nome: "outro", registrado: false, dispensado: false }]);


    const multiRow = contextosProprios(
      [
        "const contexto = await browser.newContext({",
        '  javaScriptEnabled: true,',
        "});",
        'contexto.on("page", esperarARevelacaoNasCargas);',
      ].join("\n"),
    );
    expect(multiRow[0]).toMatchObject({ linha: 1, nome: "contexto", registrado: true });


    expect(contextosProprios('const anon = await playwright.request.newContext({ baseURL });\n')).toEqual([]);


    expect(contextosProprios("page = await browser.newPage();\nawait page.goto('/app');\n")).toEqual([
      { linha: 1, nome: "page", registrado: false, dispensado: false },
    ]);
    expect(
      contextosProprios("const page = await browser.newPage();\nesperarARevelacaoNasCargas(page);\n")[0],
    ).toMatchObject({ nome: "page", registrado: true });

    expect(contextosProprios("const p = await contexto.newPage();\n")).toEqual([]);


    const dispensado = contextosProprios(
      [
        "// dispensa-da-espera: só faz request de API, nunca abre página.",
        "const anonimo = await browser.newContext();",
      ].join("\n"),
    );
    expect(dispensado).toEqual([{ linha: 2, nome: "anonimo", registrado: false, dispensado: true }]);


    const empty = contextosProprios(
      ["// dispensa-da-espera:", "const anonimo = await browser.newContext();"].join("\n"),
    );
    expect(empty[0]!.dispensado).toBe(false);
  });

  it("No spec creates its own context without registering the wait or declaring dismissal", () => {
    const list = specs();
    expect(list.length).toBeGreaterThan(0);

    const pending: string[] = [];
    for (const file of list) {
      const source = readFileSync(join(ROOT_AND_2_AND, file), "utf8");
      for (const context of contextosProprios(source)) {
        if (context.registrado || context.dispensado) continue;
        pending.push(
          `tests/e2e/${file}:${context.linha} — '${context.nome}' sem \`${context.nome}.on("page", ${RECORD})\` ` +
            `(ou \`${RECORD}(${context.nome})\`, se é \`browser.newPage()\`) ` +
            `e sem \`// ${EXEMPTION} <motivo>\``,
        );
      }
    }

    expect(
      pending,
      "todo contexto próprio é um documento que pode ser lido no meio da revelação do streaming SSR " +
        "(duas cópias do boundary, strict mode): registre a espera nele ou declare a dispensa",
    ).toEqual([]);
  });
});
