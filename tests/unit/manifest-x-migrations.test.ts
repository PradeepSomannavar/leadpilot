import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "supabase", "migrations");
const MANIFEST = join(DIR, "MANIFEST.md");

const LINHA = /^\| [^|]+ \| `(\d{4,5}_[a-z0-9_]+)`/;

const DIVERGENCIAS_CONHECIDAS = {
  semArquivo: ["0016_lgpd_emergency_scope"],
  /** O arquivo de bootstrap, anterior à tabela "Applied". */
  semLinha: ["00001_initial_schema"],
} as const;

const TIMESTAMPS_REPETIDOS_CONHECIDOS: readonly string[] = [];

/** Só os arquivos que carregam timestamp no nome — as legadas não têm. */
function arquivosComTimestamp(): { timestamp: string; arquivo: string }[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((arquivo) => ({ timestamp: /^(\d{14})_/.exec(arquivo)?.[1] ?? "", arquivo }))
    .filter((m) => m.timestamp !== "");
}

function nomesDoManifest(): string[] {
  return readFileSync(MANIFEST, "utf8")
    .split("\n")
    .map((l) => LINHA.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => m[1]!);
}

const CABECALHO = /^-- manifest:[ \t]*(\S.*)$/m;

/** `0522_slug` → descrição, para as migrations que se descrevem no cabeçalho. */
function descricoesDoCabecalho(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of readdirSync(DIR).filter((f) => f.endsWith(".sql"))) {
    const m = CABECALHO.exec(readFileSync(join(DIR, f), "utf8"));
    if (m) out.set(f.slice(0, -4).replace(/^\d{14}_/, ""), m[1]!.trim());
  }
  return out;
}

/** `20260805120000_0104_slug.sql` → `0104_slug`. */
function nomesDeMigration(): string[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => f.slice(0, -4))
    .map((f) => (/^\d{14}_/.test(f) ? f.slice(15) : f));
}


/** Só linhas do MANIFEST com timestamp de 14 dígitos — as históricas `*(wave N)*` ficam de fora. */
function timestampsDoManifest(): { timestamp: string; nome: string }[] {
  const LINHA_TS = /^\| `(\d{14})` \| `(\d{4,5}_[a-z0-9_]+)`/;
  return readFileSync(MANIFEST, "utf8")
    .split("\n")
    .map((l) => LINHA_TS.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ timestamp: m[1]!, nome: m[2]! }));
}

describe("MANIFEST × arquivos de migration", () => {
  it("o MANIFEST não vem vazio (guarda de vacuidade)", () => {
    expect(nomesDoManifest().length).toBeGreaterThan(50);
  });

  it("toda linha do MANIFEST aponta para um arquivo que existe", () => {
    const arquivos = new Set(nomesDeMigration());
    const orfas = nomesDoManifest()
      .filter((chave) => !arquivos.has(chave))
      .filter((chave) => !DIVERGENCIAS_CONHECIDAS.semArquivo.includes(chave as never));
    expect(
      orfas,
      "linha de MANIFEST sem arquivo — foi renumeração de merge que deixou a antiga para trás?",
    ).toEqual([]);
  });

  it("toda migration tem descrição — no cabeçalho `-- manifest:` ou (histórico) no MANIFEST", () => {
    const registrados = new Set([...nomesDoManifest(), ...descricoesDoCabecalho().keys()]);
    const semRegistro = nomesDeMigration()
      .filter((f) => !registrados.has(f))
      .filter((f) => !DIVERGENCIAS_CONHECIDAS.semLinha.includes(f as never));
    expect(
      semRegistro,
      "migration sem descrição — ponha uma linha `-- manifest: <o quê e por quê>` no cabeçalho do .sql (NÃO acrescente linha no MANIFEST.md: é o arquivo que conflitava em todo PR)",
    ).toEqual([]);
  });

  it("nenhuma migration se descreve nos dois lugares (uma fonte só)", () => {
    const noManifest = new Set(nomesDoManifest());
    const nosDois = [...descricoesDoCabecalho().keys()].filter((n) => noManifest.has(n));
    expect(
      nosDois,
      "descrita no cabeçalho E no MANIFEST — apague a linha do MANIFEST.md e fique com o `-- manifest:` do .sql",
    ).toEqual([]);
  });

  it("nenhuma linha do MANIFEST se repete (o merge=union concatena sem deduplicar)", () => {
    const porNome = new Map<string, number>();
    for (const nome of nomesDoManifest()) porNome.set(nome, (porNome.get(nome) ?? 0) + 1);
    const repetidos = [...porNome.entries()]
      .filter(([, n]) => n > 1)
      .map(([nome, n]) => `${nome}: ${n} linhas`);
    expect(
      repetidos,
      "linha repetida no MANIFEST — o arquivo é merge=union e concatena sem deduplicar; traga a main de novo e apague a linha reintroduzida",
    ).toEqual([]);
  });

  it("nenhum número de migration é usado duas vezes", () => {
    // Quatro waves em paralelo colidem em numeração; o merge renumera. Se duas
    // sobreviverem com o mesmo número, a ordem de aplicação vira loteria.
    const porNumero = new Map<string, string[]>();
    for (const f of nomesDeMigration()) {
      const num = /^(\d{4})_/.exec(f)?.[1];
      if (!num) continue;
      porNumero.set(num, [...(porNumero.get(num) ?? []), f]);
    }
    const duplicados = [...porNumero.entries()]
      .filter(([, fs]) => fs.length > 1)
      .map(([num, fs]) => `${num}: ${fs.join(", ")}`);
    expect(duplicados).toEqual([]);
  });

  it("nenhum timestamp é usado duas vezes", () => {
    const porTimestamp = new Map<string, string[]>();
    for (const { timestamp, arquivo } of arquivosComTimestamp()) {
      porTimestamp.set(timestamp, [...(porTimestamp.get(timestamp) ?? []), arquivo]);
    }
    const duplicados = [...porTimestamp.entries()]
      .filter(([ts, fs]) => fs.length > 1 && !TIMESTAMPS_REPETIDOS_CONHECIDOS.includes(ts))
      .map(([ts, fs]) => `${ts}: ${fs.join(", ")}`);
    expect(
      duplicados,
      "duas migrations com o mesmo timestamp — a ordem de aplicação vira desempate do runner",
    ).toEqual([]);
  });


  it("quando a linha do MANIFEST tem timestamp, ele bate com o do arquivo", () => {
    const porNome = new Map(
      arquivosComTimestamp().map(({ timestamp, arquivo }) => {
        const nome = arquivo.replace(/\.sql$/, "").replace(/^\d{14}_/, "");
        return [nome, timestamp] as const;
      }),
    );
    const divergentes = timestampsDoManifest()
      .filter(({ nome, timestamp }) => {
        const noArquivo = porNome.get(nome);
        return noArquivo !== undefined && noArquivo !== timestamp;
      })
      .map(
        ({ nome, timestamp }) =>
          `${nome}: MANIFEST=${timestamp} arquivo=${porNome.get(nome)}`,
      );
    expect(
      divergentes,
      "timestamp do MANIFEST diverge do nome do arquivo — a coluna que o CLI usa como PK mentiu",
    ).toEqual([]);
  });

  it("as divergências declaradas continuam existindo (a lista não pode envelhecer)", () => {
    // Deixar um nome aqui depois de resolvido mentiria para a próxima pessoa —
    // ela leria "isto é conhecido e aceito" sobre algo que já foi consertado.
    const arquivos = new Set(nomesDeMigration());
    const registrados = new Set(nomesDoManifest());

    const jaTemArquivo = DIVERGENCIAS_CONHECIDAS.semArquivo.filter((c) => arquivos.has(c));
    expect(jaTemArquivo, "saiu da dívida: remova de DIVERGENCIAS_CONHECIDAS.semArquivo").toEqual([]);

    const jaTemLinha = DIVERGENCIAS_CONHECIDAS.semLinha.filter((c) => registrados.has(c));
    expect(jaTemLinha, "saiu da dívida: remova de DIVERGENCIAS_CONHECIDAS.semLinha").toEqual([]);

    const comTimestamp = arquivosComTimestamp();
    const jaResolvidos = TIMESTAMPS_REPETIDOS_CONHECIDOS.filter(
      (ts) => comTimestamp.filter((m) => m.timestamp === ts).length < 2,
    );
    expect(
      jaResolvidos,
      "saiu da dívida: remova de TIMESTAMPS_REPETIDOS_CONHECIDOS",
    ).toEqual([]);
  });
});
