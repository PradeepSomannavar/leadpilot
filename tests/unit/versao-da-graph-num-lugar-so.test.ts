import fs from "node:fs";
import path from "node:path";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VERSAO_PADRAO_DA_GRAPH, graphVersion } from "@/lib/graph-version";

const RAIZ = path.join(__dirname, "..", "..");

/** O único arquivo de produção que pode escrever a versão à mão. */
const MODULO_UNICO = path.join("lib", "graph-version.ts");

/** Onde mora código que chama a Graph valendo. */
const ONDE_PROCURAR = ["app", "lib", "components", "hooks", "workers", "scripts"];

const PASTAS_IGNORADAS = new Set([
  "node_modules",
  ".git",
  ".next",
  "test-results",
  "playwright-report",
]);

const CODIGO = /\.(ts|tsx|mjs|js)$/;

const LITERAL_DE_VERSAO = /(?<=["'`/])v\d+\.\d+(?=["'`/?#]|\$\{)/;

/** Linhas que TÊM de reprovar. A primeira é a sabotagem que a versão anterior deixava passar. */
const E_VERSAO_DA_GRAPH = [
  "      `https://graph.facebook.com/v22.0/${input.phoneNumberId}` +",
  "const BASE = `https://graph.facebook.com/v22.0`;",
  'const url = "https://graph.facebook.com/v22.0?fields=id";',
  "const url = `/v22.0${caminho}`;",
  'const url = "v22.0/" + id;',
  'const version = input.graphVersion ?? "v22.0";',
  "const v = 'v26.0';",
];

/** Linhas que NÃO podem reprovar — senão a catraca vira ruído e alguém a desliga. */
const NAO_E_VERSAO_DA_GRAPH = [
  '<div className="ds-sub">design system · v0.1</div>',
  'const release = "v1.25.0";',
  "const rota = `/api/v1/contacts`;",
  "      `https://graph.facebook.com/${version}/${input.phoneNumberId}` +",
  "const url = `https://graph.facebook.com/${VERSAO_DA_API}/${caminho}`;",
];

function semComentarios(fonte: string, arquivo = "trecho.tsx"): string {
  const tipo = arquivo.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : /\.m?js$/.test(arquivo)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const raiz = ts.createSourceFile(arquivo, fonte, ts.ScriptTarget.Latest, true, tipo);
  const ehCodigo = new Uint8Array(fonte.length);

  const marcar = (no: ts.Node): void => {
    if (no.kind >= ts.SyntaxKind.FirstJSDocNode && no.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const filhos = no.getChildren(raiz);
    if (filhos.length === 0) {
      ehCodigo.fill(1, no.getStart(raiz), no.getEnd());
      return;
    }
    for (const filho of filhos) marcar(filho);
  };
  marcar(raiz);

  const saida: string[] = new Array(fonte.length);
  for (let i = 0; i < fonte.length; i++) {
    const c = fonte[i]!;
    saida[i] = ehCodigo[i] === 1 || c === "\n" || c === "\r" ? c : " ";
  }
  return saida.join("");
}

/** As linhas de um fonte que escrevem a versão à mão, já sem comentário. */
function linhasComVersao(fonte: string, arquivo?: string): string[] {
  if (!LITERAL_DE_VERSAO.test(fonte)) return [];
  return semComentarios(fonte, arquivo)
    .split("\n")
    .filter((linha) => LITERAL_DE_VERSAO.test(linha));
}

function varrer(diretorio: string, achados: string[] = []): string[] {
  for (const entrada of fs.readdirSync(diretorio, { withFileTypes: true })) {
    const caminho = path.join(diretorio, entrada.name);
    if (entrada.isDirectory()) {
      if (PASTAS_IGNORADAS.has(entrada.name)) continue;
      varrer(caminho, achados);
      continue;
    }
    if (!CODIGO.test(entrada.name)) continue;
    // Fixture de teste não reprova: o alvo é código de produção.
    if (/\.(test|spec)\./.test(entrada.name)) continue;
    achados.push(caminho);
  }
  return achados;
}

const ARQUIVOS = ONDE_PROCURAR.flatMap((pasta) => varrer(path.join(RAIZ, pasta)));

function culpados(): string[] {
  return ARQUIVOS.filter((caminho) => {
    const relativo = path.relative(RAIZ, caminho);
    if (relativo === MODULO_UNICO) return false;
    return linhasComVersao(fs.readFileSync(caminho, "utf8"), caminho).length > 0;
  }).map((caminho) => path.relative(RAIZ, caminho));
}

describe("a versão da Graph tem um lugar só", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("nenhum arquivo de produção escreve a versão da Graph à mão", () => {
    expect(ARQUIVOS.length).toBeGreaterThan(1000);
    expect(ARQUIVOS.map((c) => path.relative(RAIZ, c))).toContain(MODULO_UNICO);

    expect(culpados()).toEqual([]);
  });

  it("o módulo único declara a versão — a catraca não passa com o arquivo apagado", () => {
    const literais = linhasComVersao(fs.readFileSync(path.join(RAIZ, MODULO_UNICO), "utf8"), MODULO_UNICO).map(
      (linha) => linha.match(LITERAL_DE_VERSAO)![0],
    );

    expect(literais).toEqual([VERSAO_PADRAO_DA_GRAPH]);
  });

  it("a catraca reconhece a versão no meio do endereço, e não confunde versão de outra coisa", () => {
    // Fixa a forma do padrão independente da árvore: a varredura acima só prova
    // que HOJE não há culpado, e ficaria verde com um padrão que não pega nada.
    const pegas = (linhas: string[]) => linhas.filter((linha) => linhasComVersao(linha).length > 0);

    expect(pegas(E_VERSAO_DA_GRAPH)).toEqual(E_VERSAO_DA_GRAPH);
    expect(pegas(NAO_E_VERSAO_DA_GRAPH)).toEqual([]);

    // Comentário continua fora: citar a versão medida não é escrevê-la à mão.
    expect(pegas(["// a Meta reescreveu o next para https://graph.facebook.com/v25.0/abc"])).toEqual([]);
    expect(pegas(["const x = 1; // chamado em https://graph.facebook.com/v22.0/abc"])).toEqual([]);
  });

  it("comentário é o que o parser diz que é — `/*` e `//` dentro de string e de template não escondem código", () => {
    // A sabotagem que a versão por regex deixava passar, na forma medida: glob de
    // MIME antes, JSDoc depois, o endereço à mão no meio.
    const globAntesDoJsDoc = [
      'const ACEITOS = ["image/*", "audio/*"];',
      "const URL_DA_GRAPH = `https://graph.facebook.com/v22.0/${id}`;",
      "/** Confere o número antes de gravar. */",
      "export async function validar() {}",
    ].join("\n");
    expect(linhasComVersao(globAntesDoJsDoc, "validate-credentials.ts")).toEqual([
      "const URL_DA_GRAPH = `https://graph.facebook.com/v22.0/${id}`;",
    ]);

    // O `//` depois de uma interpolação é texto do template, não comentário.
    expect(linhasComVersao("const url = `${protocolo}//graph.facebook.com/v22.0/${id}`;")).toHaveLength(1);

    // E o outro lado, que não pode regredir: comentário DE VERDADE continua fora,
    // inclusive vizinho de string com `/*` e de regex que parece comentário.
    const soComentarios = [
      'const ACEITOS = ["image/*"];',
      "// a Meta reescreveu o next para https://graph.facebook.com/v25.0/abc",
      '/** doc citando "v22.0" */',
      'const re = /\\/\\*[\\s\\S]*?\\*\\//g; /* bloco `v23.0` */ // linha "v24.0"',
    ].join("\n");
    expect(linhasComVersao(soComentarios, "vizinho.ts")).toEqual([]);
  });

  it("o .env.example não anuncia versão diferente da que o código usa", () => {
    const exemplo = fs.readFileSync(path.join(RAIZ, ".env.example"), "utf8");
    const linha = exemplo.split("\n").find((l) => /^META_GRAPH_VERSION=/.test(l));

    expect(linha).toBeDefined();
    const valor = linha!.slice("META_GRAPH_VERSION=".length).trim();
    if (valor !== "") expect(valor).toBe(VERSAO_PADRAO_DA_GRAPH);
  });

  it("graphVersion() honra META_GRAPH_VERSION e cai no default sem ela", () => {
    vi.stubEnv("META_GRAPH_VERSION", "v23.0");
    expect(graphVersion()).toBe("v23.0");

    vi.stubEnv("META_GRAPH_VERSION", "");
    expect(graphVersion()).toBe(VERSAO_PADRAO_DA_GRAPH);
  });
});
