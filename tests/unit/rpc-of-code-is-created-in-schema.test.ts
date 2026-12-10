
import { readdirSync, readFileSync, type Dirent } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const DIRS_OF_CODE = ["app", "lib", "workers", "components", "hooks", "scripts"];
const SUPABASE = "supabase";
const BASELINE = "supabase/baseline.sql";

const CONGELADAS: Record<string, { degradacao: string; porque: string }> = {
  jsonb_set_last_alarm_at: {
    degradacao: "lib/lgpd/sla-alarm.ts:203",
    porque:
      "Existe fallback explícito no mesmo `try`: com erro na RPC, o alarme de SLA " +
      "faz o `update` cru em `lgpd_requests` com o filtro de organização na query. " +
      "A chamada é opcional por desenho — o gate não força a criação dela.",
  },
};

const CONTROLS_IN_CODE = [
  "fn_user_role_in_org", // app/api/v1/contacts/_handler.ts
  "fn_conversation_assign", // app/api/v1/conversations/[id]/assign/route.ts
];

const CONTROLS_IN_SCHEMA = [
  ...CONTROLS_IN_CODE,


  "fn_expurgar_auditoria_vencida",
];

type Projections = { codigo: string; comentario: string; texto: string };

type Modo = "codigo" | "linha" | "bloco" | "simples" | "dupla" | "crase" | "dolar";

type Language = "ts" | "sql";

function projetar(source: string, language: Language = "ts"): Projections {
  const code = source.split("");
  const comment = new Array<string>(source.length).fill(" ");
  const text = new Array<string>(source.length).fill(" ");
  let modo: Modo = "codigo";
  let closesDollar = "";

  for (let i = 0; i < source.length; i += 1) {
    const c = source.charAt(i);
    const prox = source.charAt(i + 1);

    if (modo === "codigo") {
      const opensRow = language === "sql" ? c === "-" && prox === "-" : c === "/" && prox === "/";
      if (opensRow) {
        code[i] = " ";
        code[i + 1] = " ";
        comment[i] = c;
        comment[i + 1] = prox;
        modo = "linha";
        i += 1;
        continue;
      }
      if (c === "/" && prox === "*") {
        code[i] = " ";
        code[i + 1] = " ";
        comment[i] = c;
        comment[i + 1] = prox;
        modo = "bloco";
        i += 1;
        continue;
      }
      if (language === "sql") {
        if (c === "$") {
          const closes = /^\$[A-Za-z0-9_]*\$/.exec(source.slice(i))?.[0];
          if (closes) {
            closesDollar = closes;
            modo = "dolar";
            for (let k = 0; k < closes.length; k += 1) {
              text[i + k] = closes.charAt(k);
              code[i + k] = " ";
            }
            i += closes.length - 1;
            continue;
          }
        }
        if (c === "'") {
          modo = "simples";
          code[i] = " ";
          text[i] = c;
        }
        continue;
      }
      if (c === "'") modo = "simples";
      else if (c === '"') modo = "dupla";
      else if (c === "`") modo = "crase";
      if (modo !== "codigo") {
        code[i] = " ";
        text[i] = c;
      }
      continue;
    }

    if (modo === "linha") {
      if (c === "\n") {
        modo = "codigo";
        continue;
      }
      code[i] = " ";
      comment[i] = c;
      continue;
    }

    if (modo === "bloco") {
      if (c === "*" && prox === "/") {
        code[i] = " ";
        code[i + 1] = " ";
        comment[i] = c;
        comment[i + 1] = prox;
        i += 1;
        modo = "codigo";
        continue;
      }


      code[i] = " ";
      comment[i] = c;
      continue;
    }

    if (modo === "dolar") {
      if (source.startsWith(closesDollar, i)) {
        for (let k = 0; k < closesDollar.length; k += 1) {
          text[i + k] = closesDollar.charAt(k);
          code[i + k] = " ";
        }
        i += closesDollar.length - 1;
        modo = "codigo";
        closesDollar = "";
        continue;
      }
      text[i] = c;
      code[i] = " ";
      continue;
    }



    text[i] = c;
    code[i] = " ";
    if (c === "\\" && language === "ts") {
      const escapado = source.charAt(i + 1);
      if (escapado) {
        text[i + 1] = escapado;
        code[i + 1] = " ";
        i += 1;
      }
      continue;
    }
    if (language === "sql" && c === "'" && prox === "'") {
      text[i + 1] = prox;
      code[i + 1] = " ";
      i += 1;
      continue;
    }
    if ((modo === "simples" && c === "'") || (modo === "dupla" && c === '"') || (modo === "crase" && c === "`")) {
      modo = "codigo";
    }
  }

  return { codigo: code.join(""), comentario: comment.join(""), texto: text.join("") };
}

function list(dir: string, extension: RegExp): string[] {
  const achados: string[] = [];
  let entries: Dirent[];
  try {
    entries = readdirSync(path.join(ROOT, dir), { withFileTypes: true });
  } catch {
    return achados;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const relativo = `${dir}/${entry.name}`;
    if (entry.isDirectory()) achados.push(...list(relativo, extension));
    else if (extension.test(entry.name)) achados.push(relativo);
  }
  return achados;
}

function read(relativo: string): string {
  return readFileSync(path.join(ROOT, relativo), "utf8");
}

function rowIn(text: string, position: number): number {
  return text.slice(0, position).split("\n").length;
}

type Call = { nome: string; arquivo: string; linha: number; linhaDaChamada: number };

const RE_OPENS = /\.rpc\s*\(/g;

const DELIMITADORES = ["'", '"', "`"];

function readLiteral(source: string, start: number): string | null {
  const delim = source.charAt(start);
  if (!DELIMITADORES.includes(delim)) return null;
  let name = "";
  for (let i = start + 1; i < source.length; i += 1) {
    const c = source.charAt(i);
    if (c === "\\") {
      name += source.charAt(i + 1);
      i += 1;
      continue;
    }
    if (c === delim) return name.includes("${") ? null : name;
    if (c === "\n") return null;
    name += c;
  }
  return null;
}



function skipComment(source: string, position: number): number {
  if (source.startsWith("//", position)) {
    const end = source.indexOf("\n", position);
    return end === -1 ? source.length : end + 1;
  }
  if (source.startsWith("/*", position)) {
    const end = source.indexOf("*/", position + 2);
    return end === -1 ? source.length : end + 2;
  }
  return position;
}

function scanCode(): { chamadas: Call[]; dinamicas: Call[]; cruas: number } {
  const calls: Call[] = [];
  const dynamic: Call[] = [];
  let cruas = 0;

  for (const file of DIRS_OF_CODE.flatMap((d) => list(d, /\.(ts|tsx)$/))) {
    const source = read(file);
    const { codigo: code } = projetar(source);
    cruas += code.match(RE_OPENS)?.length ?? 0;

    for (const m of code.matchAll(RE_OPENS)) {
      const start = m.index ?? 0;
      const rowOfCall = rowIn(source, start);

      let j = start + m[0].length;
      for (;;) {
        while (j < source.length && /\s/.test(source.charAt(j)) && /\s/.test(code.charAt(j))) j += 1;
        const afterDoComment = skipComment(source, j);
        if (afterDoComment === j) break;
        j = afterDoComment;
      }

      const name = readLiteral(source, j);
      if (name === null) {
        dynamic.push({ arquivo: file, nome: "(dinâmico)", linha: rowIn(source, j), linhaDaChamada: rowOfCall });
        continue;
      }
      calls.push({ arquivo: file, nome: name, linha: rowIn(source, j), linhaDaChamada: rowOfCall });
    }
  }

  return { chamadas: calls, dinamicas: dynamic, cruas };
}

type Declarations = {
  nomes: Set<string>;
  citada: Set<string>;
  colada: Set<string>;
  semEsquema: Set<string>;
  foraDePublic: Set<string>;
};

const RE_DECLARATION = /create\s+(?:or\s+replace\s+)?function\s+([A-Za-z0-9_".]+)\s*\(/gi;

function scanSchema(): Declarations {
  const files = [BASELINE, ...list(`${SUPABASE}/migrations`, /\.sql$/)];
  const d: Declarations = {
    nomes: new Set(),
    citada: new Set(),
    colada: new Set(),
    semEsquema: new Set(),
    foraDePublic: new Set(),
  };

  for (const file of files) {
    const { codigo: code } = projetar(read(file), "sql");
    for (const m of code.matchAll(RE_DECLARATION)) {
      const bruto = m[1] ?? "";
      const parts = bruto.split(".").map((p) => p.replace(/"/g, ""));
      const name = parts[parts.length - 1] ?? "";
      if (!name) continue;
      if (parts.length > 1 && (parts[0] ?? "") !== "public") {
        d.foraDePublic.add(bruto.replace(/"/g, ""));
        continue;
      }
      d.nomes.add(name);
      if (parts.length === 1) d.semEsquema.add(name);
      else if (bruto.includes('"')) d.citada.add(name);
      else d.colada.add(name);
    }
  }

  return d;
}

const { chamadas: calls, dinamicas: dynamic } = scanCode();
const schema = scanSchema();

describe("all `.rpc(\"nome\")` of the code is born in the versioned schema", () => {
  it("positive control: code scanning finds calls that exist", () => {
    expect(calls.length).toBeGreaterThan(100);

    const names = new Set(calls.map((c) => c.nome));
    for (const control of CONTROLS_IN_CODE) {
      expect(
        names.has(control),
        `a varredura não viu \`${control}\`, que é chamada literal no código — o extrator quebrou`,
      ).toBe(true);
    }
  });

  it("positive control: schema scanning finds declarations that exist", () => {
    expect(schema.nomes.size).toBeGreaterThan(100);

    for (const control of CONTROLS_IN_SCHEMA) {
      expect(
        schema.nomes.has(control),
        `\`${control}\` não foi vista no schema — o extrator do .sql quebrou (ou a função foi removida)`,
      ).toBe(true);
    }
  });

  it("control: name between `.rpc(` and the next line continues to be read (site #556)", () => {
    const multiRow = calls.filter((c) => c.linha !== c.linhaDaChamada);
    expect(
      multiRow.length,
      "nenhuma chamada multi-linha foi reconhecida: o `.rpc(` e o nome em linhas diferentes é o formato do #556 e não pode ficar invisível",
    ).toBeGreaterThan(0);
  });

  it("trap (1): mention in comment does not count as call — `//` and `/* */`", () => {
    const names = new Set(calls.map((c) => c.nome));

    const row = read("app/api/v1/admin/dashboard/kpis/route.ts").split("\n")[91] ?? "";
    expect(row, "a menção de controle mudou de lugar — atualize este teste e o cabeçalho").toContain(
      "fn_admin_ai_budget_warning_count",
    );
    expect(row).toContain("//");
    expect(names.has("fn_admin_ai_budget_warning_count")).toBe(false);
    expect(schema.nomes.has("fn_admin_ai_budget_warning_count")).toBe(false);


    const block = read("app/api/v1/agenda/google/callback/route.ts");
    expect(block).toContain("fn_encrypt_oauth");
    const withoutBlock = projetar(block).codigo;
    expect(withoutBlock).not.toContain("fn_encrypt_oauth");
  });

  it("trap (2): cited identifier (`\"public\".\"fn_x\"`) continues to be exercised", () => {
    expect(
      schema.citada.size,
      "nenhuma declaração na forma citada do pg_dump: um extrator que só entenda `public.fn_x(` volta a nascer falso-ausente",
    ).toBeGreaterThan(0);
    expect(schema.colada.size).toBeGreaterThan(0);
  });

  it("the scanner does not eat code: `//` inside string with URL survives", () => {
    const cited: { arquivo: string; linha: number; conteudo: string }[] = [];
    for (const file of DIRS_OF_CODE.flatMap((d) => list(d, /\.(ts|tsx)$/))) {
      if (cited.length >= 5) break;
      const { texto: text, comentario: comment } = projetar(read(file));
      const rowsOfComment = comment.split("\n");
      for (const [i, content] of text.split("\n").entries()) {
        const url = /https:\/\/[^\s"'`)]+/.exec(content)?.[0];
        if (url === undefined) continue;


        expect(
          (rowsOfComment[i] ?? "").includes(url),
          `${file}:${i + 1} — o \`//\` da URL dentro de string virou abertura de comentário`,
        ).toBe(false);
        cited.push({ arquivo: file, linha: i + 1, conteudo: content });
        break;
      }
    }

    expect(cited.length, "nenhuma URL em string para servir de controle").toBeGreaterThan(0);
    for (const { arquivo: file, linha: row, conteudo: content } of cited) {
      expect(
        content.includes("://"),
        `${file}:${row} — o corte descartou o corpo da string`,
      ).toBe(true);
    }
  });

  it("character partition: code, comment and string cover the file once each", () => {
    const sample = [
      ...DIRS_OF_CODE.flatMap((d) => list(d, /\.(ts|tsx)$/)).slice(0, 40),
      BASELINE,
      `${SUPABASE}/migrations/${(list(`${SUPABASE}/migrations`, /\.sql$/)[0] ?? "").split("/").pop() ?? ""}`,
    ];

    for (const file of sample) {
      const source = read(file);
      const { codigo: code, comentario: comment, texto: text } = projetar(source, file.endsWith(".sql") ? "sql" : "ts");
      expect(code.length).toBe(source.length);
      expect(comment.length).toBe(source.length);
      expect(text.length).toBe(source.length);

      let lost = 0;
      let duplicates = 0;
      for (let i = 0; i < source.length; i += 1) {
        const c = source.charAt(i);
        if (c === " " || c === "\n" || c === "\t") continue;
        const owners = [code, comment, text].filter((p) => p.charAt(i) === c).length;
        if (owners === 0) lost += 1;
        if (owners > 1) duplicates += 1;
      }
      expect(`${lost}/${duplicates}`, `${file}: 0/0 — caractere perdido ou contado duas vezes no scanner`).toBe(
        "0/0",
      );
    }
  });

  it("no named name is orphaned from the schema (outside the allowlist)", () => {
    const orfas = calls.filter((c) => !schema.nomes.has(c.nome) && !(c.nome in CONGELADAS));
    if (orfas.length === 0) return;

    const byName = new Map<string, string[]>();
    for (const o of orfas) {
      const sTios = byName.get(o.nome) ?? [];
      sTios.push(`${o.arquivo}:${o.linha}`);
      byName.set(o.nome, sTios);
    }

    const report = [...byName.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, sTios]) => `  ${name}  (${sTios.join(", ")})`)
      .join("\n");

    throw new Error(
      `\n\n${byName.size} nome(s) de \`.rpc()\` sem declaração em \`${BASELINE}\` nem em \`${SUPABASE}/migrations/\`:\n\n` +
        `${report}\n\n` +
        "O PostgREST responde `PGRST202` no clique (function not found) e o erro quase nunca é tratado.\n" +
        "Conserte de um dos dois lados:\n" +
        "  · crie/renomeie a função numa migração, ou\n" +
        "  · aponte a chamada para o nome que existe no schema, ou\n" +
        `  · se a ausência é deliberada e o caminho de degradação está escrito, adicione a entrada em CONGELADAS\n` +
        `    neste arquivo com o motivo e o \`arquivo:linha\` da degradação.\n`,
    );
  });

  it("the allowlist only shrinks: each freeze is still called, still missing, and there's still a reason", () => {
    for (const [name, entry] of Object.entries(CONGELADAS)) {
      const sTios = calls.filter((c) => c.nome === name);
      expect(
        sTios.length,
        `\`${name}\` está na allowlist mas não é mais chamada no código (${DIRS_OF_CODE.join("|")}) — entrada morta, remova`,
      ).toBeGreaterThan(0);

      expect(
        schema.nomes.has(name),
        `\`${name}\` virou função de verdade no schema — remova a entrada da allowlist (ela só encolhe)`,
      ).toBe(false);

      expect(
        entry.porque.trim().length,
        `\`${name}\`: motivo escrito é obrigatório na allowlist, com o motivo e o caminho de degradação`,
      ).toBeGreaterThan(30);

      const citedLocal = /^([\w./[\]-]+\.tsx?):(\d+)$/.exec(entry.degradacao);
      expect(
        citedLocal,
        `\`${name}\`: degradação precisa ser \`arquivo:linha\` (recebido: ${entry.degradacao})`,
      ).not.toBeNull();
      const file = citedLocal?.[1] ?? "";
      const row = Number(citedLocal?.[2] ?? "0");

      expect(
        sTios.some((s) => s.arquivo === file),
        `\`${name}\`: a degradação citada está em ${file}, que não é um dos arquivos que chamam o nome (${sTios
          .map((s) => s.arquivo)
          .join(", ")})`,
      ).toBe(true);

      const total = read(file).split("\n").length;
      expect(
        row,
        `\`${name}\`: ${entry.degradacao} passou do fim do arquivo (${total} linhas) — a citação envelheceu`,
      ).toBeLessThanOrEqual(total);
      expect(row).toBeGreaterThan(0);
    }
  });

  it("gate declares what it does not see: dynamic name remains out of scope", () => {
    expect(
      dynamic.length,
      "nenhuma chamada dinâmica foi classificada: o extrator pode estar lendo variável como literal, ou o sítio documentado no cabeçalho saiu",
    ).toBeGreaterThan(0);
  });
});
