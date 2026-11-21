import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CHANNEL_SESSION_REF_COLUMNS } from "@/lib/channels/session-ref";

const RAIZ = process.cwd();
const DIR = path.join(RAIZ, "lib/channels");

const COLUNAS_DE_REF = CHANNEL_SESSION_REF_COLUMNS.split(",")
  .map((c) => c.trim())
  .filter((c) => c !== "provider");

function arquivosTs(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return arquivosTs(p);
    return e.isFile() && p.endsWith(".ts") ? [p] : [];
  });
}

interface Consulta {
  arquivo: string;
  /** Função que CONTÉM a cadeia — âncora estável da leitura legítima (a linha anda). */
  funcao: string;
  linha: number;
  /** Filtros da cadeia em si — é onde o escopo de tenant tem de estar. */
  filtros: string[];
  /** Filtros da cadeia MAIS os do terminal. Ver o comentário abaixo. */
  filtrosComTerminal: string[];
}

/** `.eq("x", …)`, `.is(ARCHIVED_AT, null)` → nome da coluna filtrada. */
function colunasFiltradas(trecho: string): string[] {
  return [...trecho.matchAll(/\.(?:eq|is|in|neq|match)\(\s*(?:"([a-z_]+)"|(ARCHIVED_AT))/g)].map(
    (m) => m[1] ?? "archived_at",
  );
}

function consultas(fonte: string, arquivo: string): Consulta[] {
  const out: Consulta[] = [];
  const marca = '.from("channel_sessions")';
  let i = fonte.indexOf(marca);
  while (i !== -1) {
    const fim = fonte.indexOf(";", i);
    const cadeia = fonte.slice(i, fim === -1 ? fonte.length : fim);

    const antes = fonte.slice(Math.max(0, i - 200), i);
    const nasceEmClosure = /=\s*\([^)]*\)\s*=>[\s\S]{0,120}$/.test(antes);
    const fim2 = nasceEmClosure && fim !== -1 ? fonte.indexOf(";", fim + 1) : fim;
    const comTerminal = fonte.slice(i, fim2 === -1 ? fonte.length : fim2);

    out.push({
      arquivo: path.relative(RAIZ, arquivo),
      funcao: funcaoQueContem(fonte, i),
      linha: fonte.slice(0, i).split("\n").length,
      filtros: colunasFiltradas(cadeia),
      filtrosComTerminal: colunasFiltradas(comTerminal),
    });
    i = fonte.indexOf(marca, i + marca.length);
  }
  return out;
}

/** Nome da função que CONTÉM a posição `pos` — a âncora das leituras legítimas. */
function funcaoQueContem(fonte: string, pos: number): string {
  const antes = fonte.slice(0, pos);
  const nomes = [...antes.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/g)];
  return nomes.length > 0 ? nomes[nomes.length - 1]![1]! : "(fora de função)";
}

const TODAS = arquivosTs(DIR).flatMap((a) => consultas(fs.readFileSync(a, "utf8"), a));

const LEITURAS_LEGITIMAS: ReadonlyArray<{
  arquivo: string;
  funcao: string;
  /** O conjunto EXATO de filtros da cadeia. Filtro novo ⇒ a declaração vence. */
  filtros: readonly string[];
  motivo: string;
}> = [
  {
    arquivo: "lib/channels/bot/connect.ts",
    funcao: "roboLigadoEmOutraConexao",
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

/** A consulta é EXATAMENTE a declarada (arquivo + função + conjunto de filtros)? */
function ehLeituraLegitima(c: Consulta): boolean {
  return LEITURAS_LEGITIMAS.some(
    (l) =>
      l.arquivo === c.arquivo &&
      l.funcao === c.funcao &&
      l.filtros.length === c.filtros.length &&
      l.filtros.every((f) => c.filtros.includes(f)),
  );
}

describe("lib/channels: consulta a channel_sessions por identificador do provider", () => {
  it("a varredura enxerga alguma consulta (senão ela mede o vazio)", () => {
    expect(TODAS.length).toBeGreaterThanOrEqual(5);
    expect(COLUNAS_DE_REF).toContain("meta_phone_number_id");
    expect(COLUNAS_DE_REF).toContain("zernio_account_id");
    expect(COLUNAS_DE_REF).not.toContain("provider");
  });

  it("quem filtra por identificador do provider filtra organization_id também", () => {
    const faltando = TODAS.filter(
      (c) =>
        c.filtros.some((f) => COLUNAS_DE_REF.includes(f)) &&
        !c.filtros.includes("organization_id") &&
        !ehLeituraLegitima(c),
    ).map((c) => `${c.arquivo}:${c.linha} (filtros: ${c.filtros.join(", ") || "nenhum"})`);

    expect(
      faltando,
      "Este client é de service role e BYPASSA RLS. Identificador de provider não é " +
        "único por si só: com duas linhas, maybeSingle() devolve data:null + PGRST116 " +
        "e quem descarta o error cai no fallback do .env — a mensagem sai pela conta " +
        "de outra instalação (issue #236). Resolva o organization_id de fonte " +
        "confiável (sessão, linha já escopada, token do webhook), NUNCA do corpo.",
    ).toEqual([]);
  });

  it("toda leitura legítima declarada casa UMA consulta real que ainda precisa dela", () => {
    const orfas = LEITURAS_LEGITIMAS.filter(
      (l) => TODAS.filter((c) => c.arquivo === l.arquivo && c.funcao === l.funcao).length !== 1,
    ).map((l) => `${l.arquivo}::${l.funcao} (consultas: ${TODAS.filter(
      (c) => c.arquivo === l.arquivo && c.funcao === l.funcao,
    ).length})`);
    expect(orfas, "declaração sem consulta correspondente").toEqual([]);

    const semEfeito = LEITURAS_LEGITIMAS.filter((l) => {
      const c = TODAS.find((x) => x.arquivo === l.arquivo && x.funcao === l.funcao);
      return !c || c.filtros.includes("organization_id") || !ehLeituraLegitima(c);
    }).map((l) => `${l.arquivo}::${l.funcao}`);
    expect(semEfeito, "declaração que não está cobrindo nada (a consulta já filtra organização, ou os filtros mudaram)").toEqual([]);
  });

  it("quem filtra por identificador do provider recorta os ATIVOS", () => {
    const semRecorte = TODAS.filter(
      (c) =>
        c.filtros.some((f) => COLUNAS_DE_REF.includes(f)) &&
        !c.filtrosComTerminal.includes("archived_at"),
    ).map((c) => `${c.arquivo}:${c.linha}`);

    expect(
      semRecorte,
      "Filtre `archived_at is null` (use queryTolerantToMissingArchived, para o " +
        "clone sem a migration 0106 não quebrar): é o MESMO recorte dos índices " +
        "channel_sessions_meta_phone_number_id_ativo_unique e " +
        "channel_sessions_zernio_account_id_ativo_unique.",
    ).toEqual([]);
  });
});

describe("lib/channels: o erro da resolução não pode virar caminho feliz", () => {
  const fontes = [
    "lib/channels/meta/credentials.ts",
    "lib/channels/zernio/credentials.ts",
    "lib/channels/meta/ingest.ts",
  ];

  for (const rel of fontes) {
    it(`${rel} lê o error da consulta e lança`, () => {
      const fonte = fs.readFileSync(path.join(RAIZ, rel), "utf8");
      expect(fonte).toMatch(/const \{ data, error \} = await queryTolerantToMissingArchived/);
      expect(fonte).toMatch(/if \(error\) \{\s*throw new Error\(/);
    });
  }
});
