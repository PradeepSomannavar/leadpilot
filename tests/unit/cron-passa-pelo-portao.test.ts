import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const DIR_CRON = join(RAIZ, "app", "api", "v1", "cron");

/** O nome que cada rota usa para declarar; a cerca acha a constante pelo nome. */
const NOME_DA_DECLARACAO = "PASSOS_DEPOIS_DO_PORTAO";

const ROTAS_CONHECIDAS = [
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

const AJUDA =
  "Um passo abaixo do portão roda SÓ quando o recurso tem trabalho: em instalação ociosa a rota " +
  "sai antes dele. Declare o passo em PASSOS_DEPOIS_DO_PORTAO (na própria rota) depois de decidir se " +
  "ele pode mesmo ser pulado — ou mova-o para ANTES do portão, onde ele roda sempre.";

interface Passo {
  rotulo: string;
  linha: number;
}

interface Leitura {
  /** Caminho relativo à raiz, como aparece na mensagem de erro. */
  arquivo: string;
  linhaDoPortao: number;
  /** `null` = a rota tem o portão e não declara nada. */
  declarados: string[] | null;
  passos: Passo[];
}

function rotasDeCron(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

function caminhoDaRota(rota: string): string {
  return join("app", "api", "v1", "cron", rota, "route.ts");
}

const colapsar = (texto: string): string => texto.replace(/\s+/g, " ").trim();

/** Nome que o `const`/`let` liga, com o padrão de desestruturação como ele é. */
function textoDoVinculo(nome: ts.BindingName, arq: ts.SourceFile): string {
  if (ts.isIdentifier(nome)) return nome.text;
  if (ts.isObjectBindingPattern(nome)) {
    const partes = nome.elements.map((e) =>
      e.propertyName ? e.propertyName.getText(arq) : textoDoVinculo(e.name, arq),
    );
    return `{${partes.join(", ")}}`;
  }
  const partes = nome.elements
    .filter((e): e is ts.BindingElement => !ts.isOmittedExpression(e))
    .map((e) => textoDoVinculo(e.name, arq));
  return `[${partes.join(", ")}]`;
}

function textoDoAlvo(expr: ts.Expression | ts.VariableDeclarationList, arq: ts.SourceFile): string {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return `${textoDoAlvo(expr.expression, arq)}.${expr.name.text}`;
  if (ts.isAwaitExpression(expr)) return `await ${textoDoAlvo(expr.expression, arq)}`;
  if (ts.isCallExpression(expr)) return `${textoDoAlvo(expr.expression, arq)}(...)`;
  if (ts.isVariableDeclarationList(expr))
    return expr.declarations.map((d) => textoDoVinculo(d.name, arq)).join(", ");
  return colapsar(expr.getText(arq));
}

function rotuloDoPasso(no: ts.Statement, arq: ts.SourceFile): string {
  if (ts.isVariableStatement(no)) {
    const prefixo = (no.declarationList.flags & ts.NodeFlags.Const) !== 0 ? "const" : "let";
    const nomes = no.declarationList.declarations.map((d) => textoDoVinculo(d.name, arq)).join(", ");
    return `${prefixo} ${nomes}`;
  }
  if (ts.isIfStatement(no)) return `if (${colapsar(no.expression.getText(arq))})`;
  if (ts.isForOfStatement(no))
    return `for (${textoDoAlvo(no.initializer, arq)} of ${textoDoAlvo(no.expression, arq)})`;
  if (ts.isForStatement(no)) return "for";
  if (ts.isTryStatement(no)) return "try";
  if (ts.isReturnStatement(no)) return "return";
  if (ts.isFunctionDeclaration(no)) return `function ${no.name ? no.name.text : "anônima"}`;
  if (ts.isExpressionStatement(no)) return `expr ${textoDoAlvo(no.expression, arq)}`;
  return `(${ts.SyntaxKind[no.kind]})`;
}

const ehChamadaDoPortao = (expr: ts.Expression): boolean =>
  ts.isAwaitExpression(expr) &&
  ts.isCallExpression(expr.expression) &&
  ts.isIdentifier(expr.expression.expression) &&
  expr.expression.expression.text === "recursoOcioso";

function linhaDe(no: ts.Node, arq: ts.SourceFile): number {
  return arq.getLineAndCharacterOfPosition(no.getStart(arq)).line + 1;
}

/** Array literal por dentro de `as const`/`satisfies`/parênteses — a rota usa `as const`. */
function comoArrayLiteral(expr: ts.Expression): ts.ArrayLiteralExpression | null {
  if (ts.isArrayLiteralExpression(expr)) return expr;
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isParenthesizedExpression(expr)) {
    return comoArrayLiteral(expr.expression);
  }
  return null;
}

/** A declaração da rota, lida do módulo (nível superior), não de dentro de função. */
function declaracaoDaRota(arq: ts.SourceFile): string[] | null {
  for (const no of arq.statements) {
    if (!ts.isVariableStatement(no)) continue;
    for (const d of no.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.name.text !== NOME_DA_DECLARACAO) continue;
      const inicio = d.initializer ? comoArrayLiteral(d.initializer) : null;
      if (!inicio) {
        throw new Error(`${NOME_DA_DECLARACAO} precisa ser um array de strings literais.`);
      }
      return inicio.elements.map((e) => {
        if (!ts.isStringLiteral(e)) {
          throw new Error(`Cada passo de ${NOME_DA_DECLARACAO} precisa ser uma string literal.`);
        }
        return e.text;
      });
    }
  }
  return null;
}

export function lerPortao(fonte: string, arquivo: string): Leitura | null {
  const arq = ts.createSourceFile(arquivo, fonte, ts.ScriptTarget.Latest, true);

  let portao: ts.IfStatement | undefined;
  const procurar = (no: ts.Node): void => {
    if (portao) return;
    if (ts.isIfStatement(no) && ehChamadaDoPortao(no.expression)) portao = no;
    ts.forEachChild(no, procurar);
  };
  procurar(arq);
  if (!portao) return null;

  let funcao: ts.Node | undefined = portao.parent;
  while (funcao && !ts.isFunctionDeclaration(funcao)) funcao = funcao.parent;
  if (!funcao || !funcao.body) {
    throw new Error(`${arquivo}: o portão não está dentro de um corpo de função — a cerca não sabe ler esta rota.`);
  }

  const corpo = funcao.body.statements;
  const depois = corpo.slice(corpo.indexOf(portao) + 1);

  return {
    arquivo,
    linhaDoPortao: linhaDe(portao, arq),
    declarados: declaracaoDaRota(arq),
    passos: depois.map((no) => ({ rotulo: rotuloDoPasso(no, arq), linha: linhaDe(no, arq) })),
  };
}

export function divergencias({ arquivo, linhaDoPortao, declarados, passos }: Leitura): string[] {
  if (declarados === null) {
    return [
      `${arquivo}:${linhaDoPortao}: a rota sai pelo portão do piso ocioso e não declara ` +
        `${NOME_DA_DECLARACAO} — os passos abaixo dele (${passos.map((p) => p.rotulo).join(", ")}) ` +
        `não têm dono e somem em instalação ociosa.`,
    ];
  }
  // Declaração vazia numa rota com portão é sempre erro: toda rota sai com ao
  // menos o `return` da resposta.
  const mensagens: string[] = [];
  const total = Math.max(declarados.length, passos.length);
  for (let i = 0; i < total; i++) {
    const passo = passos[i];
    const declarado = declarados[i];
    if (passo && declarado === undefined) {
      mensagens.push(
        `${arquivo}:${passo.linha}: passo "${passo.rotulo}" abaixo do portão (linha ${linhaDoPortao}) ` +
          `NÃO está em ${NOME_DA_DECLARACAO}[${i}] — em instalação ociosa a rota sai antes dele.`,
      );
    } else if (passo && declarado !== undefined && passo.rotulo !== declarado) {
      mensagens.push(
        `${arquivo}:${passo.linha}: o passo ${i + 1} abaixo do portão é "${passo.rotulo}", ` +
          `mas ${NOME_DA_DECLARACAO}[${i}] diz ${JSON.stringify(declarado)} — a declaração envelheceu.`,
      );
    } else if (!passo && declarado !== undefined) {
      mensagens.push(
        `${arquivo}: ${NOME_DA_DECLARACAO}[${i}] declara ${JSON.stringify(declarado)}, e o arquivo ` +
          `só tem ${passos.length} passo(s) abaixo do portão — a declaração envelheceu.`,
      );
    }
  }
  return mensagens;
}

function lerDaRota(rota: string): Leitura | null {
  const arquivo = caminhoDaRota(rota);
  return lerPortao(readFileSync(join(RAIZ, arquivo), "utf8"), arquivo);
}

describe("portão do piso ocioso × passo abaixo dele (#3773)", () => {
  it("o instrumento enxerga as rotas e as declarações (controle positivo)", () => {
    const rotas = rotasDeCron();
    expect(rotas.length).toBeGreaterThan(20);
    const comPortao = rotas.filter((rota) => lerDaRota(rota) !== null);
    expect(comPortao).toEqual(expect.arrayContaining(ROTAS_CONHECIDAS));
    for (const rota of comPortao) {
      const leitura = lerDaRota(rota);
      expect(leitura?.declarados, `${caminhoDaRota(rota)} não declara ${NOME_DA_DECLARACAO}`).not.toBeNull();
      expect((leitura?.declarados ?? []).length, `${caminhoDaRota(rota)} declara uma lista vazia`).toBeGreaterThan(0);
    }
  });

  it.each(rotasDeCron())("%s: todo passo abaixo do portão está declarado", (rota) => {
    const leitura = lerDaRota(rota);
    // Rota sem o portão não tem o que declarar: a cerca não opina sobre ela.
    if (leitura === null) return;
    expect(divergencias(leitura), AJUDA).toEqual([]);
  });

  describe("o instrumento acusa (controle negativo, em rota sintética)", () => {
    const ROTA = `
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

    it("não acusa nada quando a declaração bate com o arquivo", () => {
      const leitura = lerPortao(ROTA, "rota-sintetica.ts");
      expect(leitura).not.toBeNull();
      expect(divergencias(leitura!)).toEqual([]);
    });

    it("acusa o passo novo que ninguém declarou, apontando arquivo e linha", () => {
      const comPassoNovo = ROTA.replace("        return ok(data);", "        await auditar(data);\n        return ok(data);");
      const leitura = lerPortao(comPassoNovo, "rota-sintetica.ts");
      const mensagens = divergencias(leitura!);
      // Duas: o passo novo ocupa o índice que era do `return`, e o `return`
      // desloca para um índice que ninguém declarou. As duas apontam linha.
      expect(mensagens.length).toBeGreaterThan(0);
      expect(mensagens[0]).toMatch(/^rota-sintetica\.ts:\d+: o passo 4 abaixo do portão é "expr await auditar\(\.\.\.\)"/);
      expect(mensagens.join("\n")).toContain("NÃO está em PASSOS_DEPOIS_DO_PORTAO[4]");
    });

    it("acusa a declaração fora de ordem — o passo trocado de lugar também some", () => {
      const trocada = ROTA.replace(
        '["const db", "const {data, error}", "if (error)", "return"]',
        '["const {data, error}", "const db", "if (error)", "return"]',
      );
      const mensagens = divergencias(lerPortao(trocada, "rota-sintetica.ts")!);
      expect(mensagens.length).toBeGreaterThan(0);
      expect(mensagens[0]).toMatch(/^rota-sintetica\.ts:\d+: o passo 1 abaixo do portão é "const db"/);
    });

    it("acusa a rota que tem o portão e não declara nada", () => {
      const semDeclaracao = ROTA.replace(/const PASSOS_DEPOIS_DO_PORTAO = \[[\s\S]*?\]\;\n\s*void PASSOS_DEPOIS_DO_PORTAO;\n/, "");
      const mensagens = divergencias(lerPortao(semDeclaracao, "rota-sintetica.ts")!);
      expect(mensagens).toHaveLength(1);
      expect(mensagens[0]).toContain(`não declara ${NOME_DA_DECLARACAO}`);
    });

    it("só o nível superior é declarado — passo DENTRO de bloco existente não entra (limite conhecido)", () => {
      const comPassoDentroDoLaco = `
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
      const leitura = lerPortao(comPassoDentroDoLaco, "rota-sintetica.ts")!;
      expect(leitura.passos.map((p) => p.rotulo)).toEqual(["for (l of linhas)", "return"]);
      expect(divergencias(leitura)).toEqual([]);
    });
  });
});
