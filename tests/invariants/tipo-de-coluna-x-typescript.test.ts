import { readFileSync, readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";


const RAIZES_OF_TYPE = ["lib", "hooks", "components", "app", "workers"];


const COBERTURAS: Array<{

  tabela: string;

  arquivo: string;

  simbolo: string;
}> = [
  {
    tabela: "ai_provider_credentials_safe",
    arquivo: "hooks/ai/useCredentials.ts",
    simbolo: "CredentialRow",





  },
];

let baselineInMemory: string | null = null;

function baseline(): string {
  if (baselineInMemory === null) {
    try {
      baselineInMemory = readFileSync("supabase/baseline.sql", "utf8");
    } catch {
      throw new Error(
        "extrator de tipo: não consegui ler supabase/baseline.sql. " +
          "O vitest precisa rodar com o repositório como diretório corrente " +
          "(é assim que scripts/test-db.sh o chama). Corrigir o caminho é o " +
          "conserto; abrir exceção NÃO.",
      );
    }
  }
  return baselineInMemory;
}


function blockOfTable(table: string): string | null {
  const head = `CREATE TABLE IF NOT EXISTS "public"."${table}" (`;
  const start = baseline().indexOf(head);
  if (start < 0) return null;
  const end = baseline().indexOf("\n);", start);
  if (end < 0) {
    throw new Error(
      `extrator de tipo: achei o CREATE TABLE de ${table} mas não achei o \\n); ` +
        `que fecha o bloco. O DDL mudou de formato — ensine o extrator.`,
    );
  }
  return baseline().slice(start, end);
}

function sourceOfView(view: string): { tabela: string; colunas: string[] } {
  const re = new RegExp(
    'CREATE OR REPLACE VIEW\\s+(?:"public"\\."(\\w+)"|public\\.(\\w+))' +
      "([\\s\\S]*?)\\bAS\\b([\\s\\S]*?)\\bFROM\\s+(?:\"public\"\\.\"(\\w+)\"|public\\.(\\w+))",
    "gi",
  );
  for (const m of baseline().matchAll(re)) {
    const name = m[1] ?? m[2];
    if (name !== view) continue;
    const selection = (m[4] ?? "").trim().replace(/^select\s+/i, "");
    const table = m[5] ?? m[6];
    if (!table) break;
    const columns = selection
      .split(",")
      .map((c) => c.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
    const notIsColumn = columns.find((c) => !/^[A-Za-z_]\w*$/.test(c));
    if (columns.length === 0 || notIsColumn) {
      throw new Error(
        `extrator de tipo: a view ${view} não é um select por coluna ` +
          `(trecho problemático: ${JSON.stringify(notIsColumn ?? selection.slice(0, 60))}). ` +
          `Sem coluna simples não há tipo para copiar da fonte — ensine o extrator.`,
      );
    }
    return { tabela: table, colunas: columns };
  }
  throw new Error(
    `extrator de tipo: não achei o DDL da view ${view} em supabase/baseline.sql. ` +
      `A view mudou de nome? Corrigir o caminho é o conserto; apagar a cobertura NÃO.`,
  );
}


function columnOfTable(table: string, column: string): { tipo: string; nulo: boolean } {
  const block = blockOfTable(table);
  if (block === null) {
    throw new Error(
      `extrator de tipo: não achei CREATE TABLE de "${table}" no baseline. ` +
        `A tabela sumiu ou mudou de nome? Corrigir a cobertura é o conserto; ` +
        `deixar isto passar em silêncio devolveria "sem tipo" e o par passaria sem ler nada.`,
    );
  }
  const row = block.split("\n").find((l) => l.trimStart().startsWith(`"${column}" `));
  if (!row) {
    throw new Error(
      `extrator de tipo: a coluna "${column}" não existe na tabela ${table} do baseline. ` +
        `Interface declarando campo que o banco não tem — ou a coluna mudou de nome.`,
    );
  }
  const bruto = row.trim().slice(column.length + 3).trim();


  const cut = bruto.search(
    /\s+(?:NOT\s+NULL|NULL|DEFAULT|CONSTRAINT|PRIMARY\s+KEY|UNIQUE|CHECK|REFERENCES|COLLATE|GENERATED)\b/i,
  );
  const type = (cut >= 0 ? bruto.slice(0, cut) : bruto)
    .trim()
    .replace(/,+$/, "")
    .replace(/"/g, "")
    .trim();
  if (!type) {
    throw new Error(`extrator de tipo: ${table}.${column} veio sem tipo — linha: ${row}`);
  }
  return { tipo: type, nulo: !/\bNOT\s+NULL\b/i.test(row) && !/\bPRIMARY\s+KEY\b/i.test(row) };
}


function typeOfColumnInDatabase(table: string, column: string): { tipo: string; nulo: boolean } {
  const direct = blockOfTable(table);
  if (direct === null) {
    const source = sourceOfView(table);
    if (!source.colunas.includes(column)) {
      throw new Error(
        `extrator de tipo: a view ${table} não projeta a coluna "${column}" ` +
          `(projeta: ${source.colunas.join(", ")}). Campo declarado na interface que a ` +
          `view não devolve — o SELECT da tela cairia em undefined.`,
      );
    }
    return columnOfTable(source.tabela, column);
  }
  return columnOfTable(table, column);
}


const SQL_TO_TS: Record<string, string> = {
  text: "string",
  varchar: "string",
  "character varying": "string",
  uuid: "string",
  inet: "string",
  citext: "string",
  name: "string",
  boolean: "boolean",
  smallint: "number",
  integer: "number",
  bigint: "number",
  numeric: "number",
  decimal: "number",
  real: "number",
  "double precision": "number",


  date: "string",
  timestamp: "string",
  "timestamp without time zone": "string",
  timestamptz: "string",
  "timestamp with time zone": "string",
};


function separatesArray(type: string): { base: string; array: boolean } {
  const t = type.trim().replace(/"/g, "").trim();
  if (t.endsWith("[]")) return { base: t.slice(0, -2).trim(), array: true };
  return { base: t, array: false };
}

function typeTsOfDatabase(typeSql: string): string {
  const { base, array } = separatesArray(typeSql);
  const withoutPrecision = base.replace(/\([^)]*\)$/, "").trim();
  const ts = SQL_TO_TS[withoutPrecision];
  if (!ts) {
    throw new Error(
      `extrator de tipo: não sei traduzir o tipo de banco "${typeSql}". ` +
        `Ensinando SQL_PARA_TS é o conserto — devolver vazio compararia por vacuidade ` +
        `e diria que banco e TypeScript concordam sem ter lido nada.`,
    );
  }
  return array ? `${ts}[]` : ts;
}

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}


function bodyOfInterface(source: string, symbol: string): string {
  const without = withoutComments(source);
  const m =
    new RegExp(`interface\\s+${symbol}\\s*(?:extends[^{]*)?\\{`, "s").exec(without) ??
    new RegExp(`type\\s+${symbol}\\s*=\\s*\\{`, "s").exec(without);
  if (!m) {
    throw new Error(
      `extrator de tipo: não achei \`interface ${symbol}\` nem \`type ${symbol} = {\` no ` +
        `arquivo. Mudou de nome ou de arquivo? Corrigir a cobertura é o conserto; ` +
        `apagar a cobertura NÃO — seria trocar o guard pelo defeito.`,
    );
  }
  const start = m.index + m[0].length;
  let level = 1;
  for (let i = start; i < without.length; i++) {
    if (without[i] === "{") level++;
    else if (without[i] === "}") {
      level--;
      if (level === 0) return without.slice(start, i);
    }
  }
  throw new Error(`extrator de tipo: o corpo de ${symbol} não fecha — ensine o extrator.`);
}

function fieldsOfInterface(file: string, symbol: string): Map<string, string> {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    throw new Error(
      `extrator de tipo: não consegui ler ${file} (interface ${symbol}). ` +
        `O arquivo mudou de lugar? Corrigir o caminho é o conserto.`,
    );
  }
  const body = bodyOfInterface(source, symbol);
  const fields = new Map<string, string>();
  for (const m of body.matchAll(/^\s*([A-Za-z_]\w*)\s*\??\s*:\s*([^;\n]+)/gm)) {
    fields.set(m[1]!, m[2]!.trim());
  }
  if (fields.size === 0) {
    throw new Error(
      `extrator de tipo: ${symbol} (${file}) não rendeu campo nenhum. ` +
        `Isto é falha do INSTRUMENTO, não interface vazia.`,
    );
  }
  return fields;
}


const filesByRoot = new Map<string, string[]>();

function filesOfType(root: string): string[] {
  const inCache = filesByRoot.get(root);
  if (inCache) return inCache;
  let list: string[] = [];
  try {
    list = (readdirSync(root, { recursive: true, encoding: "utf8" }) as string[]).filter(
      (r) => r.endsWith(".ts") || r.endsWith(".tsx"),
    );
  } catch {
    list = [];
  }
  filesByRoot.set(root, list);
  return list;
}


function initialsOf(nameConst: string): string | null {
  for (const root of RAIZES_OF_TYPE) {
    for (const rel of filesOfType(root)) {
      const path = `${root}/${rel}`;
      let source: string;
      try {
        source = withoutComments(readFileSync(path, "utf8"));
      } catch {
        continue;
      }
      const decl = new RegExp(`\\b(?:export\\s+)?const\\s+${nameConst}\\s*=`).exec(source);
      if (!decl) continue;
      return initialsUntilPointEComma(source, decl.index + decl[0].length);
    }
  }
  return null;
}

function textExpandido(nameConst: string, viewLocal: Set<string> = new Set()): string {
  if (viewLocal.has(nameConst)) return "";
  viewLocal.add(nameConst);
  const body = initialsOf(nameConst);
  if (body === null) return "";
  let output = body;
  for (const sp of body.matchAll(/\.\.\.([A-Za-z_]\w*)/g)) {
    output += textExpandido(sp[1]!, viewLocal);
  }
  return output;
}


function literalsOfField(nameConst: string, field: string): string[] {
  return [...textExpandido(nameConst).matchAll(new RegExp(`\\b${field}\\s*:\\s*"([^"]*)"`, "g"))].map(
    (x) => x[1]!,
  );
}

function initialsUntilPointEComma(source: string, since: number): string {
  let level = 0;
  for (let i = since; i < source.length; i++) {
    const c = source[i]!;
    if (c === "[" || c === "{" || c === "(") level++;
    else if (c === "]" || c === "}" || c === ")") level--;
    else if (c === ";" && level <= 0) return source.slice(since, i);
  }
  return source.slice(since);
}


function widensMember(id: string, member: string, rhs: string): string {
  if (/^"[^"]*"$/.test(member)) return "string";
  if (/^-?\d+(\.\d+)?$/.test(member)) return "number";


  const t = /^\(typeof\s+(\w+)\)\s*\[\s*number\s*\]\s*\[\s*"(\w+)"\s*\]$/.exec(member);
  if (t) {
    const literals = literalsOfField(t[1]!, t[2]!);
    if (literals.length === 0) {
      throw new Error(
        `extrator de tipo: ${id} deriva de (typeof ${t[1]})[number]["${t[2]}"], mas não ` +
          `achei nenhum literal de ${t[2]} nas constantes citadas. Lista vazia aqui seria ` +
          `comparação por vacuidade — ensine o extrator.`,
      );
    }
    if (literals.every((v) => typeof v === "string")) return "string";
    throw new Error(
      `extrator de tipo: ${id} não é união de string e este extritor não sabe alargar ` +
        `o tipo — ensine, em vez de chutar.`,
    );
  }


  const c = /^typeof\s+(\w+)$/.exec(member);
  if (c) {
    const body = initialsOf(c[1]!)?.trim() ?? null;
    if (body !== null && /^"[^"]*"(\s+as\s+const)?$/.test(body)) return "string";
  }

  throw new Error(
    `extrator de tipo: não sei alargar \`${id}\` (= \`${rhs.slice(0, 80)}\`). ` +
      `Ensinando alargaIdentificador é o conserto: chutar \`string\` faria o par ` +
      `passar por palpite, que é o defeito que este invariante existe para pegar.`,
  );
}

function widensIdentifier(id: string): string {
  if (/^(string|number|boolean)$/.test(id)) return id;
  for (const root of RAIZES_OF_TYPE) {
    for (const rel of filesOfType(root)) {
      const path = `${root}/${rel}`;
      let source: string;
      try {
        source = withoutComments(readFileSync(path, "utf8"));
      } catch {
        continue;
      }
      const decl = new RegExp(`\\b(?:export\\s+)?type\\s+${id}\\s*=\\s*([^;]+);`).exec(source);
      if (!decl) continue;
      const rhs = decl[1]!.replace(/\s+/g, " ").trim();



      const members = rhs.split("|").map((s) => s.trim()).filter(Boolean);
      const primitivos = new Set(members.map((m) => widensMember(id, m, rhs)));
      if (primitivos.size === 1) return [...primitivos][0]!;
      throw new Error(
        `extrator de tipo: ${id} (= \`${rhs.slice(0, 80)}\`) une primitivos diferentes ` +
          `(${[...primitivos].join(", ")}) — não sei alargar sem chutar. Ensine o extrator.`,
      );
    }
  }
  throw new Error(`extrator de tipo: não achei a declaração de \`${id}\` em nenhuma raiz.`);
}


function typeTs(declared: string): { ts: string; nulo: boolean } {
  const bruto = declared.trim();
  const members = bruto.split("|").map((s) => s.trim()).filter(Boolean);
  const withoutNulo = members.filter((m) => m !== "null" && m !== "undefined");
  const nulo = withoutNulo.length !== members.length;
  if (withoutNulo.length === 0) {
    throw new Error(`extrator de tipo: \`${bruto}\` não tem tipo nenhum além de null.`);
  }
  const types = new Set(withoutNulo.map(widensMemberOfField));
  if (types.size > 1) {
    throw new Error(
      `extrator de tipo: \`${bruto}\` é união de tipos diferentes ` +
        `(${[...types].join(", ")}) — não sei alargar sem chutar. Ensine o extrator.`,
    );
  }
  return { ts: [...types][0]!, nulo };
}


function widensMemberOfField(member: string): string {
  let one = member.replace(/^\(|\)$/g, "").trim();
  let array = false;
  if (one.endsWith("[]")) {
    array = true;
    one = one.slice(0, -2).trim();
  }
  const base = /^(string|number|boolean)$/.test(one) ? one : widensIdentifier(one);
  return array ? `${base}[]` : base;
}


function spotsWithCastUnknown(symbol: string): string[] {
  const achados: string[] = [];
  for (const root of RAIZES_OF_TYPE) {
    for (const rel of filesOfType(root)) {
      const path = `${root}/${rel}`;
      let source: string;
      try {
        source = readFileSync(path, "utf8");
      } catch {
        continue;
      }
      if (source.includes(`as unknown as ${symbol}`)) achados.push(path);
    }
  }
  return achados.sort();
}

describe("type extractor: union in field", () => {
  it("enlarges when every member enlarges to the same primitive", () => {
    expect(typeTs("ProvedorComChave | ServiceProvider")).toEqual({ ts: "string", nulo: false });
  });

  it("RELEASE when members extend to different primitives", () => {

    expect(() => typeTs("string | number")).toThrow(/união de tipos diferentes/);
  });
});

describe("column type: bank × TypeScript", () => {
  it("the toppings list cannot be empty", () => {


    expect(COBERTURAS.length).toBeGreaterThan(0);
  });

  for (const coverage of COBERTURAS) {
    const fields = fieldsOfInterface(coverage.arquivo, coverage.simbolo);

    it(`${coverage.simbolo} declares no field?`, () => {
      expect(
        fields.size,
        `extrator de tipo: ${coverage.simbolo} não rendeu campo — falha do INSTRUMENTO`,
      ).toBeGreaterThan(0);
    });

    for (const [field, declared] of fields) {
      it(`${coverage.tabela}.${field} has the same type as ${coverage.simbolo} declares`, () => {
        const inDatabase = typeOfColumnInDatabase(coverage.tabela, field);
        const expected = typeTsOfDatabase(inDatabase.tipo);
        const inTs = typeTs(declared);

        expect(
          inTs.ts,
          `divergência de TIPO — o compilador NÃO pega esta, porque o valor entra por ` +
            `\`as unknown as\`:\n` +
            `  banco (${coverage.tabela}.${field}): ${inDatabase.tipo} → ${expected}\n` +
            `  ${coverage.simbolo} (${coverage.arquivo}) declara: ${declared} → ${inTs.ts}`,
        ).toBe(expected);

        expect(
          inTs.nulo,
          `divergência de NULIDADE em ${coverage.tabela}.${field}: o banco diz ` +
            `${inDatabase.nulo ? "nullable" : "NOT NULL"}, o TypeScript declara ` +
            `${inTs.nulo ? "nullable" : "obrigatório"} (\`${declared}\`). ` +
            `O lado que mente é o do TypeScript — o baseline é a fonte.`,
        ).toBe(inDatabase.nulo);
      });
    }

    it(`${coverage.simbolo} is not materialized behind \`as unknown as\``, () => {
      const spots = spotsWithCastUnknown(coverage.simbolo);
      expect(
        spots,
        `\`as unknown as ${coverage.simbolo}[]\` desliga a checagem na hora em que o dado ` +
          `entra — foi assim que \`models_available: number\` sobreviveu ao typecheck e ` +
          `chegou à tela (#533). Use a asserção verificável (\`as ${coverage.simbolo}[]\`): ` +
          `o tsc recusa se os dois lados não forem comparáveis.\n` +
          `  sites: ${spots.join(", ") || "(nenhum)"}`,
      ).toEqual([]);
    });
  }
});
