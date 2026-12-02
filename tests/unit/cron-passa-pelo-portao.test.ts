import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIR_CRON = join(ROOT, "app", "api", "v1", "cron");


const NAME_OF_DECLARATION = "PASSOS_DEPOIS_DO_PORTAO";

const ROUTES_CONHECIDAS = [
  "agenda-google-push",
  "agenda-google-sync",
  "campaign-worker",
  "channel-pause-scheduler",
  "historico-import",
  "proposta-travada",
  "prospecting",
  "webhook-replay",
  "routing-worker",
];

const HELP =
  "Um passo abaixo do portão roda SÓ quando o recurso tem trabalho: em instalação ociosa a rota " +
  "sai antes dele. Declare o passo em PASSOS_DEPOIS_DO_PORTAO (na própria rota) depois de decidir se " +
  "ele pode mesmo ser pulado — ou mova-o para ANTES do portão, onde ele roda sempre.";

interface Step {
  rotulo: string;
  linha: number;
}

interface Reading {

  arquivo: string;
  linhaDoPortao: number;

  declarados: string[] | null;
  passos: Step[];
}

function routesOfCron(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function pathOfRoute(route: string): string {
  return join("app", "api", "v1", "cron", route, "route.ts");
}

const colapsar = (text: string): string => text.replace(/\s+/g, " ").trim();


function textDoBond(name: ts.BindingName, arq: ts.SourceFile): string {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isObjectBindingPattern(name)) {
    const parts = name.elements.map((e) =>
      e.propertyName ? e.propertyName.getText(arq) : textDoBond(e.name, arq),
    );
    return `{${parts.join(", ")}}`;
  }
  const parts = name.elements
    .filter((e): e is ts.BindingElement => !ts.isOmittedExpression(e))
    .map((e) => textDoBond(e.name, arq));
  return `[${parts.join(", ")}]`;
}

function textDoTarget(expr: ts.Expression | ts.VariableDeclarationList, arq: ts.SourceFile): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return `${textDoTarget(expr.expression, arq)}.${expr.name.text}`;
  if (ts.isAwaitExpression(expr)) return `await ${textDoTarget(expr.expression, arq)}`;
  if (ts.isCallExpression(expr)) return `${textDoTarget(expr.expression, arq)}(...)`;
  if (ts.isVariableDeclarationList(expr))
    return expr.declarations.map((d) => textDoBond(d.name, arq)).join(", ");
  return colapsar(expr.getText(arq));
}

function labelStep(inValue: ts.Statement, arq: ts.SourceFile): string {
  if (ts.isVariableStatement(inValue)) {
    const prefix = (inValue.declarationList.flags & ts.NodeFlags.Const) !== 0 ? "const" : "let";
    const names = inValue.declarationList.declarations.map((d) => textDoBond(d.name, arq)).join(", ");
    return `${prefix} ${names}`;
  }
  if (ts.isIfStatement(inValue)) return `if (${colapsar(inValue.expression.getText(arq))})`;
  if (ts.isForOfStatement(inValue))
    return `for (${textDoTarget(inValue.initializer, arq)} of ${textDoTarget(inValue.expression, arq)})`;
  if (ts.isForStatement(inValue)) return "for";
  if (ts.isTryStatement(inValue)) return "try";
  if (ts.isReturnStatement(inValue)) return "return";
  if (ts.isFunctionDeclaration(inValue)) return `function ${inValue.name ? inValue.name.text : "anônima"}`;
  if (ts.isExpressionStatement(inValue)) return `expr ${textDoTarget(inValue.expression, arq)}`;
  return `(${ts.SyntaxKind[inValue.kind]})`;
}

const isCallPortao = (expr: ts.Expression): boolean =>
  ts.isAwaitExpression(expr) &&
  ts.isCallExpression(expr.expression) &&
  ts.isIdentifier(expr.expression.expression) &&
  expr.expression.expression.text === "recursoOcioso";

function rowOf(inValue: ts.Node, arq: ts.SourceFile): number {
  return arq.getLineAndCharacterOfPosition(inValue.getStart(arq)).line + 1;
}


function howArrayLiteral(expr: ts.Expression): ts.ArrayLiteralExpression | null {
  if (ts.isArrayLiteralExpression(expr)) return expr;
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isParenthesizedExpression(expr)) {
    return howArrayLiteral(expr.expression);
  }
  return null;
}


function declarationOfRoute(arq: ts.SourceFile): string[] | null {
  for (const inValue of arq.statements) {
    if (!ts.isVariableStatement(inValue)) continue;
    for (const d of inValue.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.name.text !== NAME_OF_DECLARATION) continue;
      const start = d.initializer ? howArrayLiteral(d.initializer) : null;
      if (!start) {
        throw new Error(`${NAME_OF_DECLARATION} precisa ser um array de strings literais.`);
      }
      return start.elements.map((e) => {
        if (!ts.isStringLiteral(e)) {
          throw new Error(`Cada passo de ${NAME_OF_DECLARATION} precisa ser uma string literal.`);
        }
        return e.text;
      });
    }
  }
  return null;
}

export function lerPortao(source: string, file: string): Reading | null {
  const arq = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);

  let portao: ts.IfStatement | undefined;
  const search = (inValue: ts.Node): void => {
    if (portao) return;
    if (ts.isIfStatement(inValue) && isCallPortao(inValue.expression)) portao = inValue;
    ts.forEachChild(inValue, search);
  };
  search(arq);
  if (!portao) return null;

  let functionValue: ts.Node | undefined = portao.parent;
  while (functionValue && !ts.isFunctionDeclaration(functionValue)) functionValue = functionValue.parent;
  if (!functionValue || !functionValue.body) {
    throw new Error(`${file}: o portão não está dentro de um corpo de função — a cerca não sabe ler esta rota.`);
  }

  const body = functionValue.body.statements;
  const after = body.slice(body.indexOf(portao) + 1);

  return {
    arquivo: file,
    linhaDoPortao: rowOf(portao, arq),
    declarados: declarationOfRoute(arq),
    passos: after.map((inValue) => ({ rotulo: labelStep(inValue, arq), linha: rowOf(inValue, arq) })),
  };
}

export function divergencias({ arquivo: file, linhaDoPortao: rowPortao, declarados: declared, passos: steps }: Reading): string[] {
  if (declared === null) {
    return [
      `${file}:${rowPortao}: a rota sai pelo portão do piso ocioso e não declara ` +
        `${NAME_OF_DECLARATION} — os passos abaixo dele (${steps.map((p) => p.rotulo).join(", ")}) ` +
        `não têm dono e somem em instalação ociosa.`,
    ];
  }


  const messages: string[] = [];
  const total = Math.max(declared.length, steps.length);
  for (let i = 0; i < total; i++) {
    const step = steps[i];
    const declaredLocal = declared[i];
    if (step && declaredLocal === undefined) {
      messages.push(
        `${file}:${step.linha}: passo "${step.rotulo}" abaixo do portão (linha ${rowPortao}) ` +
          `NÃO está em ${NAME_OF_DECLARATION}[${i}] — em instalação ociosa a rota sai antes dele.`,
      );
    } else if (step && declaredLocal !== undefined && step.rotulo !== declaredLocal) {
      messages.push(
        `${file}:${step.linha}: o passo ${i + 1} abaixo do portão é "${step.rotulo}", ` +
          `mas ${NAME_OF_DECLARATION}[${i}] diz ${JSON.stringify(declaredLocal)} — a declaração envelheceu.`,
      );
    } else if (!step && declaredLocal !== undefined) {
      messages.push(
        `${file}: ${NAME_OF_DECLARATION}[${i}] declara ${JSON.stringify(declaredLocal)}, e o arquivo ` +
          `só tem ${steps.length} passo(s) abaixo do portão — a declaração envelheceu.`,
      );
    }
  }
  return messages;
}

function readOfRoute(route: string): Reading | null {
  const file = pathOfRoute(route);
  return lerPortao(readFileSync(join(ROOT, file), "utf8"), file);
}

describe("idle floor gate × step below it (#3773)", () => {
  it("the instrument sees the routes and declarations (positive control)", () => {
    const routes = routesOfCron();
    expect(routes.length).toBeGreaterThan(20);
    const withPortao = routes.filter((route) => readOfRoute(route) !== null);
    expect(withPortao).toEqual(expect.arrayContaining(ROUTES_CONHECIDAS));
    for (const route of withPortao) {
      const reading = readOfRoute(route);
      expect(reading?.declarados, `${pathOfRoute(route)} não declara ${NAME_OF_DECLARATION}`).not.toBeNull();
      expect((reading?.declarados ?? []).length, `${pathOfRoute(route)} declara uma lista vazia`).toBeGreaterThan(0);
    }
  });

  it.each(routesOfCron())("%s: every step below the gate is declared", (route) => {
    const reading = readOfRoute(route);

    if (reading === null) return;
    expect(divergencias(reading), HELP).toEqual([]);
  });

  describe("the instrument accuses (negative control, in synthetic route)", () => {
    const ROUTE = `
      import { ok } from "@/lib/api/wrappers";
      import { recursoOcioso } from "@/lib/cron/piso-ocioso";

      const PASSOS_DEPOIS_DO_PORTAO = ["const db", "const {data, error}", "if (error)", "return"];
      void PASSOS_DEPOIS_DO_PORTAO;

      async function handle() {
        if (await recursoOcioso("campanhas")) return ok({ pulado: "recurso_ocioso" });
        const db = createAdminClient();
        const { data, error } = await ler(db);
        if (error) return ok({ erro: true });
        return ok(data);
      }
    `;

    it("does not indicate anything when the declaration matches the file", () => {
      const reading = lerPortao(ROUTE, "rota-sintetica.ts");
      expect(reading).not.toBeNull();
      expect(divergencias(reading!)).toEqual([]);
    });

    it("accuses the new step that no one declared, pointing to file and line", () => {
      const withStepNew = ROUTE.replace("        return ok(data);", "        await auditar(data);\n        return ok(data);");
      const reading = lerPortao(withStepNew, "rota-sintetica.ts");
      const messages = divergencias(reading!);


      expect(messages.length).toBeGreaterThan(0);
      expect(messages[0]).toMatch(/^rota-sintetica\.ts:\d+: o passo 4 abaixo do portão é "expr await auditar\(\.\.\.\)"/);
      expect(messages.join("\n")).toContain("NÃO está em PASSOS_DEPOIS_DO_PORTAO[4]");
    });

    it("accuses the statement out of order — the changed step also disappears", () => {
      const exchanged = ROUTE.replace(
        '["const db", "const {data, error}", "if (error)", "return"]',
        '["const {data, error}", "const db", "if (error)", "return"]',
      );
      const messages = divergencias(lerPortao(exchanged, "rota-sintetica.ts")!);
      expect(messages.length).toBeGreaterThan(0);
      expect(messages[0]).toMatch(/^rota-sintetica\.ts:\d+: o passo 1 abaixo do portão é "const db"/);
    });

    it("accuses the route that has the gate and declares nothing", () => {
      const withoutDeclaration = ROUTE.replace(/const PASSOS_DEPOIS_DO_PORTAO = \[[\s\S]*?\]\;\n\s*void PASSOS_DEPOIS_DO_PORTAO;\n/, "");
      const messages = divergencias(lerPortao(withoutDeclaration, "rota-sintetica.ts")!);
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain(`não declara ${NAME_OF_DECLARATION}`);
    });

    it("only the top level is declared — step INSIDE existing block does not enter (known limit)", () => {
      const withStepInsideDoLoop = `
        import { recursoOcioso } from "@/lib/cron/piso-ocioso";
        const PASSOS_DEPOIS_DO_PORTAO = ["for (l of linhas)", "return"];
        async function handle() {
          if (await recursoOcioso("historico")) return ok({ pulado: "recurso_ocioso" });
          for (const l of linhas) {
            await fecharAviso(l);
          }
          return ok({});
        }
      `;
      const reading = lerPortao(withStepInsideDoLoop, "rota-sintetica.ts")!;
      expect(reading.passos.map((p) => p.rotulo)).toEqual(["for (l of linhas)", "return"]);
      expect(divergencias(reading)).toEqual([]);
    });
  });
});
