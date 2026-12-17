import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { agentMcpCreateSchema, versionCreateSchema, versionPatchSchema } from "@/lib/ai/agents/validation";

const ROOT = process.cwd();


const FILES_WITH_VERSION_COLUMNS = [
  "app/app/ai/agents/[id]/_actions.ts",
  "app/app/ai/agents/[id]/page.tsx",
  "app/api/v1/ai/agents/route.ts",
  "app/api/v1/ai/agents/[id]/versions/route.ts",
  "app/api/v1/ai/agents/[id]/versions/[vid]/route.ts",
  "lib/ai/agents/duplicate.ts",
];


function versionColumnsOf(relPath: string): string[] {
  const source = readFileSync(join(ROOT, relPath), "utf8");
  const match = /VERSION_COLUMNS\s*(?::\s*string)?\s*=\s*\n?\s*"([^"]+)"/.exec(source);
  if (match === null) {
    throw new Error(`VERSION_COLUMNS não encontrado em ${relPath}`);
  }
  return (match[1] ?? "").split(",").map((c) => c.trim()).filter((c) => c.length > 0);
}

describe("VERSION_COLUMNS de ai_agent_versions", () => {
  it("is identical in all files that copy it", () => {
    const [firstFile, ...restFiles] = FILES_WITH_VERSION_COLUMNS;
    if (firstFile === undefined) throw new Error("lista de arquivos vazia");
    const expected = versionColumnsOf(firstFile);
    expect(expected.length).toBeGreaterThan(10);

    for (const file of restFiles) {
      const columns = versionColumnsOf(file);

      expect({ file, columns: [...columns].sort() }).toEqual({
        file,
        columns: [...expected].sort(),
      });
    }
  });

  it("includes the per-agent flags that the screen edits", () => {


    for (const file of FILES_WITH_VERSION_COLUMNS) {
      const columns = versionColumnsOf(file);
      expect(columns).toContain("handoff_tool_enabled");
      expect(columns).toContain("cases_enabled");
      expect(columns).toContain("split_messages");
      expect(columns).toContain("split_max_chars");
    }
  });
});

describe("versionCreateSchema accepts the per-agent flags that the screen edits", () => {

  const base = {
    system_prompt: "Você é um atendente de testes.",
    provider: "anthropic" as const,
    model: "claude-sonnet-4-6",
    credential_id: "11111111-1111-4111-8111-111111111111",
    channel_session_id: "22222222-2222-4222-8222-222222222222",
  };

  it("preserves split_messages/split_max_chars in the parse", () => {
    const parsed = versionCreateSchema.safeParse({
      ...base,
      split_messages: true,
      split_max_chars: 240,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.split_messages).toBe(true);
    expect(parsed.success && parsed.data.split_max_chars).toBe(240);
  });

  it("falls into migration 0059 defaults when omitted", () => {
    const parsed = versionCreateSchema.safeParse(base);
    expect(parsed.success && parsed.data.split_messages).toBe(false);
    expect(parsed.success && parsed.data.split_max_chars).toBe(600);
  });

  it("accepts callback_enabled as an independent option within followup", () => {
    const parsed = versionCreateSchema.safeParse({
      ...base,
      followup: {
        enabled: true,
        flow_pointer_ids: ["33333333-3333-4333-8333-333333333333"],
        callback_enabled: false,
      },
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.followup).toMatchObject({
      enabled: true,
      flow_pointer_ids: ["33333333-3333-4333-8333-333333333333"],
      callback_enabled: false,
    });
  });
});


const RAIZES_OF_CODE = ["app", "lib"] as const;


const INSERT_SUPABASE = /\.from\("ai_agent_versions"\)\s*\.insert\(/;

const INSERT_SQL = /insert\s+into\s+ai_agent_versions\s*\(/i;

type Source = { rel: string; source: string };

let cacheOfSources: Source[] | null = null;


function sourcesOfCode(): Source[] {
  if (cacheOfSources !== null) return cacheOfSources;
  const sources: Source[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const absoluto = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== ".next") walk(absoluto);
        continue;
      }


      if (!/\.tsx?$/.test(entry.name)) continue;
      if (/\.test\.tsx?$/.test(entry.name) || entry.name.endsWith(".d.ts")) continue;
      sources.push({ rel: relative(ROOT, absoluto).replaceAll("\\", "/"), source: readFileSync(absoluto, "utf8") });
    }
  };
  for (const root of RAIZES_OF_CODE) walk(join(ROOT, root));
  cacheOfSources = sources;
  return sources;
}

function sourceLocal(rel: string): string {
  const found = sourcesOfCode().find((f) => f.rel === rel);
  if (!found) throw new Error(`${rel} não está em app/ nem em lib/`);
  return found.source;
}


function fileThatDefine(name: string): string {
  const target = sourcesOfCode().find((f) =>
    new RegExp(`function\\s+${name}\\s*\\(`).test(f.source),
  );
  if (!target) {
    throw new Error(
      `função ${name} não foi achada em app/ nem em lib/ — a cerca precisa de um alvo para cobrar as chaves`,
    );
  }
  return target.rel;
}


function bodyOfKeys(source: string, start: number): string {
  let level = 1;
  let i = start + 1;
  for (; i < source.length && level > 0; i++) {
    if (source[i] === "{") level++;
    else if (source[i] === "}") level--;
  }
  return source.slice(start, i);
}


function bodyOfFunction(source: string, name: string): string {
  const opening = new RegExp(`function\\s+${name}\\s*\\([^)]*\\)[^{]*\\{`).exec(source);
  if (!opening) throw new Error(`corpo da função ${name} não encontrado`);
  return bodyOfKeys(source, opening.index + opening[0].length - 1);
}


function bodyOfProperty(source: string, name: string): string {
  const matching = new RegExp(`\\b${name}\\s*:\\s*\\{`).exec(source);
  if (!matching) throw new Error(`propriedade ${name} não encontrada`);
  return bodyOfKeys(source, source.indexOf("{", matching.index));
}

function filesThatGravamVersion(): string[] {
  return sourcesOfCode()
    .filter((f) => INSERT_SUPABASE.test(f.source) || INSERT_SQL.test(f.source))
    .map((f) => f.rel)
    .sort();
}

const INSERTS_OUT_OF_BILLING: Record<string, string> = {
  "lib/ai/agents/first-publication.ts":
    "Cria a v1 do zero (onboarding e reconciliação de instalação legada): não existe " +
    "versão de origem de onde copiar — o payload vem de variáveis resolvidas na própria " +
    "função e o resto é default do banco, que é o que o onboarding quer.",
  "lib/ai/agents/create-draft.ts":
    "Grava em SQL puro, com as colunas tiradas de Object.entries(v) — v é o output de " +
    "agentMcpCreateSchema, que é strict e não partial: as chaves de versionShapeSchema " +
    "entram por construção e nenhum objeto literal é escrito à mão aqui.",
};

function spotsOfInsert(source: string): string[] {
  const alvos: string[] = [];
  const re = /\.from\("ai_agent_versions"\)\s*\.insert\(/g;
  for (let m = re.exec(source); m !== null; m = re.exec(source)) {
    let i = m.index + m[0].length;
    while (i < source.length && /\s/.test(source[i] as string)) i++;

    if (source[i] === "{") {
      const end = bodyOfKeys(source, i).length + i;
      let target = source.slice(m.index, end);
      if (target.includes("...versionPayloadFrom(")) {
        const helper = fileThatDefine("versionPayloadFrom");
        target += `\n${bodyOfFunction(sourceLocal(helper), "versionPayloadFrom")}`;
      }
      alvos.push(target);
      continue;
    }



    const start = i;
    let level = 0;
    for (; i < source.length; i++) {
      const c = source[i];
      if (c === "(") level++;
      else if (c === ")") {
        if (level === 0) break;
        level--;
      }
    }
    const expr = source.slice(start, i).trim();
    const point = expr.indexOf(".");
    const variable = point === -1 ? expr : expr.slice(0, point);
    const property = point === -1 ? null : expr.slice(point + 1);
    const assignment = new RegExp(
      `const\\s+${variable}\\s*=\\s*([A-Za-z_$][\\w$]*)\\s*\\(`,
    ).exec(source);
    if (!assignment) {
      throw new Error(
        `não achei quem monta \`${expr}\` — a cerca precisa de um alvo para cobrir as chaves deste INSERT`,
      );
    }
    const name = assignment[1] as string;
    const body = bodyOfFunction(sourceLocal(fileThatDefine(name)), name);
    alvos.push(property === null ? body : bodyOfProperty(body, property));
  }
  return alvos;
}

const VERSION_OF_PROOF = {
  system_prompt: "Você é um atendente de testes.",
  provider: "anthropic" as const,
  model: "claude-sonnet-4-6",
  credential_id: "11111111-1111-4111-8111-111111111111",
  channel_session_id: "22222222-2222-4222-8222-222222222222",
};

function keysOfVersionParseadas(): string[] {
  const input = agentMcpCreateSchema.parse({
    name: "Prova da cerca",
    version: versionCreateSchema.parse(VERSION_OF_PROOF),
  });
  return Object.keys(input.version);
}

let coverageOfSchema: string[] | null = null;
function keysCoveredBySchema(): string[] {
  if (coverageOfSchema !== null) return coverageOfSchema;
  const parseadas = new Set(keysOfVersionParseadas());
  const shape = versionCreateSchema.shape as unknown as Record<
    string,
    { safeParse: (value: unknown) => { success: boolean } }
  >;
  coverageOfSchema = keysOfContentOfVersion().filter(
    (c) => parseadas.has(c) || shape[c]?.safeParse(undefined).success === true,
  );
  return coverageOfSchema;
}


function keysOfContentOfVersion(): string[] {
  return Object.keys(versionCreateSchema.shape);
}

function keysNomeadas(block: string): string[] {
  const names: string[] = [];
  const re = /^\s+([a-z_][a-z0-9_]*):/gm;
  for (let m = re.exec(block); m !== null; m = re.exec(block)) {
    const name = m[1];
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

function keysOfTarget(target: string): string[] {
  const names = keysNomeadas(target);
  if (/\.\.\.[\w$]+\.version\b/.test(target)) names.push(...keysCoveredBySchema());
  return [...new Set(names)];
}

describe("every version INSERT takes all versionShapeSchema keys", () => {
  it("the extractor reports an INSERT without a schema key (positive control)", () => {
    const without = `admin.from("ai_agent_versions").insert({ split_max_chars: 1, followup: { a: 1 } })`;
    const alvos = spotsOfInsert(without);
    expect(alvos).toHaveLength(1);


    expect(alvos[0]).toContain("split_max_chars");
    const missing = keysOfContentOfVersion().filter(
      (c) => !keysOfTarget(alvos[0] ?? "").includes(c),
    );
    expect(missing.some((c) => c === "system_prompt")).toBe(true);
  });

  it("discovers the files that record version on its own", () => {
    const uncovered = filesThatGravamVersion();


    for (const expectedLocal of [
      "app/api/v1/ai/agents/route.ts",
      "app/api/v1/ai/agents/[id]/versions/route.ts",
      "app/app/ai/agents/[id]/_actions.ts",
      "lib/ai/agents/duplicate.ts",
      "lib/ai/apply-proposal.ts",
      ...Object.keys(INSERTS_OUT_OF_BILLING),
    ]) {
      expect(uncovered, `${expectedLocal} saiu da descoberta`).toContain(expectedLocal);
    }
  });

  it("all discovered paths carry all keys", () => {
    for (const file of filesThatGravamVersion()) {
      if (file in INSERTS_OUT_OF_BILLING) continue;
      const source = sourceLocal(file);


      expect(
        INSERT_SQL.test(source),
        `${file} grava versão em SQL puro sem estar em INSERTS_FORA_DA_COBRANCA`,
      ).toBe(false);
      const alvos = spotsOfInsert(source);
      expect(alvos.length, `${file} grava versão e a cerca não achou o alvo`).toBeGreaterThan(0);
      for (const target of alvos) {
        const missing = keysOfContentOfVersion().filter((c) => !keysOfTarget(target).includes(c));
        expect({ file, faltando: missing }).toEqual({ file, faltando: [] });
      }
    }
  });

  it("what fence accepts by construction (strict schema spread) covers all keys", () => {
    expect(keysCoveredBySchema()).toEqual(
      expect.arrayContaining(keysOfContentOfVersion()),
    );
  });
});

describe("PATCH /versions/:vid writes every key that the schema accepts", () => {
  const PATCH_WITHOUT_RECORDING: Record<string, string> = {
    operator_enabled: "papel Operador (spec 16): a tela grava por saveAgentDraftAction; o PATCH nunca gravou",
    operator_model: "idem operator_enabled",
    operator_tool_ids: "idem operator_enabled",
  };

  it("each versionPatchSchema key has `update.<chave>` in the handler", () => {
    const source = sourceLocal("app/api/v1/ai/agents/[id]/versions/[vid]/route.ts");
    const keys = Object.keys(versionPatchSchema.shape);
    expect(keys, "controle: o schema tem a chave da opção de visão").toContain("image_vision_enabled");
    const missing = keys.filter((c) => !(c in PATCH_WITHOUT_RECORDING) && !source.includes(`update.${c} =`));
    expect(missing).toEqual([]);
    const consertadas = Object.keys(PATCH_WITHOUT_RECORDING).filter((c) => source.includes(`update.${c} =`));
    expect(consertadas, "chave consertada: tire-a de PATCH_SEM_GRAVACAO").toEqual([]);
  });
});
