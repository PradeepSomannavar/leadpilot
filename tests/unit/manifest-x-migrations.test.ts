import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "supabase", "migrations");
const MANIFEST = join(DIR, "MANIFEST.md");

const ROW = /^\| [^|]+ \| `(\d{4,5}_[a-z0-9_]+)`/;

const DIVERGENCIAS_CONHECIDAS = {
  semArquivo: ["0016_lgpd_emergency_scope"],

  semLinha: ["00001_initial_schema"],
} as const;

const TIMESTAMPS_REPEATED_KNOWN: readonly string[] = [];


function filesWithTimestamp(): { timestamp: string; arquivo: string }[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((file) => ({ timestamp: /^(\d{14})_/.exec(file)?.[1] ?? "", arquivo: file }))
    .filter((m) => m.timestamp !== "");
}

function namesDoManifest(): string[] {
  return readFileSync(MANIFEST, "utf8")
    .split("\n")
    .map((l) => ROW.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => m[1]!);
}

const HEADER = /^-- manifest:[ \t]*(\S.*)$/m;


function descriptionsHeader(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of readdirSync(DIR).filter((f) => f.endsWith(".sql"))) {
    const m = HEADER.exec(readFileSync(join(DIR, f), "utf8"));
    if (m) out.set(f.slice(0, -4).replace(/^\d{14}_/, ""), m[1]!.trim());
  }
  return out;
}


function namesOfMigration(): string[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => f.slice(0, -4))
    .map((f) => (/^\d{14}_/.test(f) ? f.slice(15) : f));
}



function timestampsManifest(): { timestamp: string; nome: string }[] {
  const ROW_TS = /^\| `(\d{14})` \| `(\d{4,5}_[a-z0-9_]+)`/;
  return readFileSync(MANIFEST, "utf8")
    .split("\n")
    .map((l) => ROW_TS.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ timestamp: m[1]!, nome: m[2]! }));
}

describe("MANIFEST × migration files", () => {
  it("MANIFEST does not come empty (empty guard)", () => {
    expect(namesDoManifest().length).toBeGreaterThan(50);
  });

  it("every MANIFEST line points to a file that exists", () => {
    const files = new Set(namesOfMigration());
    const orfas = namesDoManifest()
      .filter((key) => !files.has(key))
      .filter((key) => !DIVERGENCIAS_CONHECIDAS.semArquivo.includes(key as never));
    expect(
      orfas,
      "linha de MANIFEST sem arquivo — foi renumeração de merge que deixou a antiga para trás?",
    ).toEqual([]);
  });

  it("every migration has a description — in the `-- manifest:` header or (history) in the MANIFEST", () => {
    const registered = new Set([...namesDoManifest(), ...descriptionsHeader().keys()]);
    const withoutRecord = namesOfMigration()
      .filter((f) => !registered.has(f))
      .filter((f) => !DIVERGENCIAS_CONHECIDAS.semLinha.includes(f as never));
    expect(
      withoutRecord,
      "migration sem descrição — ponha uma linha `-- manifest: <o quê e por quê>` no cabeçalho do .sql (NÃO acrescente linha no MANIFEST.md: é o arquivo que conflitava em todo PR)",
    ).toEqual([]);
  });

  it("no migration is described in both places (only one source)", () => {
    const inManifest = new Set(namesDoManifest());
    const inTwo = [...descriptionsHeader().keys()].filter((n) => inManifest.has(n));
    expect(
      inTwo,
      "descrita no cabeçalho E no MANIFEST — apague a linha do MANIFEST.md e fique com o `-- manifest:` do .sql",
    ).toEqual([]);
  });

  it("no MANIFEST line is repeated (merge=union concatenates without deduplicating)", () => {
    const byName = new Map<string, number>();
    for (const name of namesDoManifest()) byName.set(name, (byName.get(name) ?? 0) + 1);
    const repeated = [...byName.entries()]
      .filter(([, n]) => n > 1)
      .map(([name, n]) => `${name}: ${n} linhas`);
    expect(
      repeated,
      "linha repetida no MANIFEST — o arquivo é merge=union e concatena sem deduplicar; traga a main de novo e apague a linha reintroduzida",
    ).toEqual([]);
  });

  it("no migration number is used twice", () => {


    const byNumber = new Map<string, string[]>();
    for (const f of namesOfMigration()) {
      const inValue = /^(\d{4})_/.exec(f)?.[1];
      if (!inValue) continue;
      byNumber.set(inValue, [...(byNumber.get(inValue) ?? []), f]);
    }
    const duplicates = [...byNumber.entries()]
      .filter(([, fs]) => fs.length > 1)
      .map(([inValue, fs]) => `${inValue}: ${fs.join(", ")}`);
    expect(duplicates).toEqual([]);
  });

  it("no timestamp is used twice", () => {
    const byTimestamp = new Map<string, string[]>();
    for (const { timestamp, arquivo: file } of filesWithTimestamp()) {
      byTimestamp.set(timestamp, [...(byTimestamp.get(timestamp) ?? []), file]);
    }
    const duplicates = [...byTimestamp.entries()]
      .filter(([ts, fs]) => fs.length > 1 && !TIMESTAMPS_REPEATED_KNOWN.includes(ts))
      .map(([ts, fs]) => `${ts}: ${fs.join(", ")}`);
    expect(
      duplicates,
      "duas migrations com o mesmo timestamp — a ordem de aplicação vira desempate do runner",
    ).toEqual([]);
  });


  it("when the MANIFEST line has a timestamp, it matches the file", () => {
    const byName = new Map(
      filesWithTimestamp().map(({ timestamp, arquivo: file }) => {
        const name = file.replace(/\.sql$/, "").replace(/^\d{14}_/, "");
        return [name, timestamp] as const;
      }),
    );
    const divergentes = timestampsManifest()
      .filter(({ nome: name, timestamp }) => {
        const inFile = byName.get(name);
        return inFile !== undefined && inFile !== timestamp;
      })
      .map(
        ({ nome: name, timestamp }) =>
          `${name}: MANIFEST=${timestamp} arquivo=${byName.get(name)}`,
      );
    expect(
      divergentes,
      "timestamp do MANIFEST diverge do nome do arquivo — a coluna que o CLI usa como PK mentiu",
    ).toEqual([]);
  });

  it("the declared divergences continue to exist (the list cannot grow old)", () => {


    const files = new Set(namesOfMigration());
    const registered = new Set(namesDoManifest());

    const alreadyHasFile = DIVERGENCIAS_CONHECIDAS.semArquivo.filter((c) => files.has(c));
    expect(alreadyHasFile, "saiu da dívida: remova de DIVERGENCIAS_CONHECIDAS.semArquivo").toEqual([]);

    const alreadyHasRow = DIVERGENCIAS_CONHECIDAS.semLinha.filter((c) => registered.has(c));
    expect(alreadyHasRow, "saiu da dívida: remova de DIVERGENCIAS_CONHECIDAS.semLinha").toEqual([]);

    const withTimestamp = filesWithTimestamp();
    const alreadyResolved = TIMESTAMPS_REPEATED_KNOWN.filter(
      (ts) => withTimestamp.filter((m) => m.timestamp === ts).length < 2,
    );
    expect(
      alreadyResolved,
      "saiu da dívida: remova de TIMESTAMPS_REPETIDOS_CONHECIDOS",
    ).toEqual([]);
  });
});
