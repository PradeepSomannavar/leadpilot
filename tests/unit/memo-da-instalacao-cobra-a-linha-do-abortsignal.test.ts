import { readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { ehClienteDeServico, nomesDoClienteAdmin } from "./helpers/cliente-admin";
import { RAIZ_DO_REPO } from "./helpers/varrer-codigo";


const ROW_EXPECTED = ".abortSignal(new AbortController().signal)";


interface Reading {

  readonly tabela: string;

  readonly temOptOut: boolean;
}


interface Sitio {
  readonly chave: string;

  readonly arquivoDaLeitura: string;

  readonly tabela: string;

  readonly arquivoDoMemo: string;

  readonly marcadorDoMemo: string;
}

const SITIOS: Sitio[] = [
  {
    chave: "marca da instalação",
    arquivoDaLeitura: "lib/branding/instalacao.ts",
    tabela: "platform_branding",
    arquivoDoMemo: "lib/branding/instalacao.ts",
    marcadorDoMemo: "expiraEm: Date.now() + TTL_MS",
  },
  {


    chave: "Custom CSS",
    arquivoDaLeitura: "lib/instalacao/config.ts",
    tabela: "platform_config",
    arquivoDoMemo: "lib/branding/css-personalizado.ts",
    marcadorDoMemo: "expiraEm: Date.now() + TTL_MEMO_MS",
  },
  {
    chave: "comportamento da instalação",
    arquivoDaLeitura: "lib/instalacao/comportamento-servidor.ts",
    tabela: "platform_settings",
    arquivoDoMemo: "lib/instalacao/comportamento.ts",
    marcadorDoMemo: "expiraEm: Date.now() + TTL_MS",
  },
  {
    chave: "modo de cadastro",
    arquivoDaLeitura: "lib/auth/politica-de-cadastro.ts",
    tabela: "platform_settings",
    arquivoDoMemo: "lib/auth/politica-de-cadastro.ts",
    marcadorDoMemo: "expiraEm: Date.now() + TTL_MS",
  },
  {
    chave: "credencial do Google Agenda",
    arquivoDaLeitura: "lib/agenda/google/config.ts",
    tabela: "platform_google_oauth",
    arquivoDoMemo: "lib/agenda/google/config.ts",
    marcadorDoMemo: "expiraEm: Date.now() + TTL_MS",
  },
  {
    chave: "app da Meta",
    arquivoDaLeitura: "lib/channels/meta/app.ts",
    tabela: "platform_meta_app",
    arquivoDoMemo: "lib/channels/meta/app.ts",
    marcadorDoMemo: "expiraEm: Date.now() + TTL_MS",
  },
];


interface Step {
  readonly metodo: string;
  readonly chamada: ts.CallExpression;
}

function stepsOfOutToInside(inValue: ts.CallExpression): Step[] {
  const steps: Step[] = [];
  let current: ts.Node = inValue;
  while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
    steps.push({ metodo: current.expression.name.text, chamada: current });
    let receptor: ts.Node = current.expression.expression;
    while (ts.isParenthesizedExpression(receptor) || ts.isAwaitExpression(receptor)) {
      receptor = receptor.expression;
    }
    current = receptor;
  }
  return steps;
}

function isSignalNew(inValue: ts.Expression | undefined): boolean {
  if (inValue === undefined || !ts.isPropertyAccessExpression(inValue)) return false;
  if (inValue.name.text !== "signal") return false;
  const target = inValue.expression;
  return (
    ts.isNewExpression(target) &&
    ts.isIdentifier(target.expression) &&
    target.expression.text === "AbortController"
  );
}

function readingsMemoizadas(source: ts.SourceFile): Reading[] {
  const admins = nomesDoClienteAdmin(source);
  const readings: Reading[] = [];

  const visitar = (inValue: ts.Node): void => {
    if (
      ts.isCallExpression(inValue) &&
      ts.isPropertyAccessExpression(inValue.expression) &&
      inValue.expression.name.text === "maybeSingle" &&
      ehClienteDeServico(inValue.expression, admins)
    ) {
      const ofInside = [...stepsOfOutToInside(inValue)].reverse();
      const doFrom = ofInside[0];
      const doSelect = ofInside[1];
      if (doFrom !== undefined && doSelect !== undefined) {
        if (doFrom.metodo === "from" && doSelect.metodo === "select") {
          const argument = doFrom.chamada.arguments[0];
          readings.push({
            tabela:
              argument !== undefined && ts.isStringLiteral(argument) ? argument.text : "?",
            temOptOut: ofInside.some(
              (step) => step.metodo === "abortSignal" && isSignalNew(step.chamada.arguments[0]),
            ),
          });
        }
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);

  return readings;
}

const sourcesRead = new Map<string, ts.SourceFile>();


function sourceDoFile(relativo: string): ts.SourceFile {
  const known = sourcesRead.get(relativo);
  if (known !== undefined) return known;
  const absoluto = path.join(RAIZ_DO_REPO, relativo);
  const source = ts.createSourceFile(
    absoluto,
    readFileSync(absoluto, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  sourcesRead.set(relativo, source);
  return source;
}


function sourceOfControl(text: string): ts.SourceFile {
  return ts.createSourceFile("controle.ts", text, ts.ScriptTarget.Latest, true);
}

describe("the scanner sees the line — and its absence", () => {
  it("CONTROL: distinguishes with opt-out, without opt-out and with reused signal", () => {


    const readings = readingsMemoizadas(
      sourceOfControl(`
        async function comOptOut() {
          return await createAdminClient()
            .from("platform_branding")
            .select("x")
            .eq("id", 1)
            .abortSignal(new AbortController().signal)
            .maybeSingle();
        }
        async function semOptOut() {
          return await createAdminClient()
            .from("platform_branding")
            .select("x")
            .eq("id", 1)
            .maybeSingle();
        }
        async function comSignalReaproveitado() {
          return await createAdminClient()
            .from("platform_settings")
            .select("x")
            .eq("id", 1)
            .abortSignal(reutilizado.signal)
            .maybeSingle();
        }
      `),
    );

    expect(readings).toHaveLength(3);
    expect(readings.filter((l) => l.temOptOut)).toHaveLength(1);
    expect(readings.find((l) => l.temOptOut)?.tabela).toBe("platform_branding");
    expect(readings.filter((l) => !l.temOptOut).map((l) => l.tabela)).toEqual([
      "platform_branding",
      "platform_settings",
    ]);
  });

  it("CONTROL: do not confuse the `select` of a WRITING with a memoized reading", () => {
    const readings = readingsMemoizadas(
      sourceOfControl(`
        async function semear() {
          const cliente = createAdminClient();
          const consulta = cliente
            .from("platform_branding")
            .update({ app_name: "x" })
            .eq("id", 1);
          return await consulta.select("app_name").maybeSingle();
        }
      `),
    );

    expect(readings).toHaveLength(0);
  });
});

describe("every reading that feeds the installation memo carries the opt-out", () => {
  it.each(SITIOS)("$key — reading $table takes $readfile", (sitio) => {
    const readings = readingsMemoizadas(sourceDoFile(sitio.arquivoDaLeitura));
    const reading = readings.find((l) => l.tabela === sitio.tabela);

    expect(
      reading,
      `nenhuma leitura memoizada de ${sitio.tabela} em ${sitio.arquivoDaLeitura}`,
    ).toBeDefined();
    expect(
      reading?.temOptOut,
      `${sitio.chave}: a leitura de ${sitio.tabela} precisa da linha ${ROW_EXPECTED}`,
    ).toBe(true);
  });

  it.each(SITIOS)("$key — protected memo has TTL or generation", (sitio) => {


    expect(
      readFileSync(path.join(RAIZ_DO_REPO, sitio.arquivoDoMemo), "utf8"),
      `${sitio.arquivoDoMemo} não declara "${sitio.marcadorDoMemo}"`,
    ).toContain(sitio.marcadorDoMemo);
  });

  it("no other memoized reading in the same files was without the line", () => {
    const files = [...new Set(SITIOS.map((s) => s.arquivoDaLeitura))].sort();
    const all = files.flatMap((file) =>
      readingsMemoizadas(sourceDoFile(file)).map((reading) => ({ arquivo: file, leitura: reading })),
    );

    expect(all.length, "a varredura não achou nenhuma leitura memoizada").toBeGreaterThanOrEqual(
      SITIOS.length,
    );
    const withoutRow = all
      .filter(({ leitura: reading }) => !reading.temOptOut)
      .map(({ arquivo: file, leitura: reading }) => `${file} → ${reading.tabela}`);
    expect(withoutRow, `leituras memoizadas sem ${ROW_EXPECTED}`).toEqual([]);
  });
});
