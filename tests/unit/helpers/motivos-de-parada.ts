import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

export type Ocorrencia = { motivo: string; arquivo: string; linha: number };

export type Dinamica = {
  expressao: string;
  arquivo: string;
  linha: number;
  canal: "reason" | "error";
};

export type Varredura = {
  arquivosVarridos: number;
  resultados: number;
  literais: Ocorrencia[];
  dinamicas: Dinamica[];
  isentos: Ocorrencia[];
};

export type Produtor = {
  arquivo: string;

  excecoes?: { motivo: string; porque: string }[];
};

export type DeclaracaoDeOrigem = {
  arquivo: string;
  expressao: string;
  porque: string;
  produtor?: Produtor;
};

export type OpcoesDaVarredura = {
  raizDoProjeto: string;
  raizes: string[];
};

export type Cobranca = {

  faltando: Ocorrencia[];

  dinamicasSemDeclaracao: Dinamica[];

  declaracoesQuebradas: string[];
};


const CODE = /^[a-z][a-z0-9_]*$/;


const SUFFIX_OF_CODE = /\.(reason|code|motivo)$/;

const MINIMUM_OF_WHY = 20;

function isFileSource(name: string): boolean {
  if (!name.endsWith(".ts") || name.endsWith(".d.ts")) return false;
  if (name.includes(".test.")) return false;
  return true;
}

function listSources(dir: string): string[] {
  const output: string[] = [];
  if (!fs.existsSync(dir)) return output;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const pathLocal = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      output.push(...listSources(pathLocal));
      continue;
    }
    if (isFileSource(entry.name)) output.push(pathLocal);
  }
  return output;
}

function textLiteral(inValue: ts.Expression): string | null {
  if (ts.isStringLiteral(inValue)) return inValue.text;
  if (ts.isNoSubstitutionTemplateLiteral(inValue)) return inValue.text;
  return null;
}

function properties(obj: ts.ObjectLiteralExpression): Map<string, ts.Expression> {
  const props = new Map<string, ts.Expression>();
  for (const member of obj.properties) {
    if (!ts.isPropertyAssignment(member)) continue;
    if (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)) {
      props.set(member.name.text, member.initializer);
    }
  }
  return props;
}

function analyzeResult(
  obj: ts.ObjectLiteralExpression,
  file: string,
  sf: ts.SourceFile,
  output: Varredura,
): void {
  const props = properties(obj);
  const detalhe = props.get("detail");
  const hasError = props.has("error");

  if (!props.has("status") || (!detalhe && !hasError)) return;
  output.resultados += 1;

  const rowOf = (inValue: ts.Node) => sf.getLineAndCharacterOfPosition(inValue.getStart(sf)).line + 1;
  const detalheObj = detalhe && ts.isObjectLiteralExpression(detalhe) ? detalhe : null;
  const propsOfDetalhe = detalheObj ? properties(detalheObj) : new Map<string, ts.Expression>();

  const isento = propsOfDetalhe.has("explicacao");

  const motivo = propsOfDetalhe.get("reason");
  if (motivo) {
    const text = textLiteral(motivo);
    if (text !== null) {
      const incident = { motivo: text, arquivo: file, linha: rowOf(motivo) };
      if (isento) output.isentos.push(incident);
      else if (CODE.test(text)) output.literais.push(incident);
    } else if (!isento) {
      output.dinamicas.push({
        expressao: motivo.getText(sf),
        arquivo: file,
        linha: rowOf(motivo),
        canal: "reason",
      });
    }
  }

  const error = props.get("error");
  if (error && !isento) {
    const text = textLiteral(error);
    if (text !== null) {
      if (CODE.test(text)) output.literais.push({ motivo: text, arquivo: file, linha: rowOf(error) });
    } else {
      const expression = error.getText(sf);
      if (ts.isTemplateExpression(error) || SUFFIX_OF_CODE.test(expression)) {
        output.dinamicas.push({ expressao: expression, arquivo: file, linha: rowOf(error), canal: "error" });
      }
    }
  }
}

function scanFile(pathLocal: string, rootOfProject: string, output: Varredura): void {
  const content = fs.readFileSync(pathLocal, "utf8");
  const type = pathLocal.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(pathLocal, content, ts.ScriptTarget.Latest, true, type);
  const file = path.relative(rootOfProject, pathLocal).split(path.sep).join("/");
  const visitar = (inValue: ts.Node): void => {
    if (ts.isObjectLiteralExpression(inValue)) analyzeResult(inValue, file, sf, output);
    ts.forEachChild(inValue, visitar);
  };
  visitar(sf);
}

export function varrerMotivosDeParada(options: OpcoesDaVarredura): Varredura {
  const output: Varredura = { arquivosVarridos: 0, resultados: 0, literais: [], dinamicas: [], isentos: [] };
  const files = options.raizes
    .flatMap((root) => listSources(path.join(options.raizDoProjeto, root)))
    .sort();
  for (const file of files) {
    output.arquivosVarridos += 1;
    scanFile(file, options.raizDoProjeto, output);
  }
  return output;
}


export function literaisDoProdutor(
  rootOfProject: string,
  fileOfProducer: string,
): Ocorrencia[] {
  const pathLocal = path.join(rootOfProject, fileOfProducer);
  const content = fs.readFileSync(pathLocal, "utf8");
  const type = pathLocal.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(pathLocal, content, ts.ScriptTarget.Latest, true, type);
  const output: Ocorrencia[] = [];
  const visitar = (inValue: ts.Node): void => {
    if (ts.isObjectLiteralExpression(inValue)) {
      for (const [name, value] of properties(inValue)) {
        if (name !== "reason" && name !== "motivo") continue;
        const text = textLiteral(value);
        if (text === null || !CODE.test(text)) continue;
        output.push({
          motivo: text,
          arquivo: fileOfProducer,
          linha: sf.getLineAndCharacterOfPosition(value.getStart(sf)).line + 1,
        });
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(sf);
  return output;
}

export function cobrarFrases(
  scan: Varredura,
  map: Record<string, string> | Map<string, string>,
  origens: DeclaracaoDeOrigem[],
  rootOfProject: string,
): Cobranca {
  const hasPhrase = (motivo: string): boolean =>
    map instanceof Map ? map.has(motivo) : Object.prototype.hasOwnProperty.call(map, motivo);
  const missing = scan.literais.filter((incident) => !hasPhrase(incident.motivo));
  const dynamicWithoutDeclaration = scan.dinamicas.filter(
    (dinamica) =>
      !origens.some(
        (origin) => origin.arquivo === dinamica.arquivo && origin.expressao === dinamica.expressao,
      ),
  );

  const declarationsBroken: string[] = [];
  for (const origin of origens) {
    const used = scan.dinamicas.some(
      (dinamica) => dinamica.arquivo === origin.arquivo && dinamica.expressao === origin.expressao,
    );
    if (!used) {
      declarationsBroken.push(
        `${origin.arquivo}: declaração de \`${origin.expressao}\`, que o código não emite mais`,
      );
    }
    if (origin.porque.trim().length < MINIMUM_OF_WHY) {
      declarationsBroken.push(
        `${origin.arquivo}: \`${origin.expressao}\` está declarada sem dizer por quê`,
      );
    }
    if (!origin.produtor) continue;

    const ofProducer = literaisDoProdutor(rootOfProject, origin.produtor.arquivo);
    const exceptions = origin.produtor.excecoes ?? [];
    for (const incident of ofProducer) {
      const exempt = exceptions.some((exception) => exception.motivo === incident.motivo);
      if (!exempt && !hasPhrase(incident.motivo)) missing.push(incident);
    }
    for (const exception of exceptions) {
      if (!ofProducer.some((incident) => incident.motivo === exception.motivo)) {
        declarationsBroken.push(
          `${origin.produtor.arquivo}: exceção declarada para "${exception.motivo}", que o produtor não emite mais`,
        );
      }
      if (exception.porque.trim().length < MINIMUM_OF_WHY) {
        declarationsBroken.push(
          `${origin.produtor.arquivo}: a exceção "${exception.motivo}" está declarada sem dizer por quê`,
        );
      }
    }
  }

  return { faltando: missing, dinamicasSemDeclaracao: dynamicWithoutDeclaration, declaracoesQuebradas: declarationsBroken };
}

export function lerMapaDeMotivos(
  rootOfProject: string,
  fileOfScreen: string,
  nameOfTable = "MOTIVO_DA_PARADA",
): Map<string, string> {
  const pathLocal = path.join(rootOfProject, fileOfScreen);
  const sf = ts.createSourceFile(
    pathLocal,
    fs.readFileSync(pathLocal, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const map = new Map<string, string>();
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || decl.name.text !== nameOfTable) continue;
      if (!decl.initializer) continue;
      let init: ts.Node = decl.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      if (!ts.isObjectLiteralExpression(init)) continue;
      for (const [key, value] of properties(init)) {
        map.set(key, textLiteral(value) ?? "");
      }
    }
  }
  return map;
}


export function descrever(incidents: Ocorrencia[]): string {
  const byMotivo = new Map<string, string[]>();
  for (const incident of incidents) {
    const places = byMotivo.get(incident.motivo) ?? [];
    places.push(`${incident.arquivo}:${incident.linha}`);
    byMotivo.set(incident.motivo, places);
  }
  return [...byMotivo.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([motivo, places]) => `  ${motivo} → ${[...new Set(places)].join(", ")}`)
    .join("\n");
}
