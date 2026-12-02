import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { RAIZ_DO_REPO } from "./varrer-codigo";

export function raizDaCadeia(inValue: ts.Expression): string | null {
  let current: ts.Node = inValue;
  while (true) {
    if (ts.isIdentifier(current)) return current.text;
    if (ts.isCallExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isPropertyAccessExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isAwaitExpression(current) || ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    return null;
  }
}

export function caminhoDaCadeia(inValue: ts.Expression): string | null {
  const parts: string[] = [];
  let current: ts.Node = inValue;
  for (;;) {
    if (ts.isIdentifier(current)) {
      parts.push(current.text);
      return parts.reverse().join(".");
    }
    if (ts.isPropertyAccessExpression(current)) {
      parts.push(current.name.text);
      current = current.expression;
      continue;
    }
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    return null;
  }
}

export function nomesDoClienteAdmin(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visitar = (inValue: ts.Node): void => {
    if (ts.isVariableDeclaration(inValue) && inValue.initializer && ts.isIdentifier(inValue.name)) {
      let init: ts.Node = inValue.initializer;
      if (ts.isAwaitExpression(init)) init = init.expression;
      if (
        ts.isCallExpression(init) &&
        ts.isIdentifier(init.expression) &&
        init.expression.text === "createAdminClient"
      ) {
        names.add(inValue.name.text);
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);
  return names;
}


const MODULE_OF_FACTORY = "supabase/admin";
const NAME_EXPORTED_OF_FACTORY = "createAdminClient";

function nameLocalOfFactory(source: ts.SourceFile): string | null {
  let local: string | null = null;
  for (const decl of source.statements) {
    if (!ts.isImportDeclaration(decl) || !ts.isStringLiteral(decl.moduleSpecifier)) continue;
    if (!decl.moduleSpecifier.text.endsWith(MODULE_OF_FACTORY)) continue;
    const calls = decl.importClause?.namedBindings;
    if (calls === undefined || !ts.isNamedImports(calls)) continue;
    for (const element of calls.elements) {
      const exported = element.propertyName?.text ?? element.name.text;
      if (exported === NAME_EXPORTED_OF_FACTORY) local = element.name.text;
    }
  }
  return local;
}


interface DeclarationOfInterface {
  readonly membros: ts.NodeArray<ts.TypeElement>;
  readonly estende: readonly string[];
}


interface FunctionLocal {
  readonly no: ts.Node;
  readonly nome: string;
  readonly parametros: ts.NodeArray<ts.ParameterDeclaration>;
  readonly exportada: boolean;
}

interface ScopeOfTypes {

  readonly arquivo: string | null;

  readonly fabrica: string | null;
  readonly aliases: ReadonlyMap<string, ts.TypeNode>;
  readonly interfaces: ReadonlyMap<string, DeclarationOfInterface>;
  readonly importados: ReadonlyMap<string, { readonly modulo: string; readonly exportado: string }>;
  readonly funcoes: readonly FunctionLocal[];
}


function nameDeclared(inValue: ts.Node): string | null {
  if (ts.isFunctionDeclaration(inValue) && inValue.name !== undefined) return inValue.name.text;
  if (ts.isFunctionExpression(inValue) || ts.isArrowFunction(inValue)) {
    const pai: ts.Node | undefined = inValue.parent;
    if (pai !== undefined && ts.isVariableDeclaration(pai) && ts.isIdentifier(pai.name)) {
      return pai.name.text;
    }
  }
  return null;
}


function isExported(inValue: ts.Node): boolean {
  let target: ts.Node | undefined = inValue;
  if (ts.isFunctionExpression(inValue) || ts.isArrowFunction(inValue)) target = inValue.parent;

  if (target !== undefined && ts.isVariableDeclaration(target)) target = target.parent.parent;
  if (target === undefined || !ts.canHaveModifiers(target)) return false;
  const modificadores = ts.getModifiers(target);
  return modificadores?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
}

export function ehFuncaoExportadaOuEscapada(
  name: string,
  inValue: ts.Node,
  source: ts.SourceFile,
): boolean {
  if (isExported(inValue)) return true;

  for (const decl of source.statements) {
    if (ts.isExportDeclaration(decl)) {
      const calls = decl.exportClause;
      if (calls !== undefined && ts.isNamedExports(calls)) {
        for (const elem of calls.elements) {
          const exported = elem.propertyName?.text ?? elem.name.text;
          if (exported === name) return true;
        }
      }
    }
    if (ts.isExportAssignment(decl)) {
      if (ts.isIdentifier(decl.expression) && decl.expression.text === name) {
        return true;
      }
    }
  }

  let escaped = false;
  const visitar = (n: ts.Node): void => {
    if (escaped) return;
    if (ts.isIdentifier(n) && n.text === name) {
      if (ts.isFunctionDeclaration(n.parent) && n.parent.name === n) return;
      if (ts.isVariableDeclaration(n.parent) && n.parent.name === n) return;
      if (ts.isFunctionExpression(n.parent) && n.parent.name === n) return;

      let p: ts.Node = n.parent;
      while (ts.isParenthesizedExpression(p)) p = p.parent;
      if (ts.isCallExpression(p) && p.expression === n) return;

      escaped = true;
      return;
    }
    ts.forEachChild(n, visitar);
  };
  visitar(source);
  return escaped;
}

export function escopoDeTipos(source: ts.SourceFile): ScopeOfTypes {
  const aliases = new Map<string, ts.TypeNode>();
  const interfaces = new Map<string, DeclarationOfInterface>();
  const imported = new Map<string, { modulo: string; exportado: string }>();
  const functions: FunctionLocal[] = [];

  const visitar = (inValue: ts.Node): void => {
    if (ts.isTypeAliasDeclaration(inValue)) aliases.set(inValue.name.text, inValue.type);
    if (ts.isInterfaceDeclaration(inValue)) {
      const estende: string[] = [];
      for (const clause of inValue.heritageClauses ?? []) {


        for (const base of clause.types) {
          if (ts.isIdentifier(base.expression)) estende.push(base.expression.text);
        }
      }
      interfaces.set(inValue.name.text, { membros: inValue.members, estende });
    }
    const name = nameDeclared(inValue);
    if (name !== null && ts.isFunctionLike(inValue)) {
      functions.push({
        no: inValue,
        nome: name,
        parametros: inValue.parameters,
        exportada: ehFuncaoExportadaOuEscapada(name, inValue, source),
      });
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);

  for (const decl of source.statements) {
    if (!ts.isImportDeclaration(decl) || !ts.isStringLiteral(decl.moduleSpecifier)) continue;
    const calls = decl.importClause?.namedBindings;
    if (calls === undefined || !ts.isNamedImports(calls)) continue;
    for (const element of calls.elements) {
      imported.set(element.name.text, {
        modulo: decl.moduleSpecifier.text,
        exportado: element.propertyName?.text ?? element.name.text,
      });
    }
  }

  return {
    arquivo: path.isAbsolute(source.fileName) ? source.fileName : null,
    fabrica: nameLocalOfFactory(source),
    aliases,
    interfaces,
    importados: imported,
    funcoes: functions,
  };
}


const EXTENSIONS_OF_MODULE = [".ts", ".tsx", "/index.ts", "/index.tsx"] as const;

const scopesRead = new Map<string, ScopeOfTypes | null>();

function scopeOfModule(module: string, ofWhere: string | null): ScopeOfTypes | null {
  const withoutAlias = module.startsWith("@/") ? path.join(RAIZ_DO_REPO, module.slice(2)) : null;
  const base =
    withoutAlias ?? (module.startsWith(".") && ofWhere !== null ? path.resolve(path.dirname(ofWhere), module) : null);
  if (base === null) return null;

  const inCache = scopesRead.get(base);
  if (inCache !== undefined) return inCache;

  let scope: ScopeOfTypes | null = null;
  for (const extension of EXTENSIONS_OF_MODULE) {
    const candidate = base + extension;
    try {

      const text = readFileSync(candidate, "utf8");
      scope = escopoDeTipos(ts.createSourceFile(candidate, text, ts.ScriptTarget.Latest, true));
      break;
    } catch {
      scope = null;
    }
  }
  scopesRead.set(base, scope);
  return scope;
}

function isTypeOfCustomerAdmin(
  type: ts.TypeNode,
  scope: ScopeOfTypes,
  seen: ReadonlySet<string> = new Set(),
): boolean {
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return false;
  return isNameOfCustomerAdmin(type.typeName.text, type, scope, seen);
}


function isNameOfCustomerAdmin(
  name: string,
  referencia: ts.TypeReferenceNode,
  scope: ScopeOfTypes,
  seen: ReadonlySet<string>,
): boolean {
  if (name === "ReturnType") {
    const args = referencia.typeArguments;
    if (args === undefined || args.length !== 1 || scope.fabrica === null) return false;
    const unique = args[0];
    return (
      unique !== undefined &&
      ts.isTypeQueryNode(unique) &&
      ts.isIdentifier(unique.exprName) &&
      unique.exprName.text === scope.fabrica
    );
  }
  const key = `${scope.arquivo ?? ""}#${name}`;
  if (seen.has(key)) return false;
  const nextLocal = new Set([...seen, key]);

  const alias = scope.aliases.get(name);
  if (alias !== undefined) return isTypeOfCustomerAdmin(alias, scope, nextLocal);


  const destination = scope.importados.get(name);
  if (destination === undefined) return false;
  const ofLa = scopeOfModule(destination.modulo, scope.arquivo);
  if (ofLa === null) return false;
  const aliasOfLa = ofLa.aliases.get(destination.exportado);
  if (aliasOfLa === undefined) return false;
  return isTypeOfCustomerAdmin(aliasOfLa, ofLa, nextLocal);
}

function propertiesOfCustomerAdmin(
  type: ts.TypeNode,
  scope: ScopeOfTypes,
  seen: ReadonlySet<string> = new Set(),
): Set<string> {
  if (ts.isTypeLiteralNode(type)) return membersOfCustomerAdmin(type.members, scope, seen);
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    return propertiesOfNameOfInterface(type.typeName.text, scope, seen);
  }
  return new Set();
}


function propertiesOfNameOfInterface(
  name: string,
  scope: ScopeOfTypes,
  seen: ReadonlySet<string>,
): Set<string> {
  const key = `${scope.arquivo ?? ""}#${name}`;
  if (seen.has(key)) return new Set();
  const nextLocal = new Set([...seen, key]);

  const local = scope.interfaces.get(name);
  if (local !== undefined) return membersHerdadosOfInterface(local, scope, nextLocal);

  const alias = scope.aliases.get(name);
  if (alias !== undefined) return propertiesOfCustomerAdmin(alias, scope, nextLocal);


  const destination = scope.importados.get(name);
  if (destination === undefined) return new Set();
  const ofLa = scopeOfModule(destination.modulo, scope.arquivo);
  if (ofLa === null) return new Set();
  const interfaceOfLa = ofLa.interfaces.get(destination.exportado);
  if (interfaceOfLa !== undefined) return membersHerdadosOfInterface(interfaceOfLa, ofLa, nextLocal);
  const aliasOfLa = ofLa.aliases.get(destination.exportado);
  if (aliasOfLa !== undefined) return propertiesOfCustomerAdmin(aliasOfLa, ofLa, nextLocal);
  return new Set();
}


function membersOfCustomerAdmin(
  members: ts.NodeArray<ts.TypeElement>,
  scope: ScopeOfTypes,
  seen: ReadonlySet<string>,
): Set<string> {
  const names = new Set<string>();
  for (const member of members) {
    if (
      ts.isPropertySignature(member) &&
      member.type !== undefined &&
      ts.isIdentifier(member.name) &&
      isTypeOfCustomerAdmin(member.type, scope, seen)
    ) {
      names.add(member.name.text);
    }
  }
  return names;
}


function membersHerdadosOfInterface(
  declaration: DeclarationOfInterface,
  scope: ScopeOfTypes,
  seen: ReadonlySet<string>,
): Set<string> {
  const names = membersOfCustomerAdmin(declaration.membros, scope, seen);
  for (const base of declaration.estende) {
    for (const name of propertiesOfNameOfInterface(base, scope, seen)) names.add(name);
  }
  return names;
}

export function caminhosDoClienteAdmin(source: ts.SourceFile): Set<string> {
  const scope = escopoDeTipos(source);
  const paths = new Set<string>();

  const visitar = (inValue: ts.Node): void => {
    if (ts.isParameter(inValue) && inValue.type !== undefined) {
      if (ts.isIdentifier(inValue.name)) {
        if (isTypeOfCustomerAdmin(inValue.type, scope)) {
          paths.add(inValue.name.text);
        } else {
          for (const property of propertiesOfCustomerAdmin(inValue.type, scope)) {
            paths.add(`${inValue.name.text}.${property}`);
          }
        }
      } else if (ts.isObjectBindingPattern(inValue.name)) {
        const admins = propertiesOfCustomerAdmin(inValue.type, scope);
        for (const element of inValue.name.elements) {
          const origin = element.propertyName ?? element.name;
          if (
            ts.isIdentifier(origin) &&
            admins.has(origin.text) &&
            ts.isIdentifier(element.name)
          ) {
            paths.add(element.name.text);
          }
        }
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);


  for (const name of namesProvadosByCall(source, scope, paths)) paths.add(name);

  return paths;
}

function namesProvadosByCall(
  source: ts.SourceFile,
  scope: ScopeOfTypes,
  paths: ReadonlySet<string>,
): Set<string> {
  const admins = nomesDoClienteAdmin(source);
  const candidates = new Set<string>();

  for (const functionValue of scope.funcoes) {
    if (functionValue.exportada) continue;
    for (const parameter of functionValue.parametros) {
      if (parameter.type !== undefined || !ts.isIdentifier(parameter.name)) continue;
      const name = parameter.name.text;
      if (candidates.has(name)) continue;
      if (parameterReceivesAdmin(parameter, name, source, scope, admins, paths, new Set())) {
        candidates.add(name);
      }
    }
  }

  const provados = new Set<string>();
  for (const name of candidates) {
    if (allFunctionsProvam(name, source, scope, admins, paths)) provados.add(name);
  }
  return provados;
}

function callCallsIsFunction(call: ts.CallExpression, fnIn: ts.Node, source: ts.SourceFile): boolean {
  if (!ts.isIdentifier(call.expression)) return false;
  const decl = declaracaoDoIdentificador(call.expression, source);
  if (!decl) return false;
  if (decl === fnIn) return true;
  if (ts.isVariableDeclaration(decl)) {
    let init: ts.Node | undefined = decl.initializer;
    while (init && (ts.isParenthesizedExpression(init) || ts.isAwaitExpression(init))) {
      init = init.expression;
    }
    if (init === fnIn) return true;
  }
  return false;
}

function callsFunction(source: ts.SourceFile, fn: FunctionLocal): ts.CallExpression[] {
  const callsLocal: ts.CallExpression[] = [];
  const visitar = (inValue: ts.Node, inside: boolean): void => {
    if (!inside && ts.isCallExpression(inValue) && ts.isIdentifier(inValue.expression) && inValue.expression.text === fn.nome) {
      if (callCallsIsFunction(inValue, fn.no, source)) {
        callsLocal.push(inValue);
      }
    }
    const insideNow = inside || inValue === fn.no;
    ts.forEachChild(inValue, (child) => visitar(child, insideNow));
  };
  visitar(source, false);
  return callsLocal;
}

function parameterReceivesAdmin(
  inValue: ts.Node,
  name: string,
  source: ts.SourceFile,
  scope: ScopeOfTypes,
  admins: ReadonlySet<string>,
  paths: ReadonlySet<string>,
  seen: ReadonlySet<string>,
): boolean {
  const fnNode = functionThatContem(inValue);
  if (fnNode === null) return false;
  const functionValue = scope.funcoes.find((f) => f.no === fnNode);
  if (functionValue === undefined || functionValue.exportada) return false;

  const index = functionValue.parametros.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === name);
  if (index < 0) return false;
  const parameter = functionValue.parametros[index];
  if (parameter === undefined) return false;

  if (parameter.type !== undefined) return isTypeOfCustomerAdmin(parameter.type, scope, seen);

  const key = `${source.fileName}#${fnNode.pos}#${name}`;
  if (seen.has(key)) return false;
  const callsLocal = callsFunction(source, functionValue);
  if (callsLocal.length === 0) return false;
  const nextLocal = new Set([...seen, key]);



  const functionsHomonimas = scope.funcoes.filter((f) => f.nome === functionValue.nome).length > 1;

  return callsLocal.every((call) => {

    if (call.arguments.some(ts.isSpreadElement)) return false;
    const arg = call.arguments[index];
    if (arg === undefined) {
      if (functionsHomonimas) return false;
      return (
        parameter.initializer !== undefined &&
        argumentDeliveryAdmin(parameter.initializer, source, scope, admins, paths, nextLocal)
      );
    }
    return argumentDeliveryAdmin(arg, source, scope, admins, paths, nextLocal);
  });
}


function argumentDeliveryAdmin(
  argument: ts.Expression | undefined,
  source: ts.SourceFile,
  scope: ScopeOfTypes,
  admins: ReadonlySet<string>,
  paths: ReadonlySet<string>,
  seen: ReadonlySet<string>,
): boolean {
  if (argument === undefined) return false;

  if (ts.isIdentifier(argument)) {
    const decl = declaracaoDoIdentificador(argument, source);
    if (decl !== null && !ts.isParameter(decl)) return isDeclarationAdmin(decl, argument, source, scope, paths);
  } else if (ehReceptorAdmin(argument, source, scope, paths)) {
    return true;
  }
  const pathLocal = caminhoDaCadeia(argument);
  if (pathLocal === null) return false;
  if (paths.has(pathLocal)) return true;


  return !pathLocal.includes(".") && parameterReceivesAdmin(argument, pathLocal, source, scope, admins, paths, seen);
}


function allFunctionsProvam(
  name: string,
  source: ts.SourceFile,
  scope: ScopeOfTypes,
  admins: ReadonlySet<string>,
  paths: ReadonlySet<string>,
): boolean {
  const parameterWithName = (functionValue: FunctionLocal): ts.ParameterDeclaration | undefined =>
    functionValue.parametros.find((p) => ts.isIdentifier(p.name) && p.name.text === name);

  let declarantes = 0;
  for (const functionValue of scope.funcoes) {
    const parameter = parameterWithName(functionValue);
    if (parameter === undefined) continue;
    declarantes++;
    if (functionValue.exportada) return false;
    if (parameter.type !== undefined) {
      if (!isTypeOfCustomerAdmin(parameter.type, scope)) return false;
      continue;
    }
    if (!parameterReceivesAdmin(parameter, name, source, scope, admins, paths, new Set())) return false;
  }
  return declarantes > 0;
}

export function ehClienteDeServico(root: ts.Expression, admins: ReadonlySet<string>): boolean {
  const name = raizDaCadeia(root);
  if (name === null) return false;
  return name === "createAdminClient" || admins.has(name);
}


export interface PassoDaCadeia {
  readonly metodo: string;
  readonly chamada: ts.CallExpression;
}

export function passosDaCadeia(call: ts.CallExpression): PassoDaCadeia[] {
  const steps: PassoDaCadeia[] = [];
  let current: ts.Node = call;
  for (;;) {
    const access = current.parent;
    if (access === undefined || !ts.isPropertyAccessExpression(access) || access.expression !== current) {
      break;
    }
    const next = access.parent;
    if (next === undefined || !ts.isCallExpression(next) || next.expression !== access) {
      break;
    }
    steps.push({ metodo: access.name.text, chamada: next });
    current = next;
  }
  return steps;
}

function functionThatContem(inValue: ts.Node): ts.Node | null {
  let current: ts.Node | undefined = inValue.parent;
  while (current !== undefined) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isConstructorDeclaration(current)
    ) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

export function declaracaoDoIdentificador(
  id: ts.Identifier,
  source: ts.SourceFile,
): ts.Declaration | null {
  const name = id.text;
  let current: ts.Node | undefined = id.parent;

  while (current !== undefined) {
    if (ts.isBlock(current) || ts.isSourceFile(current)) {
      for (const stmt of current.statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (decl.name === id) continue;
            if (ts.isIdentifier(decl.name) && decl.name.text === name) {


              return decl;
            }
            if (ts.isObjectBindingPattern(decl.name)) {
              for (const elem of decl.name.elements) {
                if (elem.name === id) continue;
                if (ts.isIdentifier(elem.name) && elem.name.text === name) {
                  return elem;
                }
              }
            }
          }
        }
        if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.name.text === name) {
          if (stmt.name !== id) return stmt;
        }
      }
    }

    if (
      ts.isFunctionDeclaration(current) ||
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isConstructorDeclaration(current)
    ) {
      for (const param of current.parameters) {
        if (param.name === id) continue;
        if (ts.isIdentifier(param.name) && param.name.text === name) {
          return param;
        }
        if (ts.isObjectBindingPattern(param.name)) {
          for (const elem of param.name.elements) {
            if (elem.name === id) continue;
            if (ts.isIdentifier(elem.name) && elem.name.text === name) {
              return elem;
            }
          }
        }
      }
    }

    if (ts.isCatchClause(current) && current.variableDeclaration) {
      if (
        current.variableDeclaration.name !== id &&
        ts.isIdentifier(current.variableDeclaration.name) &&
        current.variableDeclaration.name.text === name
      ) {
        return current.variableDeclaration;
      }
    }

    if (ts.isForStatement(current) || ts.isForOfStatement(current) || ts.isForInStatement(current)) {
      if (current.initializer && ts.isVariableDeclarationList(current.initializer)) {
        for (const decl of current.initializer.declarations) {
          if (decl.name === id) continue;
          if (ts.isIdentifier(decl.name) && decl.name.text === name) {
            return decl;
          }
        }
      }
    }

    current = current.parent;
  }

  return null;
}

function isDeclarationAdmin(
  decl: ts.Declaration,
  id: ts.Identifier,
  source: ts.SourceFile,
  scope: ScopeOfTypes,
  paths: ReadonlySet<string>,
): boolean {
  if (ts.isVariableDeclaration(decl)) {
    if (!decl.initializer) return false;
    let init: ts.Expression = decl.initializer;
    while (ts.isParenthesizedExpression(init) || ts.isAwaitExpression(init)) {
      init = init.expression;
    }
    if (ts.isCallExpression(init)) {
      const root = raizDaCadeia(init.expression);
      if (root === "createAdminClient" || (scope.fabrica !== null && root === scope.fabrica)) {
        return true;
      }
    }
    if (ts.isIdentifier(init)) {
      const other = declaracaoDoIdentificador(init, source);
      if (other !== null && other !== decl) {
        return isDeclarationAdmin(other, init, source, scope, paths);
      }
    }
    return false;
  }

  if (ts.isParameter(decl)) {
    if (decl.type !== undefined) {
      return isTypeOfCustomerAdmin(decl.type, scope);
    }
    const fn = functionThatContem(decl);
    if (fn === null) return false;
    const nameFn = nameDeclared(fn);
    if (nameFn === null) return false;
    if (ehFuncaoExportadaOuEscapada(nameFn, fn, source)) return false;

    return paths.has(id.text);
  }

  if (ts.isBindingElement(decl)) {
    const parent = decl.parent.parent;
    if (ts.isParameter(parent) && parent.type !== undefined) {
      const props = propertiesOfCustomerAdmin(parent.type, scope);
      const origin = decl.propertyName ?? decl.name;
      if (ts.isIdentifier(origin)) {
        return props.has(origin.text);
      }
    }
    if (ts.isVariableDeclaration(parent) && parent.initializer !== undefined) {
      if (ts.isIdentifier(decl.name) && decl.name.text === "admin") {
        return ehReceptorAdmin(parent.initializer, source, scope, paths);
      }
    }
  }

  return false;
}

export function ehReceptorAdmin(
  receptor: ts.Expression,
  source: ts.SourceFile,
  scope: ScopeOfTypes = escopoDeTipos(source),
  paths: ReadonlySet<string> = caminhosDoClienteAdmin(source),
): boolean {
  let current: ts.Expression = receptor;
  while (ts.isParenthesizedExpression(current) || ts.isAwaitExpression(current)) {
    current = current.expression;
  }


  if (ts.isCallExpression(current)) {
    const root = raizDaCadeia(current.expression);
    if (root === "createAdminClient" || (scope.fabrica !== null && root === scope.fabrica)) {
      return true;
    }
    if (ts.isPropertyAccessExpression(current.expression) && current.expression.name.text === "schema") {
      return ehReceptorAdmin(current.expression.expression, source, scope, paths);
    }
    return false;
  }


  if (ts.isPropertyAccessExpression(current)) {
    const base = current.expression;
    const propName = current.name.text;
    if (ts.isIdentifier(base)) {
      const decl = declaracaoDoIdentificador(base, source);
      if (decl && ts.isParameter(decl) && decl.type !== undefined) {
        const props = propertiesOfCustomerAdmin(decl.type, scope);
        return props.has(propName);
      }
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
        let init: ts.Expression = decl.initializer;
        while (ts.isParenthesizedExpression(init) || ts.isAwaitExpression(init)) {
          init = init.expression;
        }
        if (ts.isObjectLiteralExpression(init)) {
          for (const prop of init.properties) {
            if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === propName) {
              return ehReceptorAdmin(prop.initializer, source, scope, paths);
            }
            if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === propName) {
              const propDecl = declaracaoDoIdentificador(prop.name, source);
              return propDecl ? isDeclarationAdmin(propDecl, prop.name, source, scope, paths) : false;
            }
          }
        }
      }
    }
    return false;
  }


  if (ts.isIdentifier(current)) {
    const decl = declaracaoDoIdentificador(current, source);
    if (decl === null) return false;
    return isDeclarationAdmin(decl, current, source, scope, paths);
  }

  return false;
}
