import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CHANNEL_SESSION_REF_COLUMNS } from "@/lib/channels/session-ref";

const ROOT = process.cwd();
const DIR = path.join(ROOT, "lib/channels");

const COLUMNS_OF_REF = CHANNEL_SESSION_REF_COLUMNS.split(",")
  .map((c) => c.trim())
  .filter((c) => c !== "provider");

function filesTs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return filesTs(p);
    return e.isFile() && p.endsWith(".ts") ? [p] : [];
  });
}

interface Query {
  arquivo: string;

  funcao: string;
  linha: number;

  filtros: string[];

  filtrosComTerminal: string[];
}


function columnsFiltradas(excerpt: string): string[] {
  return [...excerpt.matchAll(/\.(?:eq|is|in|neq|match)\(\s*(?:"([a-z_]+)"|(ARCHIVED_AT))/g)].map(
    (m) => m[1] ?? "archived_at",
  );
}

function queries(source: string, file: string): Query[] {
  const out: Query[] = [];
  const brand = '.from("channel_sessions")';
  let i = source.indexOf(brand);
  while (i !== -1) {
    const end = source.indexOf(";", i);
    const chain = source.slice(i, end === -1 ? source.length : end);

    const before = source.slice(Math.max(0, i - 200), i);
    const isbornInClosure = /=\s*\([^)]*\)\s*=>[\s\S]{0,120}$/.test(before);
    const end2 = isbornInClosure && end !== -1 ? source.indexOf(";", end + 1) : end;
    const withTerminal = source.slice(i, end2 === -1 ? source.length : end2);

    out.push({
      arquivo: path.relative(ROOT, file).replaceAll("\\", "/"),
      funcao: functionThatContem(source, i),
      linha: source.slice(0, i).split("\n").length,
      filtros: columnsFiltradas(chain),
      filtrosComTerminal: columnsFiltradas(withTerminal),
    });
    i = source.indexOf(brand, i + brand.length);
  }
  return out;
}


function functionThatContem(source: string, post: number): string {
  const before = source.slice(0, post);
  const names = [...before.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g)];
  return names.length > 0 ? names[names.length - 1]![1]! : "(fora de função)";
}

const ALL = filesTs(DIR).flatMap((a) => queries(fs.readFileSync(a, "utf8"), a));

const READINGS_LEGITIMAS: ReadonlyArray<{
  arquivo: string;
  funcao: string;

  filtros: readonly string[];
  motivo: string;
}> = [
  {
    arquivo: "lib/channels/bot/connect.ts",
    funcao: "botConnectedElsewhere",
    filtros: ["provider", "telegram_bot_id", "archived_at"],
    motivo:
      "Pergunta feita ANTES do setWebhook: 'este robô já atende por OUTRA conexão " +
      "ativa?'. A resposta é sim/não e nada da outra conexão sai daqui; o ponto " +
      "do contrato é justamente alcançar a conexão de OUTRA organização — o " +
      "mesmo bot conectado por uma agência em duas instalações é configuração " +
      "legítima (é o caso da issue #236). Filtrar por organization_id faria a " +
      "consulta responder 'livre' e o setWebhook trocaria a URL e o segredo de " +
      "quem já atendia: a proteção que existe para não mexer no webhook de " +
      "ninguém passaria a autorizar exatamente isso.",
  },
];


function isReadingLegitimate(c: Query): boolean {
  return READINGS_LEGITIMAS.some(
    (l) =>
      l.arquivo === c.arquivo &&
      l.funcao === c.funcao &&
      l.filtros.length === c.filtros.length &&
      l.filtros.every((f) => c.filtros.includes(f)),
  );
}

describe("lib/channels: queries channel_sessions by provider identifier", () => {
  it("the scan sees some query (otherwise it measures the void)", () => {
    expect(ALL.length).toBeGreaterThanOrEqual(5);
    expect(COLUMNS_OF_REF).toContain("meta_phone_number_id");
    expect(COLUMNS_OF_REF).toContain("zernio_account_id");
    expect(COLUMNS_OF_REF).not.toContain("provider");
  });

  it("whoever filters by provider identifier also filters organization_id", () => {
    const missing = ALL.filter(
      (c) =>
        c.filtros.some((f) => COLUMNS_OF_REF.includes(f)) &&
        !c.filtros.includes("organization_id") &&
        !isReadingLegitimate(c),
    ).map((c) => `${c.arquivo}:${c.linha} (filtros: ${c.filtros.join(", ") || "nenhum"})`);

    expect(
      missing,
      "Este client é de service role e BYPASSA RLS. Identificador de provider não é " +
        "único por si só: com duas linhas, maybeSingle() devolve data:null + PGRST116 " +
        "e quem descarta o error cai no fallback do .env — a mensagem sai pela conta " +
        "de outra instalação (issue #236). Resolva o organization_id de fonte " +
        "confiável (sessão, linha já escopada, token do webhook), NUNCA do corpo.",
    ).toEqual([]);
  });

  it("every declared legitimate read matches ONE real query that still needs it", () => {
    const orfas = READINGS_LEGITIMAS.filter(
      (l) => ALL.filter((c) => c.arquivo === l.arquivo && c.funcao === l.funcao).length !== 1,
    ).map((l) => `${l.arquivo}::${l.funcao} (consultas: ${ALL.filter(
      (c) => c.arquivo === l.arquivo && c.funcao === l.funcao,
    ).length})`);
    expect(orfas, "declaração sem consulta correspondente").toEqual([]);

    const withoutEffect = READINGS_LEGITIMAS.filter((l) => {
      const c = ALL.find((x) => x.arquivo === l.arquivo && x.funcao === l.funcao);
      return !c || c.filtros.includes("organization_id") || !isReadingLegitimate(c);
    }).map((l) => `${l.arquivo}::${l.funcao}`);
    expect(withoutEffect, "declaração que não está cobrindo nada (a consulta já filtra organização, ou os filtros mudaram)").toEqual([]);
  });

  it("whoever filters by provider identifier cuts the ASSETS", () => {
    const withoutCrop = ALL.filter(
      (c) =>
        c.filtros.some((f) => COLUMNS_OF_REF.includes(f)) &&
        !c.filtrosComTerminal.includes("archived_at"),
    ).map((c) => `${c.arquivo}:${c.linha}`);

    expect(
      withoutCrop,
      "Filtre `archived_at is null` (use queryTolerantToMissingArchived, para o " +
        "clone sem a migration 0106 não quebrar): é o MESMO recorte dos índices " +
        "channel_sessions_meta_phone_number_id_ativo_unique e " +
        "channel_sessions_zernio_account_id_ativo_unique.",
    ).toEqual([]);
  });
});

describe("lib/channels: resolution error cannot become happy path", () => {
  const sources = [
    "lib/channels/meta/credentials.ts",
    "lib/channels/zernio/credentials.ts",
    "lib/channels/meta/ingest.ts",
  ];

  for (const rel of sources) {
    it(`${rel} reads the query error and throws`, () => {
      const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(source).toMatch(/const \{ data, error \} = await queryTolerantToMissingArchived/);
      expect(source).toMatch(/if \(error\) \{\s*throw new Error\(/);
    });
  }
});
