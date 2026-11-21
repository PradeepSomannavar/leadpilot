import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const COLUNAS_QUE_CALAM = /^(is_blocked|force_human|bot_silenced_until)$/;
/** As mesmas colunas no MEIO de um texto — o SQL cru que as escreve. */
const COLUNAS_NO_TEXTO = /\b(is_blocked|force_human|bot_silenced_until)\b/;
/** Escrita em SQL cru numa tabela da conversa. */
const ESCRITA_EM_SQL = /\b(update|insert\s+into|delete\s+from)\s+(public\.)?(messages|conversations|contacts)\b/i;

const QUEM_ENVIA = [
  /^lib\/waha(\/|$)/,
  /^lib\/channels(\/|$)/,
  /^lib\/agent-engine\/edge\/crm(\/|$)/,
  /^lib\/agent-engine\/agent(\/|$)/,
  /^lib\/ai\/runtime(\/|$)/,
  /^lib\/followup(\/|$)/,
  /^lib\/email(\/|$)/,
  /^lib\/notifications(\/|$)/,
  /^lib\/escalacao(\/|$)/,
  /^lib\/prospecting(\/|$)/,
  /^lib\/ai\/handoff(\/|$)/,
  /^app\/api\/v1\/messages(\/|$)/,
  /^lib\/campanhas(\/|$)/,
];

/** Um de cada prefixo, que existe e envia (ou passa adiante) — o controle de `QUEM_ENVIA`. */
const REMETENTES_CONHECIDOS = [
  "lib/waha/send",
  "lib/channels/transporte",
  "lib/agent-engine/edge/crm/send-message",
  "lib/agent-engine/agent/split-message",
  "lib/ai/runtime/finalize",
  "lib/followup/enviar-texto-fixo",
  "lib/email/roteador",
  "lib/notifications/web_push",
  "lib/escalacao/passagem",
  "lib/prospecting/worker",
  "lib/ai/handoff/orchestrator",
  "app/api/v1/messages/_handler",
  "lib/campanhas/rodada",
];

function moduloNoRepo(arquivo: string, especificador: string): string {
  if (especificador.startsWith("@/")) return especificador.slice(2);
  if (!especificador.startsWith(".")) return especificador;
  return path.posix.normalize(path.posix.join(path.posix.dirname(arquivo), especificador));
}

function importsDeQuemEnvia(arquivo: string, texto: string): string[] {
  return modulosImportados(texto).filter((mod) => QUEM_ENVIA.some((r) => r.test(moduloNoRepo(arquivo, mod))));
}

const TABELAS_DA_CONVERSA = new Set(["messages", "conversations", "contacts"]);
const ESCRITAS = new Set(["insert", "update", "upsert", "delete"]);

function fonteDe(texto: string): ts.SourceFile {
  return ts.createSourceFile("x.ts", texto, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

/** Identificadores e textos do CÓDIGO, sem comentário. */
function tokensDoCodigo(texto: string): string[] {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX, texto);
  const tokens: string[] = [];
  for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
    if (k === ts.SyntaxKind.Identifier) tokens.push(scanner.getTokenText());
    else if (k === ts.SyntaxKind.StringLiteral || k === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
      tokens.push(scanner.getTokenValue());
    }
  }
  return tokens;
}

function textosDoCodigo(texto: string): string[] {
  const textos: string[] = [];
  const visitar = (no: ts.Node): void => {
    if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) textos.push(no.text);
    else if (ts.isTemplateExpression(no)) {
      textos.push([no.head.text, ...no.templateSpans.map((s) => s.literal.text)].join(" "));
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonteDe(texto));
  return textos;
}

/** `pool.query("update public.contacts …")` e afins, em qualquer literal do código. */
function escritasEmSqlCru(texto: string): string[] {
  return textosDoCodigo(texto).flatMap((t) => {
    const achado = ESCRITA_EM_SQL.exec(t);
    return achado ? [`SQL cru: ${achado[0]}`] : [];
  });
}

/** Os módulos que o arquivo carrega ao rodar — `import type`/`export type` não contam. */
function modulosImportados(texto: string): string[] {
  const modulos: string[] = [];
  const visitar = (no: ts.Node): void => {
    const soTipo =
      (ts.isImportDeclaration(no) && no.importClause?.isTypeOnly === true) ||
      (ts.isExportDeclaration(no) && no.isTypeOnly);
    if (
      (ts.isImportDeclaration(no) || ts.isExportDeclaration(no)) &&
      !soTipo &&
      no.moduleSpecifier &&
      ts.isStringLiteral(no.moduleSpecifier)
    ) {
      modulos.push(no.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(no) &&
      no.expression.kind === ts.SyntaxKind.ImportKeyword &&
      no.arguments[0] &&
      ts.isStringLiteralLike(no.arguments[0])
    ) {
      modulos.push(no.arguments[0].text);
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonteDe(texto));
  return modulos;
}

/** A tabela da cadeia não é um texto fixo: pode ser qualquer uma, a da conversa inclusive. */
const TABELA_DESCONHECIDA = "<tabela que não é texto fixo>";

function escritasNaConversa(texto: string): string[] {
  const achadas: string[] = [];
  const fonte = fonteDe(texto);
  const iniciais = new Map<string, ts.Expression>();
  const juntar = (no: ts.Node): void => {
    if (ts.isVariableDeclaration(no) && ts.isIdentifier(no.name) && no.initializer) {
      iniciais.set(no.name.text, no.initializer);
    }
    ts.forEachChild(no, juntar);
  };
  juntar(fonte);

  const tabelaDaCadeia = (e: ts.Expression, vistos: Set<string>): string | null => {
    let atual: ts.Expression = e;
    for (;;) {
      if (ts.isCallExpression(atual)) {
        const chamada = atual.expression;
        const arg = atual.arguments[0];
        if (ts.isPropertyAccessExpression(chamada) && chamada.name.text === "from") {
          return arg && ts.isStringLiteralLike(arg) ? arg.text : TABELA_DESCONHECIDA;
        }
        atual = chamada;
      } else if (ts.isPropertyAccessExpression(atual)) {
        atual = atual.expression;
      } else if (ts.isAwaitExpression(atual) || ts.isParenthesizedExpression(atual)) {
        atual = atual.expression;
      } else {
        const inicial = ts.isIdentifier(atual) && !vistos.has(atual.text) ? iniciais.get(atual.text) : undefined;
        if (inicial === undefined) return null;
        vistos.add(atual.getText(fonte));
        atual = inicial;
      }
    }
  };
  const linhaDe = (no: ts.Node) => fonte.getLineAndCharacterOfPosition(no.getStart()).line + 1;
  const visitar = (no: ts.Node): void => {
    if (ts.isCallExpression(no) && ts.isPropertyAccessExpression(no.expression)) {
      const metodo = no.expression.name.text;
      if (metodo === "rpc") {
        achadas.push(`rpc (linha ${linhaDe(no)}): a cerca não vê o que a função escreve`);
      } else if (ESCRITAS.has(metodo)) {
        const tabela = tabelaDaCadeia(no.expression.expression, new Set());
        if (tabela !== null && (TABELAS_DA_CONVERSA.has(tabela) || tabela === TABELA_DESCONHECIDA)) {
          achadas.push(`${metodo} em ${tabela} (linha ${linhaDe(no)})`);
        }
      }
    }
    ts.forEachChild(no, visitar);
  };
  visitar(fonte);
  return achadas;
}

type Modulo = { arquivo: string; texto: string };

/** O arquivo do repo que o módulo é (`.ts`, `.tsx` ou o índice da pasta), ou null: pacote. */
function arquivoDoModulo(modulo: string): string | null {
  return [`${modulo}.ts`, `${modulo}.tsx`, `${modulo}/index.ts`, `${modulo}/index.tsx`].find((c) => existsSync(c)) ?? null;
}

function alcancados(inicio: readonly Modulo[]): Array<Modulo & { cadeia: string[] }> {
  const fila = inicio.map((m) => ({ ...m, cadeia: [m.arquivo] }));
  const vistos = new Set(fila.map((m) => m.arquivo));
  for (const atual of fila) {
    for (const mod of modulosImportados(atual.texto)) {
      const arquivo = arquivoDoModulo(moduloNoRepo(atual.arquivo, mod));
      if (arquivo === null || vistos.has(arquivo)) continue;
      vistos.add(arquivo);
      fila.push({ arquivo, texto: readFileSync(arquivo, "utf8"), cadeia: [...atual.cadeia, arquivo] });
    }
  }
  return fila;
}

function violacoesDeEnvio(alcance: ReturnType<typeof alcancados>): string[] {
  return alcance.flatMap((m) => importsDeQuemEnvia(m.arquivo, m.texto).map((mod) => `${m.cadeia.join(" → ")} → ${mod}`));
}

function violacoesDeEscrita(alcance: ReturnType<typeof alcancados>): string[] {
  return alcance.flatMap((m) =>
    [...escritasNaConversa(m.texto), ...escritasEmSqlCru(m.texto)].map((e) => `${m.cadeia.join(" → ")}: ${e}`),
  );
}

/** As três colunas num módulo do Jev: identificador, texto inteiro ou dentro de um texto. */
function colunasQueCalam(texto: string): string[] {
  const noCodigo = tokensDoCodigo(texto).filter((t) => COLUNAS_QUE_CALAM.test(t));
  const nosTextos = textosDoCodigo(texto).flatMap((t) => {
    const achado = COLUNAS_NO_TEXTO.exec(t);
    return achado ? [achado[1]!] : [];
  });
  return [...new Set([...noCodigo, ...nosTextos])];
}

const modulosDoJev: Modulo[] = arquivosDeCodigo(["lib/ai/decisao"]).map((abs) => ({
  arquivo: caminhoRelativo(abs),
  texto: readFileSync(abs, "utf8"),
}));
const alcanceDoJev = alcancados(modulosDoJev);

const COLA_DOS_PEDIDOS = "workers/ai-sentiment-worker.pedidos.ts";
const LEITORES_DA_REGRA_DE_HOJE = new Set([
  // O corpo de uma mensagem como o turno o lê (a transcrição de um áudio): a
  // regra de hoje roda sobre ele nas mensagens da rajada. Função pura.
  "corpoDaMensagem",
  "detectHumanHandoffRequest",
  "isLeadInHandoff",
  "matchesHandoffKeyword",
  "palavrasDePassagem",
]);

function importsDaCola(arquivo: string, texto: string): { proibidos: string[]; semOsLeitores: string } {
  const fonte = fonteDe(texto);
  const proibidos: string[] = [];
  const permitidos: Array<[number, number]> = [];
  for (const no of fonte.statements) {
    if (!ts.isImportDeclaration(no) || no.importClause?.isTypeOnly === true || !ts.isStringLiteral(no.moduleSpecifier)) continue;
    const mod = no.moduleSpecifier.text;
    if (!QUEM_ENVIA.some((r) => r.test(moduloNoRepo(arquivo, mod)))) continue;
    const ligacoes = no.importClause?.namedBindings;
    const nomes =
      ligacoes && ts.isNamedImports(ligacoes) && !no.importClause?.name
        ? ligacoes.elements.filter((el) => !el.isTypeOnly).map((el) => (el.propertyName ?? el.name).text)
        : null;
    if (nomes !== null && nomes.every((n) => LEITORES_DA_REGRA_DE_HOJE.has(n))) {
      permitidos.push([no.getStart(fonte), no.getEnd()]);
    } else {
      proibidos.push(`${mod} ${nomes === null ? "(default ou namespace)" : `{ ${nomes.join(", ")} }`}`);
    }
  }
  let semOsLeitores = texto;
  for (const [ini, fim] of permitidos.reverse()) semOsLeitores = semOsLeitores.slice(0, ini) + semOsLeitores.slice(fim);
  return { proibidos, semOsLeitores };
}

/** Tudo o que reprova a cola: import além dos leitores, envio e escrita no que ela alcança. */
function violacoesDaCola(texto: string): string[] {
  const { proibidos, semOsLeitores } = importsDaCola(COLA_DOS_PEDIDOS, texto);
  const alcance = alcancados([{ arquivo: COLA_DOS_PEDIDOS, texto: semOsLeitores }]);
  return [...proibidos.map((p) => `import além dos leitores: ${p}`), ...violacoesDeEnvio(alcance), ...violacoesDeEscrita(alcance)];
}

const textoDaCola = readFileSync(COLA_DOS_PEDIDOS, "utf8");

describe("o Jev nunca cala, bloqueia nem responde o cliente", () => {
  it("a varredura enxerga os módulos do Jev (controle positivo)", () => {
    const arquivos = modulosDoJev.map((m) => m.arquivo);
    expect(arquivos).toContain("lib/ai/decisao/clima.ts");
    expect(arquivos).toContain("lib/ai/decisao/aviso.ts");
    // Os pedidos do cliente: o módulo do Jev mais perto de passar e de bloquear.
    expect(arquivos).toContain("lib/ai/decisao/pedidos.ts");
    expect(arquivos.some((a) => a.endsWith(".test.ts")), "teste não é módulo do Jev").toBe(false);
  });

  it("os três detectores acusam o que devem, e só isso (sabotagem sintética)", () => {
    expect(tokensDoCodigo(`// nunca escreve force_human\nconst x = 1;`).some((t) => COLUNAS_QUE_CALAM.test(t))).toBe(false);
    expect(tokensDoCodigo(`db.update({ force_human: true })`).some((t) => COLUNAS_QUE_CALAM.test(t))).toBe(true);
    expect(tokensDoCodigo(`db.update({ "bot_silenced_until": agora })`).some((t) => COLUNAS_QUE_CALAM.test(t))).toBe(true);

    expect(modulosImportados(`import { enviar } from "@/lib/waha/send";`)).toEqual(["@/lib/waha/send"]);
    expect(modulosImportados(`const m = await import('@/lib/email/roteador');`)).toEqual(["@/lib/email/roteador"]);
    // O caminho relativo alcança o mesmo remetente que o alias (achado da revisão:
    // só o `@/` era visto, e `../../waha/send` passava verde).
    const doJev = "lib/ai/decisao/qualquer.ts";
    expect(importsDeQuemEnvia(doJev, `import * as e from "../../waha/send";`)).toEqual(["../../waha/send"]);
    expect(importsDeQuemEnvia(doJev, `export { passar } from "../../escalacao/passagem";`)).toHaveLength(1);
    expect(importsDeQuemEnvia(doJev, `import { x } from "@/lib/waha";`), "o índice da pasta também").toHaveLength(1);
    expect(importsDeQuemEnvia(doJev, `import { medir } from "./cliente";`)).toEqual([]);
    expect(importsDeQuemEnvia(doJev, `import { z } from "zod";`)).toEqual([]);
    expect(importsDeQuemEnvia(doJev, `import type { Envio } from "@/lib/waha/send";`), "tipo não executa").toEqual([]);

    expect(escritasNaConversa(`await admin.from("messages").insert({ body: "oi" });`)).toHaveLength(1);
    expect(escritasNaConversa(`await db.from('conversations').update({ x: 1 }).eq("id", id);`)).toHaveLength(1);
    expect(escritasNaConversa(`await admin.from("agent_inbox_items").insert({ title });`)).toEqual([]);
    expect(escritasNaConversa(`await db.from("messages").select("id").eq("id", id);`)).toEqual([]);
    // A consulta guardada numa variável, a tabela numa variável e a função do banco.
    expect(escritasNaConversa(`const q = admin.from("contacts");\nawait q.update({ x: 1 });`)).toHaveLength(1);
    expect(escritasNaConversa(`const t = "messages";\nawait admin.from(t).insert({ body });`)).toHaveLength(1);
    expect(escritasNaConversa(`await admin.rpc("fn_qualquer", { p: 1 });`)).toHaveLength(1);
    // Um `Set.delete` não é escrita no banco (o aviso tem um).
    expect(escritasNaConversa(`const vistos = new Set<string>();\nvistos.delete(id);`)).toEqual([]);

    // SQL cru pelo `pg.Pool` — o jeito como a onda 2 escreve. Medido pela
    // revisão: os três casos abaixo passavam pelos três detectores antigos.
    const calar = `await pool.query("update public.conversations set bot_silenced_until = now() where id = $1", [id]);`;
    expect(escritasEmSqlCru(calar)).toHaveLength(1);
    expect(colunasQueCalam(calar)).toEqual(["bot_silenced_until"]);
    const bloquear = "await pool.query(`update public.contacts set is_blocked = true where id = ${id}`);";
    expect(escritasEmSqlCru(bloquear)).toHaveLength(1);
    expect(colunasQueCalam(bloquear)).toEqual(["is_blocked"]);
    expect(escritasEmSqlCru("await pool.query(`insert into public.messages (body) values ($1)`, [b]);")).toHaveLength(1);
    expect(escritasEmSqlCru(`await pool.query("delete from messages where id = $1", [id]);`)).toHaveLength(1);
    // O comentário que explica a proibição não reprova, e LER não é escrever.
    expect(escritasEmSqlCru(`// nunca "update public.conversations"\nconst x = 1;`)).toEqual([]);
    expect(escritasEmSqlCru(`await pool.query("select settings from public.organizations where id = $1");`)).toEqual([]);
    expect(escritasEmSqlCru(`await pool.query("select is_blocked from public.contacts where id = $1");`)).toEqual([]);
  });

  it("o SQL cru dos módulos do Jev é lido — e as escritas dele são nas tabelas do Jev (controle positivo)", () => {
    const manipulacao = modulosDoJev.find((m) => m.arquivo === "lib/ai/decisao/manipulacao.ts")!;
    const escritas = textosDoCodigo(manipulacao.texto).filter((t) => /\binsert\s+into\b/i.test(t));
    // Sem este controle, um `textosDoCodigo` quebrado devolveria zero e o caso de baixo passaria vazio.
    expect(escritas.join(" ")).toMatch(/insert into public\.jev_observacoes/);
    expect(escritas.join(" ")).toMatch(/insert into public\.llm_calls/);
    expect(escritasEmSqlCru(manipulacao.texto)).toEqual([]);
  });

  it("os pedidos do cliente escrevem só nas tabelas do Jev e na Central, e não importam a regra que passa a conversa (controle positivo)", () => {
    const pedidos = modulosDoJev.find((m) => m.arquivo === "lib/ai/decisao/pedidos.ts")!;
    expect(pedidos.texto).toMatch(/\.from\("jev_observacoes"\)\.insert\(/);
    expect(pedidos.texto).toMatch(/\.from\("llm_calls"\)\.insert\(/);
    // O efeito de "Avisar a equipe" é UM aviso — a única escrita fora das tabelas do Jev.
    expect(pedidos.texto).toMatch(/\.from\("agent_inbox_items"\)\.insert\(/);
    expect(escritasNaConversa(pedidos.texto)).toEqual([]);
    expect(colunasQueCalam(pedidos.texto)).toEqual([]);
    expect(modulosImportados(pedidos.texto).filter((m) => m.includes("agent-engine/agent"))).toEqual([]);
  });

  it("o import é seguido até quem envia e quem escreve, com a cadeia (sabotagem com código real)", () => {
    const doJev = (texto: string) => alcancados([{ arquivo: "lib/ai/decisao/zz-sabotagem.ts", texto }]);

    // O achado da revisão: o Jev chama o handoff, que cala a conversa e avisa o
    // cliente. O import direto já reprova, e a escrita do handoff aparece junto.
    const handoff = doJev(`import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";`);
    expect(violacoesDeEnvio(handoff)[0]).toBe("lib/ai/decisao/zz-sabotagem.ts → @/lib/ai/handoff/orchestrator");
    expect(
      violacoesDeEscrita(handoff).some((v) => v.startsWith("lib/ai/decisao/zz-sabotagem.ts → lib/ai/handoff/orchestrator.ts: update em conversations")),
      "a escrita de bot_silenced_until mora no módulo importado",
    ).toBe(true);

    // Um intermediário FORA da lista de remetentes, que envia pelo handler: só
    // o segundo salto o alcança.
    const intermediario = doJev(`import * as m from "../../mcp/tools/messages";`);
    expect(violacoesDeEnvio(intermediario)).toContain(
      "lib/ai/decisao/zz-sabotagem.ts → lib/mcp/tools/messages.ts → @/app/api/v1/messages/_handler",
    );

    expect(violacoesDeEnvio(doJev(`import type { HandoffInput } from "@/lib/ai/handoff/orchestrator";`))).toEqual([]);
  });

  it("o alcance do Jev sai da pasta (controle positivo do percurso)", () => {
    const arquivos = alcanceDoJev.map((m) => m.arquivo);
    expect(arquivos).toContain("lib/supabase/admin.ts");
    expect(arquivos.length).toBeGreaterThan(modulosDoJev.length);
  });

  it("toda regra de remetente alcança um remetente que existe (controle de QUEM_ENVIA)", () => {
    const ausentes = REMETENTES_CONHECIDOS.filter((m) => !existsSync(`${m}.ts`) && !existsSync(`${m}.tsx`));
    expect(ausentes, "remetente de controle mudou de lugar — atualize a lista").toEqual([]);
    const semRegra = QUEM_ENVIA.filter((r) => !REMETENTES_CONHECIDOS.some((m) => r.test(m)));
    expect(semRegra.map(String), "regra sem remetente conhecido: não se sabe se ela alcança algo").toEqual([]);
  });

  it("nenhum módulo do Jev toca is_blocked, force_human ou bot_silenced_until", () => {
    const tocam = modulosDoJev.flatMap((m) => {
      const colunas = colunasQueCalam(m.texto);
      return colunas.length > 0 ? [`${m.arquivo}: ${colunas.join(", ")}`] : [];
    });
    expect(tocam, "o Jev só dá o sinal; quem cala, passa ou bloqueia é o mecanismo de sempre").toEqual([]);
  });

  it("nada que o Jev executa importa quem envia mensagem ou passa a conversa", () => {
    expect(violacoesDeEnvio(alcanceDoJev), "o Jev nunca fala com o cliente nem chama uma pessoa por conta própria").toEqual([]);
  });

  it("nada que o Jev executa escreve na mensagem, na conversa ou no contato", () => {
    expect(violacoesDeEscrita(alcanceDoJev)).toEqual([]);
  });

  it("a cola dos pedidos no worker só LÊ a regra de hoje e os fatos do turno — não passa, não bloqueia, não escreve", () => {
    expect(violacoesDaCola(textoDaCola)).toEqual([]);

    // Controle positivo: é a cola de verdade, ela importa do agent-engine (o que
    // a regra 2 pura reprovaria) e a varredura passa pelos módulos que ela chama.
    expect(textoDaCola).toMatch(/import \{ detectHumanHandoffRequest, isLeadInHandoff \} from "@\/lib\/agent-engine\/agent\/human-handoff"/);
    expect(textoDaCola).toMatch(/\.from\("contacts"\)\s*\.select\("is_blocked"\)/);
    expect(importsDaCola(COLA_DOS_PEDIDOS, textoDaCola).semOsLeitores).not.toContain("agent-engine/agent/");
    const alcance = alcancados([{ arquivo: COLA_DOS_PEDIDOS, texto: importsDaCola(COLA_DOS_PEDIDOS, textoDaCola).semOsLeitores }]);
    expect(alcance.map((m) => m.arquivo)).toEqual(
      expect.arrayContaining(["lib/ai/decisao/pedidos.ts", "lib/ai/agents/quem-atende-a-sessao.ts", "lib/opt-out/deteccao.ts"]),
    );
  });

  it("a cola reprova o que a faria agir (sabotagem sobre o texto dela)", () => {
    const comImport = (antes: string, depois: string) => {
      expect(textoDaCola, "o import que a sabotagem troca mudou — atualize o caso").toContain(antes);
      return textoDaCola.replace(antes, depois);
    };
    const leitores = "import { detectHumanHandoffRequest, isLeadInHandoff }";
    const passar = violacoesDaCola(comImport(leitores, "import { detectHumanHandoffRequest, isLeadInHandoff, performHumanHandoff }"));
    expect(passar[0]).toBe(
      "import além dos leitores: @/lib/agent-engine/agent/human-handoff { detectHumanHandoffRequest, isLeadInHandoff, performHumanHandoff }",
    );
    expect(passar).toContain(`${COLA_DOS_PEDIDOS} → lib/agent-engine/agent/human-handoff.ts: SQL cru: update conversations`);
    // O módulo inteiro, sem nomes: não se sabe o que ela chama.
    expect(violacoesDaCola(`${textoDaCola}\nimport * as passagem from "@/lib/agent-engine/agent/human-handoff";`)[0]).toBe(
      "import além dos leitores: @/lib/agent-engine/agent/human-handoff (default ou namespace)",
    );
    // Outro remetente, por outro caminho.
    expect(violacoesDaCola(`${textoDaCola}\nimport { triggerHandoff } from "@/lib/ai/handoff/orchestrator";`).length).toBeGreaterThan(0);
    // Bloquear o contato, pelo supabase-js e em SQL cru.
    expect(
      violacoesDaCola(`${textoDaCola}\nexport async function z(a: any) { await a.from("contacts").update({ is_blocked: true }).eq("id", "x"); }`),
    ).toEqual([`${COLA_DOS_PEDIDOS}: update em contacts (linha ${textoDaCola.split("\n").length + 1})`]);
    expect(
      violacoesDaCola(`${textoDaCola}\nexport async function z(p: any) { await p.query("update public.conversations set bot_silenced_until = 'infinity'"); }`),
    ).toEqual([`${COLA_DOS_PEDIDOS}: SQL cru: update public.conversations`]);
  });
});
