import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";

import { arquivosDeCodigo, RAIZ_DO_REPO, caminhoRelativo } from "./varrer-codigo";


export interface SitioDeChaveDinamica {

  readonly arquivo: string;

  readonly linha: number;

  readonly local: string;

  readonly expressao: string;

  readonly chamada: string;

  readonly procedencia: string;

  readonly valores: readonly string[];
}


export interface SitioNaoResolvido {
  readonly local: string;
  readonly expressao: string;
}

export interface VarreduraDeChaves {

  readonly chaves: Map<string, string[]>;

  readonly dinamicos: SitioDeChaveDinamica[];

  readonly naoResolvidos: SitioNaoResolvido[];

  readonly arquivosVarridos: number;
}


export const AREAS_DE_PRODUTO = ["app", "components", "hooks", "lib"] as const;


const DIRECTORY_OF_FIXTURES = "tests/fixtures";

function fileThere(pathLocal: string): boolean {
  return existsSync(pathLocal) && !pathLocal.includes("node_modules");
}

function desembrulhar(expr: ts.Expression): ts.Expression {
  let inValue = expr;
  while (
    ts.isAsExpression(inValue) ||
    ts.isSatisfiesExpression(inValue) ||
    ts.isParenthesizedExpression(inValue) ||
    ts.isTypeAssertionExpression(inValue)
  ) {
    inValue = inValue.expression;
  }
  return inValue;
}

function valuesOf(expr: ts.Expression): string[] | null {
  const inValue = desembrulhar(expr);
  if (ts.isStringLiteral(inValue) || ts.isNoSubstitutionTemplateLiteral(inValue)) return [inValue.text];
  const values: string[] = [];
  const coletar = (n: ts.Expression): number => {
    const sheet = desembrulhar(n);
    if (ts.isStringLiteral(sheet) || ts.isNoSubstitutionTemplateLiteral(sheet)) {
      values.push(sheet.text);
      return 1;
    }
    let achados = 0;
    if (ts.isObjectLiteralExpression(sheet)) {
      for (const p of sheet.properties) {
        if (ts.isPropertyAssignment(p)) achados += coletar(p.initializer);

      }
    } else if (ts.isArrayLiteralExpression(sheet)) {
      for (const el of sheet.elements) achados += coletar(el);
    }
    return achados;
  };
  if (ts.isObjectLiteralExpression(inValue) || ts.isArrayLiteralExpression(inValue)) {
    return coletar(inValue) > 0 ? values : null;
  }
  return null;
}


function pathOfModule(especificador: string, fileOfOrigin: string): string | null {
  let base: string;
  if (especificador.startsWith("@/")) base = path.join(RAIZ_DO_REPO, especificador.slice(2));
  else if (especificador.startsWith("."))
    base = path.resolve(path.dirname(fileOfOrigin), especificador);
  else return null;
  for (const candidate of [
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (fileThere(candidate)) return candidate;
  }
  return null;
}

interface SourceAnalyzed {
  readonly fonte: ts.SourceFile;

  readonly constantes: Map<string, ts.Expression>;

  readonly importados: Map<string, { arquivo: string; exportado: string }>;

  readonly espacosDeNomes: Map<string, string>;
}

function analyze(file: string): SourceAnalyzed {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const constantes = new Map<string, ts.Expression>();
  const imported = new Map<string, { arquivo: string; exportado: string }>();
  const spacesOfNames = new Map<string, string>();

  for (const stmt of source.statements) {
    if (ts.isVariableStatement(stmt) && (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer)
          constantes.set(decl.name.text, decl.initializer);
      }
      continue;
    }

    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      constantes.set("default", stmt.expression);
      continue;
    }
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const destination = pathOfModule(stmt.moduleSpecifier.text, file);
    if (!destination) continue;
    const clause = stmt.importClause;
    if (!clause) continue;
    if (clause.name)
      imported.set(clause.name.text, { arquivo: destination, exportado: "default" });
    const calls = clause.namedBindings;
    if (calls && ts.isNamespaceImport(calls)) {
      spacesOfNames.set(calls.name.text, destination);
    } else if (calls && ts.isNamedImports(calls)) {
      for (const el of calls.elements) {
        imported.set(el.name.text, {
          arquivo: destination,
          exportado: el.propertyName?.text ?? el.name.text,
        });
      }
    }
  }
  return { fonte: source, constantes, importados: imported, espacosDeNomes: spacesOfNames };
}


type CacheOfSources = Map<string, SourceAnalyzed | null>;

function readModule(file: string, cache: CacheOfSources): SourceAnalyzed | null {
  if (cache.has(file)) return cache.get(file) ?? null;
  const analyzed = fileThere(file) ? analyze(file) : null;
  cache.set(file, analyzed);
  return analyzed;
}

interface ValuesResolved {
  readonly valores: string[];
  readonly procedencia: string;
}

const METODOS_OF_ITERATION = new Set(["map", "flatMap", "forEach"]);

function resolveParameterOfIteration(
  inValue: ts.Identifier,
  owner: SourceAnalyzed,
  cache: CacheOfSources,
): ValuesResolved | null {
  for (let n: ts.Node | undefined = inValue.parent; n; n = n.parent) {
    if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n)) continue;
    const parameter = n.parameters[0];
    if (!parameter) return null;
    let origin: "entries" | "values" | null = null;
    if (ts.isIdentifier(parameter.name) && parameter.name.text === inValue.text) {
      origin = "values";
    } else if (
      ts.isArrayBindingPattern(parameter.name) &&
      parameter.name.elements[1] &&
      ts.isBindingElement(parameter.name.elements[1]) &&
      ts.isIdentifier(parameter.name.elements[1].name) &&
      parameter.name.elements[1].name.text === inValue.text
    ) {
      origin = "entries";
    }
    if (!origin) continue;

    const call = n.parent;
    if (!ts.isCallExpression(call) || call.arguments[0] !== n) return null;
    const metodo = call.expression;
    if (!ts.isPropertyAccessExpression(metodo) || !METODOS_OF_ITERATION.has(metodo.name.text)) {
      return null;
    }
    const sourceOfList = desembrulhar(metodo.expression);
    if (!ts.isCallExpression(sourceOfList) || sourceOfList.arguments.length !== 1) return null;
    const constructor = sourceOfList.expression;
    if (
      !ts.isPropertyAccessExpression(constructor) ||
      !ts.isIdentifier(constructor.expression) ||
      constructor.expression.text !== "Object" ||
      constructor.name.text !== origin
    ) {
      return null;
    }
    const target = sourceOfList.arguments[0];
    if (!target) return null;
    const base = baseOfExpression(desembrulhar(target), owner, cache);
    const values = base ? valuesOf(base.inicializador) : null;
    if (!base || !values) return null;
    return { valores: values, procedencia: `${base.procedencia} (Object.${origin}().${metodo.name.text})` };
  }
  return null;
}

function resolves(
  arg: ts.Expression,
  owner: SourceAnalyzed,
  cache: CacheOfSources,
  depth = 0,
): ValuesResolved | null {
  if (depth > 4) return null;
  const inValue = desembrulhar(arg);



  if (ts.isConditionalExpression(inValue)) {
    const yes = resolves(inValue.whenTrue, owner, cache, depth + 1);
    const not = resolves(inValue.whenFalse, owner, cache, depth + 1);
    if (!yes && !not) return null;
    if (!yes) return not;
    if (!not) return yes;
    return {
      valores: [...yes.valores, ...not.valores],
      procedencia: `${yes.procedencia} e ${not.procedencia}`,
    };
  }

  if (ts.isIdentifier(inValue)) {
    const viaTable = resolveParameterOfIteration(inValue, owner, cache);
    if (viaTable) return viaTable;
  }



  if (ts.isPropertyAccessExpression(inValue) || ts.isElementAccessExpression(inValue)) {
    const exactly = accessEstatico(inValue, owner, cache);
    if (exactly) return exactly;
  }

  if (ts.isPropertyAccessExpression(inValue) || ts.isElementAccessExpression(inValue)) {
    const base = baseOfExpression(inValue.expression, owner, cache);
    if (!base) return null;
    const values = valuesOf(base.inicializador);
    if (!values) return null;
    return { valores: values, procedencia: `${base.procedencia} (acesso por índice)` };
  }

  const base = baseOf(inValue, owner, cache);
  if (!base) return null;

  const values = valuesOf(base.inicializador);
  if (!values) return null;
  return { valores: values, procedencia: base.procedencia };
}

function baseOfExpression(
  target: ts.Expression,
  owner: SourceAnalyzed,
  cache: CacheOfSources,
): { inicializador: ts.Expression; procedencia: string } | null {
  if (ts.isIdentifier(target)) return baseOf(target, owner, cache);
  if (ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression)) {
    const mod = owner.espacosDeNomes.get(target.expression.text);
    const moduleRead = mod ? readModule(mod, cache) : null;
    const table = moduleRead?.constantes.get(target.name.text);
    if (moduleRead && table) {
      return {
        inicializador: table,
        procedencia: `const ${target.name.text} em ${caminhoRelativo(mod ?? "")} (importado como ${target.expression.text})`,
      };
    }
  }
  return null;
}


function baseOf(
  inValue: ts.Expression,
  owner: SourceAnalyzed,
  cache?: CacheOfSources,
): { inicializador: ts.Expression; procedencia: string } | null {
  if (!ts.isIdentifier(inValue)) return null;
  const local = owner.constantes.get(inValue.text);
  if (local) return { inicializador: local, procedencia: `const ${inValue.text} no próprio arquivo` };
  const importedLocal = owner.importados.get(inValue.text);
  if (importedLocal && cache) {
    const mod = readModule(importedLocal.arquivo, cache);
    const destination = mod?.constantes.get(importedLocal.exportado);
    if (mod && destination) {
      const where = caminhoRelativo(importedLocal.arquivo);
      const name =
        importedLocal.exportado === "default"
          ? `default de ${where}`
          : `${importedLocal.exportado} em ${where}`;
      return { inicializador: destination, procedencia: `const ${name} (importado como ${inValue.text})` };
    }
  }
  return null;
}


function accessEstatico(
  inValue: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  owner: SourceAnalyzed,
  cache: CacheOfSources,
): ValuesResolved | null {
  const name = ts.isPropertyAccessExpression(inValue)
    ? inValue.name.text
    : ts.isStringLiteral(inValue.argumentExpression) ||
        ts.isNoSubstitutionTemplateLiteral(inValue.argumentExpression)
      ? inValue.argumentExpression.text
      : ts.isIdentifier(inValue.argumentExpression)
        ? null
        : null;
  if (!name) return null;


  const target: ts.Expression = inValue.expression;
  if (ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression)) {
    const mod = owner.espacosDeNomes.get(target.expression.text);
    const moduleRead = mod ? readModule(mod, cache) : null;
    const table = moduleRead?.constantes.get(target.name.text);
    if (moduleRead && table) {
      const sheet = sheetOf(table, name);
      if (sheet)
        return {
          valores: sheet,
          procedencia: `const ${target.name.text} em ${caminhoRelativo(mod ?? "")} (importado como ${target.expression.text})`,
        };
      return null;
    }
  }
  const base = baseOf(target, owner, cache);
  if (!base) return null;
  const sheet = sheetOf(base.inicializador, name);
  if (!sheet) return null;
  return { valores: sheet, procedencia: `${base.procedencia}, campo "${name}"` };
}

function sheetOf(inicializador: ts.Expression, name: string): string[] | null {
  const target = desembrulhar(inicializador);
  if (ts.isObjectLiteralExpression(target)) {
    for (const p of target.properties) {
      if (ts.isPropertyAssignment(p)) {
        const key = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : null;
        if (key === name) return valuesOf(p.initializer);
      }
    }
    return null;
  }
  return null;
}

export function varrerChavesDeI18n(raizes: readonly string[]): VarreduraDeChaves {
  const keys = new Map<string, string[]>();
  const dinamicos: SitioDeChaveDinamica[] = [];
  const notResolved: SitioNaoResolvido[] = [];
  const cache: CacheOfSources = new Map();
  let filesVarridos = 0;

  for (const file of arquivosDeCodigo(raizes)) {
    const rel = caminhoRelativo(file);

    if (rel === "lib/i18n/dicionario.ts") continue;
    const src = readFileSync(file, "utf8");
    if (!/\b(?:t|traduzir|translate|translateText)\(/.test(src)) continue;
    filesVarridos++;
    const owner = analyze(file);
    const records = (text: string, inValue: ts.Node) => {
      const row = owner.fonte.getLineAndCharacterOfPosition(inValue.getStart()).line + 1;
      keys.set(text, [...(keys.get(text) ?? []), `${rel}:${row}`]);
    };

    const visit = (inValue: ts.Node): void => {
      if (ts.isCallExpression(inValue) && inValue.arguments.length > 0) {
        const target = inValue.expression;
        const call = ts.isIdentifier(target)
          ? target.text
          : ts.isPropertyAccessExpression(target)
            ? target.name.text
            : "";
        const arg = inValue.arguments[0];
        if (["t", "traduzir", "translate", "translateText"].includes(call) && arg) {
          const row = owner.fonte.getLineAndCharacterOfPosition(arg.getStart()).line + 1;
          if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
            records(arg.text, arg);
          } else {
            const resolvido = resolves(arg, owner, cache);
            const expression = arg.getText(owner.fonte);
            if (resolvido && resolvido.valores.length > 0) {
              for (const v of resolvido.valores) records(v, arg);
              dinamicos.push({
                arquivo: rel,
                linha: row,
                local: `${rel}:${row}`,
                expressao: expression,
                chamada: call,
                procedencia: resolvido.procedencia,
                valores: [...new Set(resolvido.valores)],
              });
            } else {
              notResolved.push({ local: `${rel}:${row}`, expressao: expression });
            }
          }
        }
      }
      ts.forEachChild(inValue, visit);
    };
    visit(owner.fonte);
  }

  return { chaves: keys, dinamicos, naoResolvidos: notResolved, arquivosVarridos: filesVarridos };
}


export const RAIZ_DAS_FIXTURES = `${DIRECTORY_OF_FIXTURES}/catraca-do-espanhol`;


export interface BuracoDeEspanhol {
  readonly arquivo: string;
  readonly chave: string;

  readonly locais: string[];

  readonly procedencia: string;
}

export function buracosDeEspanhol(
  scan: VarreduraDeChaves,
  hasSpanish: (key: string) => boolean,
): BuracoDeEspanhol[] {
  const buracos = new Map<
    string,
    { arquivo: string; chave: string; locais: string[]; procedencia: string }
  >();
  for (const sitio of scan.dinamicos) {
    for (const key of sitio.valores) {
      if (hasSpanish(key)) continue;
      const id = `${sitio.arquivo}\u0000${key}`;
      const existing = buracos.get(id);
      if (existing) {
        existing.locais.push(sitio.local);
        continue;
      }
      buracos.set(id, {
        arquivo: sitio.arquivo,
        chave: key,
        locais: [sitio.local],
        procedencia: `${sitio.expressao} — ${sitio.procedencia}`,
      });
    }
  }
  return [...buracos.values()].map((b) => ({ ...b, locais: [...b.locais].sort() }));
}
