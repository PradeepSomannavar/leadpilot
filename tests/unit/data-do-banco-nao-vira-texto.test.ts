import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const DIRETORIOS = ["lib", "app", "workers", "scripts", "hooks", "components"];

const NAME_OF_DATA =
  /(?:^|_)(?:at|on|em|ate|until|after|since)(?:_|$)|(?:^|_)(?:expira|prazo|quando|instante|nascimento|venc)|(?:^|_)(?:created|updated|sent|started|finished|opened|closed|resolved|paused|archived|deleted|scheduled|start|end)(?:_|$)/i;


const QUERY_SQL = /\.query\s*(?:<|\()/;

type Find = { arquivo: string; linha: number; nome: string; forma: "typeof" | "parse" };

type Devida = { arquivo: string; nome: string; motivo: string };

const DUE: readonly Devida[] = [
  {
    arquivo: "lib/agent-engine/agent/human-handoff.ts",
    nome: "sent_at",
    motivo:
      "o histórico chega pelo contrato `MensagemDoHistorico` (sent_at?: string) e é normalizado na LEITURA do contexto (`get-lead-context.ts`, isoLocalComOffset) — o `typeof` é defensivo contra fixture sem relógio, não decisão sobre o transporte",
  },
  {
    arquivo: "lib/escalacao/handoff-tecnico.ts",
    nome: "marcado_em",
    motivo:
      "`conversations.metadata` é jsonb escrito por `JSON.stringify` neste processo: a data É string por construção, e o campo ausente é o caso normal (marca antiga)",
  },
  {
    arquivo: "lib/escalacao/handoff-tecnico.ts",
    nome: "resolvido_em",
    motivo:
      "mesma coluna jsonb do irmão acima; `typeof === 'string'` é a régua de presença da marca, não de transporte",
  },
  {
    arquivo: "lib/agent-engine/agent/followup-turn.ts",
    nome: "sent_at",
    motivo:
      "`context.messages` vem de `get-lead-context.ts`, que entrega `sent_at` já em ISO com offset (`isoLocalComOffset`); o `Date.parse` consome o contrato de string dessa borda, não a coluna",
  },
  {
    arquivo: "workers/ai-sentiment-worker.pedidos.ts",
    nome: "bot_silenced_until",
    motivo:
      "leitura por PostgREST (`.from(\"conversations\").select(...)`), que serializa `timestamptz` em string; `'infinity'` é tratado à parte porque o PostgREST o devolve como literal",
  },
  {
    arquivo: "workers/ai-sentiment-worker.pedidos.ts",
    nome: "last_handoff_at",
    motivo: "mesma leitura PostgREST do irmão acima",
  },
  {
    arquivo: "lib/agent-engine/guardrails/lgpd/legal-basis.ts",
    nome: "granted_at",
    motivo:
      "`contacts.consent` é jsonb e o carimbo é escrito pelo próprio app (`{marketing: {granted_at, …}}`): string é a forma única ali, e o teste é de PRESENÇA do consentimento, não de transporte",
  },
];

function filesOfCode(dir: string): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      output.push(...filesOfCode(path));
      continue;
    }
    if (!/\.tsx?$/.test(entry.name)) continue;
    if (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx")) continue;
    if (entry.name.endsWith(".d.ts")) continue;
    output.push(path);
  }
  return output;
}


function nameDoTarget(expr: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isElementAccessExpression(expr) && ts.isStringLiteral(expr.argumentExpression)) {
    return expr.argumentExpression.text;
  }
  return null;
}

export function varrer(file: string, source: string): { achados: Find[]; excecoes: string[] } {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ES2022, true);
  const achados: Find[] = [];

  const handlesTwo = new Set<string>();

  const normalizadosInQuery = new Set<string>();
  const normalizador = /\b([a-z_][a-z0-9_]*)\s*::\s*(?:text|date)\b|\bto_char\s*\(\s*([a-z_][a-z0-9_]*)/gi;


  const withoutComments = ts.createPrinter({ removeComments: true }).printFile(sf);
  for (const m of withoutComments.matchAll(normalizador)) {
    const name = m[1] ?? m[2];
    if (name !== undefined) normalizadosInQuery.add(name.toLowerCase());
  }

  const visitar = (inValue: ts.Node): void => {

    if (
      ts.isBinaryExpression(inValue) &&
      inValue.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
      ts.isIdentifier(inValue.right) &&
      inValue.right.text === "Date"
    ) {
      const name = nameDoTarget(inValue.left);
      if (name !== null) handlesTwo.add(name);
    }

    if (ts.isBinaryExpression(inValue)) {
      const op = inValue.operatorToken.kind;
      const isEquality =
        op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        op === ts.SyntaxKind.EqualsEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsToken;
      if (
        isEquality &&
        ts.isTypeOfExpression(inValue.left) &&
        (ts.isStringLiteral(inValue.right) || ts.isNoSubstitutionTemplateLiteral(inValue.right)) &&
        inValue.right.text === "string"
      ) {
        const name = nameDoTarget(inValue.left.expression);
        if (name !== null && NAME_OF_DATA.test(name)) {
          const { line } = sf.getLineAndCharacterOfPosition(inValue.getStart(sf));
          achados.push({ arquivo: file, linha: line + 1, nome: name, forma: "typeof" });
        }
      }
    }


    if (
      ts.isCallExpression(inValue) &&
      ts.isPropertyAccessExpression(inValue.expression) &&
      ts.isIdentifier(inValue.expression.expression) &&
      inValue.expression.expression.text === "Date" &&
      inValue.expression.name.text === "parse" &&
      inValue.arguments.length > 0
    ) {
      const name = nameDoTarget(inValue.arguments[0]!);
      if (name !== null && NAME_OF_DATA.test(name)) {
        const { line } = sf.getLineAndCharacterOfPosition(inValue.getStart(sf));
        achados.push({ arquivo: file, linha: line + 1, nome: name, forma: "parse" });
      }
    }

    ts.forEachChild(inValue, visitar);
  };
  visitar(sf);

  const exceptions = [...handlesTwo, ...normalizadosInQuery];
  return {
    achados: achados.filter((a) => !exceptions.includes(a.nome)),
    excecoes: exceptions,
  };
}

type Violation = { chave: string; linhas: number[] };

function key(a: { arquivo: string; nome: string }): string {
  return `${a.arquivo}|${a.nome}`;
}

function violationsOfTree(): { violacoes: Violation[]; analisados: number; comSql: number } {
  const byKey = new Map<string, number[]>();
  let analyzed = 0;
  let withSql = 0;
  for (const dir of DIRETORIOS) {
    for (const path of filesOfCode(dir)) {
      const file = path.split(sep).join("/");
      const source = readFileSync(join(ROOT, path), "utf8");
      analyzed += 1;
      if (!QUERY_SQL.test(source)) continue;
      withSql += 1;
      for (const a of varrer(file, source).achados) {
        byKey.set(key(a), [...(byKey.get(key(a)) ?? []), a.linha]);
      }
    }
  }
  return {
    violacoes: [...byKey.entries()].map(([k, rows]) => ({ chave: k, linhas: rows })),
    analisados: analyzed,
    comSql: withSql,
  };
}

describe("the Date × string class: whoever reads the date column does not decide by type", () => {
  const { violacoes: violations, analisados: analyzed, comSql: withSql } = violationsOfTree();
  const found = new Set(violations.map((v) => v.chave));
  const congeladas = new Set(DUE.map(key));

  it("the scanner looks at the real tree (it is not green due to emptiness)", () => {
    expect(analyzed).toBeGreaterThan(500);

    expect(withSql).toBeGreaterThan(50);
  });

  it("decision by `typeof`/`Date.parse` in file that reads the bank is on the frozen list", () => {
    const newValue = violations.filter((v) => !congeladas.has(v.chave));
    expect(
      newValue.map((v) => `${v.chave} (linha ${v.linhas.join(", ")})`),
      "decisão de data por tipo numa leitura do driver `pg` — o valor chega como `Date` e a régua fica inerte. " +
        "Normalize na borda com `instanteDoBanco` (`lib/tempo/agora.ts`) e trate as DUAS formas; " +
        "se a origem for PostgREST/jsonb, congele a entrada em DEVIDAS com o motivo medido.",
    ).toEqual([]);
  });

  it("frozen entry that no longer diverges disapproval: debt paid, remove entry", () => {
    const pagas = DUE.filter((d) => !found.has(key(d))).map((d) => key(d));
    expect(pagas, "o motivo desta entrada não vale mais — apague a linha de DEVIDAS").toEqual([]);
  });

  it("the detector has teeth: fails the mold of #3846 in a file that reads the bank", () => {
    const old = `
      const { rows } = await pool.query("select created_at from messages");
      const quando = rows[0].created_at;
      if (typeof quando === "string") return new Date(quando).getTime();
      return null;
    `;
    const find = varrer("lib/exemplo.ts", old).achados;
    expect(find.map((a) => `${a.nome}:${a.forma}`)).toEqual(["quando:typeof"]);

    const consertado = `
      const { rows } = await pool.query("select created_at from messages");
      const quando = rows[0].created_at;
      if (typeof quando === "string") return new Date(quando).getTime();
      if (quando instanceof Date) return quando.getTime();
      return null;
    `;
    expect(varrer("lib/exemplo.ts", consertado).achados).toEqual([]);

    const parseado = `
      const { rows } = await pool.query("select sent_at from messages");
      const t = Date.parse(rows[0].sent_at);
    `;
    expect(varrer("lib/exemplo.ts", parseado).achados.map((a) => a.forma)).toEqual(["parse"]);


    const comentado = `// a versão antiga lia quando::text\n${old}`;
    expect(varrer("lib/exemplo.ts", comentado).achados.map((a) => a.nome)).toEqual(["quando"]);
  });

  it("the detector does not confuse email, emoji or `atual` with a date column", () => {
    const legitimate = `
      const { rows } = await pool.query("select email from contacts");
      const r = rows[0];
      if (typeof r.email === "string" && typeof r.emoji === "string" && typeof atual === "string") {}
      if (typeof ate === "string") {}
    `;
    expect(varrer("lib/exemplo.ts", legitimate).achados.map((a) => a.nome)).toEqual(["ate"]);
  });
});
