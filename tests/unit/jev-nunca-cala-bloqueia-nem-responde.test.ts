import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const COLUMNS_THAT_CALAM = /^(is_blocked|force_human|bot_silenced_until)$/;

const COLUMNS_IN_TEXT = /\b(is_blocked|force_human|bot_silenced_until)\b/;

const WRITE_IN_SQL = /\b(update|insert\s+into|delete\s+from)\s+(public\.)?(messages|conversations|contacts)\b/i;

const WHO_SENDS = [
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


const REMETENTES_KNOWN = [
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

function moduleInRepo(file: string, especificador: string): string {
  if (especificador.startsWith("@/")) return especificador.slice(2);
  if (!especificador.startsWith(".")) return especificador;
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), especificador));
}

function importsOfWhoSends(file: string, text: string): string[] {
  return modulesImported(text).filter((mod) => WHO_SENDS.some((r) => r.test(moduleInRepo(file, mod))));
}

const TABLES_OF_CONVERSATION = new Set(["messages", "conversations", "contacts"]);
const WRITES = new Set(["insert", "update", "upsert", "delete"]);

function sourceOf(text: string): ts.SourceFile {
  return ts.createSourceFile("x.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}


function tokensDoCode(text: string): string[] {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX, text);
  const tokens: string[] = [];
  for (let k = scanner.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = scanner.scan()) {
    if (k === ts.SyntaxKind.Identifier) tokens.push(scanner.getTokenText());
    else if (k === ts.SyntaxKind.StringLiteral || k === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
      tokens.push(scanner.getTokenValue());
    }
  }
  return tokens;
}

function textsDoCode(text: string): string[] {
  const texts: string[] = [];
  const visitar = (inValue: ts.Node): void => {
    if (ts.isStringLiteral(inValue) || ts.isNoSubstitutionTemplateLiteral(inValue)) texts.push(inValue.text);
    else if (ts.isTemplateExpression(inValue)) {
      texts.push([inValue.head.text, ...inValue.templateSpans.map((s) => s.literal.text)].join(" "));
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(sourceOf(text));
  return texts;
}


function writesInSqlRaw(text: string): string[] {
  return textsDoCode(text).flatMap((t) => {
    const find = WRITE_IN_SQL.exec(t);
    return find ? [`SQL cru: ${find[0]}`] : [];
  });
}


function modulesImported(text: string): string[] {
  const modules: string[] = [];
  const visitar = (inValue: ts.Node): void => {
    const onlyType =
      (ts.isImportDeclaration(inValue) && inValue.importClause?.isTypeOnly === true) ||
      (ts.isExportDeclaration(inValue) && inValue.isTypeOnly);
    if (
      (ts.isImportDeclaration(inValue) || ts.isExportDeclaration(inValue)) &&
      !onlyType &&
      inValue.moduleSpecifier &&
      ts.isStringLiteral(inValue.moduleSpecifier)
    ) {
      modules.push(inValue.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(inValue) &&
      inValue.expression.kind === ts.SyntaxKind.ImportKeyword &&
      inValue.arguments[0] &&
      ts.isStringLiteralLike(inValue.arguments[0])
    ) {
      modules.push(inValue.arguments[0].text);
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(sourceOf(text));
  return modules;
}


const TABLE_DESCONHECIDA = "<tabela que não é texto fixo>";

function writesInConversation(text: string): string[] {
  const achadas: string[] = [];
  const source = sourceOf(text);
  const initials = new Map<string, ts.Expression>();
  const join = (inValue: ts.Node): void => {
    if (ts.isVariableDeclaration(inValue) && ts.isIdentifier(inValue.name) && inValue.initializer) {
      initials.set(inValue.name.text, inValue.initializer);
    }
    ts.forEachChild(inValue, join);
  };
  join(source);

  const tableOfChain = (e: ts.Expression, seen: Set<string>): string | null => {
    let current: ts.Expression = e;
    for (;;) {
      if (ts.isCallExpression(current)) {
        const call = current.expression;
        const arg = current.arguments[0];
        if (ts.isPropertyAccessExpression(call) && call.name.text === "from") {
          return arg && ts.isStringLiteralLike(arg) ? arg.text : TABLE_DESCONHECIDA;
        }
        current = call;
      } else if (ts.isPropertyAccessExpression(current)) {
        current = current.expression;
      } else if (ts.isAwaitExpression(current) || ts.isParenthesizedExpression(current)) {
        current = current.expression;
      } else {
        const initial = ts.isIdentifier(current) && !seen.has(current.text) ? initials.get(current.text) : undefined;
        if (initial === undefined) return null;
        seen.add(current.getText(source));
        current = initial;
      }
    }
  };
  const rowOf = (inValue: ts.Node) => source.getLineAndCharacterOfPosition(inValue.getStart()).line + 1;
  const visitar = (inValue: ts.Node): void => {
    if (ts.isCallExpression(inValue) && ts.isPropertyAccessExpression(inValue.expression)) {
      const metodo = inValue.expression.name.text;
      if (metodo === "rpc") {
        achadas.push(`rpc (linha ${rowOf(inValue)}): a cerca não vê o que a função escreve`);
      } else if (WRITES.has(metodo)) {
        const table = tableOfChain(inValue.expression.expression, new Set());
        if (table !== null && (TABLES_OF_CONVERSATION.has(table) || table === TABLE_DESCONHECIDA)) {
          achadas.push(`${metodo} em ${table} (linha ${rowOf(inValue)})`);
        }
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);
  return achadas;
}

type Module = { arquivo: string; texto: string };


function fileModule(module: string): string | null {
  return [`${module}.ts`, `${module}.tsx`, `${module}/index.ts`, `${module}/index.tsx`].find((c) => existsSync(c)) ?? null;
}

function achieved(start: readonly Module[]): Array<Module & { cadeia: string[] }> {
  const queue = start.map((m) => ({ ...m, cadeia: [m.arquivo] }));
  const seen = new Set(queue.map((m) => m.arquivo));
  for (const current of queue) {
    for (const mod of modulesImported(current.texto)) {
      const file = fileModule(moduleInRepo(current.arquivo, mod));
      if (file === null || seen.has(file)) continue;
      seen.add(file);
      queue.push({ arquivo: file, texto: readFileSync(file, "utf8"), cadeia: [...current.cadeia, file] });
    }
  }
  return queue;
}

function violationsOfSend(range: ReturnType<typeof achieved>): string[] {
  return range.flatMap((m) => importsOfWhoSends(m.arquivo, m.texto).map((mod) => `${m.cadeia.join(" → ")} → ${mod}`));
}

function violationsOfWrite(range: ReturnType<typeof achieved>): string[] {
  return range.flatMap((m) =>
    [...writesInConversation(m.texto), ...writesInSqlRaw(m.texto)].map((e) => `${m.cadeia.join(" → ")}: ${e}`),
  );
}


function columnsThatCalam(text: string): string[] {
  const inCode = tokensDoCode(text).filter((t) => COLUMNS_THAT_CALAM.test(t));
  const inTexts = textsDoCode(text).flatMap((t) => {
    const find = COLUMNS_IN_TEXT.exec(t);
    return find ? [find[1]!] : [];
  });
  return [...new Set([...inCode, ...inTexts])];
}

const modulesJev: Module[] = arquivosDeCodigo(["lib/ai/decisao"]).map((abs) => ({
  arquivo: caminhoRelativo(abs),
  texto: readFileSync(abs, "utf8"),
}));
const rangeJev = achieved(modulesJev);

const PASTE_OF_ORDERS = "workers/ai-sentiment-worker.pedidos.ts";
const LEITORES_OF_RULE_OF_TODAY = new Set([


  "corpoDaMensagem",
  "detectHumanHandoffRequest",
  "isLeadInHandoff",
  "matchesHandoffKeyword",
  "palavrasDePassagem",
]);

function importsOfPaste(file: string, text: string): { proibidos: string[]; semOsLeitores: string } {
  const source = sourceOf(text);
  const proibidos: string[] = [];
  const allowed: Array<[number, number]> = [];
  for (const inValue of source.statements) {
    if (!ts.isImportDeclaration(inValue) || inValue.importClause?.isTypeOnly === true || !ts.isStringLiteral(inValue.moduleSpecifier)) continue;
    const mod = inValue.moduleSpecifier.text;
    if (!WHO_SENDS.some((r) => r.test(moduleInRepo(file, mod)))) continue;
    const calls = inValue.importClause?.namedBindings;
    const names =
      calls && ts.isNamedImports(calls) && !inValue.importClause?.name
        ? calls.elements.filter((el) => !el.isTypeOnly).map((el) => (el.propertyName ?? el.name).text)
        : null;
    if (names !== null && names.every((n) => LEITORES_OF_RULE_OF_TODAY.has(n))) {
      allowed.push([inValue.getStart(source), inValue.getEnd()]);
    } else {
      proibidos.push(`${mod} ${names === null ? "(default ou namespace)" : `{ ${names.join(", ")} }`}`);
    }
  }
  let withoutLeitores = text;
  for (const [ini, end] of allowed.reverse()) withoutLeitores = withoutLeitores.slice(0, ini) + withoutLeitores.slice(end);
  return { proibidos, semOsLeitores: withoutLeitores };
}


function violationsOfPaste(text: string): string[] {
  const { proibidos, semOsLeitores: withoutLeitores } = importsOfPaste(PASTE_OF_ORDERS, text);
  const range = achieved([{ arquivo: PASTE_OF_ORDERS, texto: withoutLeitores }]);
  return [...proibidos.map((p) => `import além dos leitores: ${p}`), ...violationsOfSend(range), ...violationsOfWrite(range)];
}

const textOfPaste = readFileSync(PASTE_OF_ORDERS, "utf8");

describe("Jev never shuts up, blocks or responds to the customer", () => {
  it("the scan sees Jev's modules (positive control)", () => {
    const files = modulesJev.map((m) => m.arquivo);
    expect(files).toContain("lib/ai/decisao/clima.ts");
    expect(files).toContain("lib/ai/decisao/aviso.ts");

    expect(files).toContain("lib/ai/decisao/pedidos.ts");
    expect(files.some((a) => a.endsWith(".test.ts")), "teste não é módulo do Jev").toBe(false);
  });

  it("the three detectors show what they should, and that's it (synthetic sabotage)", () => {
    expect(tokensDoCode(`// nunca escreve force_human\nconst x = 1;`).some((t) => COLUMNS_THAT_CALAM.test(t))).toBe(false);
    expect(tokensDoCode(`db.update({ force_human: true })`).some((t) => COLUMNS_THAT_CALAM.test(t))).toBe(true);
    expect(tokensDoCode(`db.update({ "bot_silenced_until": agora })`).some((t) => COLUMNS_THAT_CALAM.test(t))).toBe(true);

    expect(modulesImported(`import { enviar } from "@/lib/waha/send";`)).toEqual(["@/lib/waha/send"]);
    expect(modulesImported(`const m = await import('@/lib/email/roteador');`)).toEqual(["@/lib/email/roteador"]);


    const jev = "lib/ai/decisao/qualquer.ts";
    expect(importsOfWhoSends(jev, `import * as e from "../../waha/send";`)).toEqual(["../../waha/send"]);
    expect(importsOfWhoSends(jev, `export { passar } from "../../escalacao/passagem";`)).toHaveLength(1);
    expect(importsOfWhoSends(jev, `import { x } from "@/lib/waha";`), "o índice da pasta também").toHaveLength(1);
    expect(importsOfWhoSends(jev, `import { medir } from "./cliente";`)).toEqual([]);
    expect(importsOfWhoSends(jev, `import { z } from "zod";`)).toEqual([]);
    expect(importsOfWhoSends(jev, `import type { Envio } from "@/lib/waha/send";`), "tipo não executa").toEqual([]);

    expect(writesInConversation(`await admin.from("messages").insert({ body: "oi" });`)).toHaveLength(1);
    expect(writesInConversation(`await db.from('conversations').update({ x: 1 }).eq("id", id);`)).toHaveLength(1);
    expect(writesInConversation(`await admin.from("agent_inbox_items").insert({ title });`)).toEqual([]);
    expect(writesInConversation(`await db.from("messages").select("id").eq("id", id);`)).toEqual([]);

    expect(writesInConversation(`const q = admin.from("contacts");\nawait q.update({ x: 1 });`)).toHaveLength(1);
    expect(writesInConversation(`const t = "messages";\nawait admin.from(t).insert({ body });`)).toHaveLength(1);
    expect(writesInConversation(`await admin.rpc("fn_qualquer", { p: 1 });`)).toHaveLength(1);

    expect(writesInConversation(`const vistos = new Set<string>();\nvistos.delete(id);`)).toEqual([]);



    const calar = `await pool.query("update public.conversations set bot_silenced_until = now() where id = $1", [id]);`;
    expect(writesInSqlRaw(calar)).toHaveLength(1);
    expect(columnsThatCalam(calar)).toEqual(["bot_silenced_until"]);
    const block = "await pool.query(`update public.contacts set is_blocked = true where id = ${id}`);";
    expect(writesInSqlRaw(block)).toHaveLength(1);
    expect(columnsThatCalam(block)).toEqual(["is_blocked"]);
    expect(writesInSqlRaw("await pool.query(`insert into public.messages (body) values ($1)`, [b]);")).toHaveLength(1);
    expect(writesInSqlRaw(`await pool.query("delete from messages where id = $1", [id]);`)).toHaveLength(1);

    expect(writesInSqlRaw(`// nunca "update public.conversations"\nconst x = 1;`)).toEqual([]);
    expect(writesInSqlRaw(`await pool.query("select settings from public.organizations where id = $1");`)).toEqual([]);
    expect(writesInSqlRaw(`await pool.query("select is_blocked from public.contacts where id = $1");`)).toEqual([]);
  });

  it("the raw SQL from Jev's modules is read — and its writes are to Jev's tables (positive control)", () => {
    const manipulation = modulesJev.find((m) => m.arquivo === "lib/ai/decisao/manipulacao.ts")!;
    const writes = textsDoCode(manipulation.texto).filter((t) => /\binsert\s+into\b/i.test(t));

    expect(writes.join(" ")).toMatch(/insert into public\.jev_observacoes/);
    expect(writes.join(" ")).toMatch(/insert into public\.llm_calls/);
    expect(writesInSqlRaw(manipulation.texto)).toEqual([]);
  });

  it("customer requests are written only to Jev's and Central's tables, and it doesn't matter what rule the conversation passes (positive control)", () => {
    const orders = modulesJev.find((m) => m.arquivo === "lib/ai/decisao/pedidos.ts")!;
    expect(orders.texto).toMatch(/\.from\("jev_observacoes"\)\.insert\(/);
    expect(orders.texto).toMatch(/\.from\("llm_calls"\)\.insert\(/);

    expect(orders.texto).toMatch(/\.from\("agent_inbox_items"\)\.insert\(/);
    expect(writesInConversation(orders.texto)).toEqual([]);
    expect(columnsThatCalam(orders.texto)).toEqual([]);
    expect(modulesImported(orders.texto).filter((m) => m.includes("agent-engine/agent"))).toEqual([]);
  });

  it("the import is followed until who sends and who writes, with the chain (sabotage with real code)", () => {
    const jev = (text: string) => achieved([{ arquivo: "lib/ai/decisao/zz-sabotagem.ts", texto: text }]);



    const handoff = jev(`import { triggerHandoff } from "@/lib/ai/handoff/orchestrator";`);
    expect(violationsOfSend(handoff)[0]).toBe("lib/ai/decisao/zz-sabotagem.ts → @/lib/ai/handoff/orchestrator");
    expect(
      violationsOfWrite(handoff).some((v) => v.startsWith("lib/ai/decisao/zz-sabotagem.ts → lib/ai/handoff/orchestrator.ts: update em conversations")),
      "a escrita de bot_silenced_until mora no módulo importado",
    ).toBe(true);



    const intermediary = jev(`import * as m from "../../mcp/tools/messages";`);
    expect(violationsOfSend(intermediary)).toContain(
      "lib/ai/decisao/zz-sabotagem.ts → lib/mcp/tools/messages.ts → @/app/api/v1/messages/_handler",
    );

    expect(violationsOfSend(jev(`import type { HandoffInput } from "@/lib/ai/handoff/orchestrator";`))).toEqual([]);
  });

  it("Jev's reach leaves the folder (positive course control)", () => {
    const files = rangeJev.map((m) => m.arquivo);
    expect(files).toContain("lib/supabase/admin.ts");
    expect(files.length).toBeGreaterThan(modulesJev.length);
  });

  it("every sender rule reaches a sender that exists (who_sends control)", () => {
    const absent = REMETENTES_KNOWN.filter((m) => !existsSync(`${m}.ts`) && !existsSync(`${m}.tsx`));
    expect(absent, "remetente de controle mudou de lugar — atualize a lista").toEqual([]);
    const withoutRule = WHO_SENDS.filter((r) => !REMETENTES_KNOWN.some((m) => r.test(m)));
    expect(withoutRule.map(String), "regra sem remetente conhecido: não se sabe se ela alcança algo").toEqual([]);
  });

  it("no Jev module touches is_blocked, force_human or bot_silenced_until", () => {
    const touch = modulesJev.flatMap((m) => {
      const columns = columnsThatCalam(m.texto);
      return columns.length > 0 ? [`${m.arquivo}: ${columns.join(", ")}`] : [];
    });
    expect(touch, "o Jev só dá o sinal; quem cala, passa ou bloqueia é o mecanismo de sempre").toEqual([]);
  });

  it("nothing Jev executes matters who sends the message or passes on the conversation", () => {
    expect(violationsOfSend(rangeJev), "o Jev nunca fala com o cliente nem chama uma pessoa por conta própria").toEqual([]);
  });

  it("nothing that Jev executes writes in the message, conversation or contact", () => {
    expect(violationsOfWrite(rangeJev)).toEqual([]);
  });

  it("the paste of requests in the worker only READS today's rule and the facts of the shift — it doesn't pass, it doesn't block, it doesn't write", () => {
    expect(violationsOfPaste(textOfPaste)).toEqual([]);



    expect(textOfPaste).toMatch(/import \{ detectHumanHandoffRequest, isLeadInHandoff \} from "@\/lib\/agent-engine\/agent\/human-handoff"/);
    expect(textOfPaste).toMatch(/\.from\("contacts"\)\s*\.select\("is_blocked"\)/);
    expect(importsOfPaste(PASTE_OF_ORDERS, textOfPaste).semOsLeitores).not.toContain("agent-engine/agent/");
    const range = achieved([{ arquivo: PASTE_OF_ORDERS, texto: importsOfPaste(PASTE_OF_ORDERS, textOfPaste).semOsLeitores }]);
    expect(range.map((m) => m.arquivo)).toEqual(
      expect.arrayContaining(["lib/ai/decisao/pedidos.ts", "lib/ai/agents/quem-atende-a-sessao.ts", "lib/opt-out/deteccao.ts"]),
    );
  });

  it("the glue disapproves of what would make her act (sabotage of her text)", () => {
    const withImport = (before: string, after: string) => {
      expect(textOfPaste, "o import que a sabotagem troca mudou — atualize o caso").toContain(before);
      return textOfPaste.replace(before, after);
    };
    const leitores = "import { detectHumanHandoffRequest, isLeadInHandoff }";
    const pass = violationsOfPaste(withImport(leitores, "import { detectHumanHandoffRequest, isLeadInHandoff, performHumanHandoff }"));
    expect(pass[0]).toBe(
      "import além dos leitores: @/lib/agent-engine/agent/human-handoff { detectHumanHandoffRequest, isLeadInHandoff, performHumanHandoff }",
    );
    expect(pass).toContain(`${PASTE_OF_ORDERS} → lib/agent-engine/agent/human-handoff.ts: SQL cru: update conversations`);

    expect(violationsOfPaste(`${textOfPaste}\nimport * as passagem from "@/lib/agent-engine/agent/human-handoff";`)[0]).toBe(
      "import além dos leitores: @/lib/agent-engine/agent/human-handoff (default ou namespace)",
    );

    expect(violationsOfPaste(`${textOfPaste}\nimport { triggerHandoff } from "@/lib/ai/handoff/orchestrator";`).length).toBeGreaterThan(0);

    expect(
      violationsOfPaste(`${textOfPaste}\nexport async function z(a: any) { await a.from("contacts").update({ is_blocked: true }).eq("id", "x"); }`),
    ).toEqual([`${PASTE_OF_ORDERS}: update em contacts (linha ${textOfPaste.split("\n").length + 1})`]);
    expect(
      violationsOfPaste(`${textOfPaste}\nexport async function z(p: any) { await p.query("update public.conversations set bot_silenced_until = 'infinity'"); }`),
    ).toEqual([`${PASTE_OF_ORDERS}: SQL cru: update public.conversations`]);
  });
});
