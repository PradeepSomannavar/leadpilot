import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const COMPONENT = path.join(ROOT, "components", "inbox", "MessageBubble.tsx");

const AREAS_OF_WRITE = ["app", "lib", "workers"];

const BASELINE = path.join(ROOT, "supabase", "baseline.sql");

const LABEL_WITHOUT_EMISSOR_OF_PURPOSE: Record<string, string> = {};

const EMISSOR_WITHOUT_LABEL_OF_PURPOSE: Record<string, string> = {};

function readFiles(dir: string): string[] {
  const output: string[] = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current)) {
      if (entry === "node_modules" || entry === ".next") continue;
      const p = path.join(current, entry);
      if (statSync(p).isDirectory()) {
        stack.push(p);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry)) continue;
      if (/\.test\.(ts|tsx)$/.test(entry)) continue;
      output.push(p);
    }
  }
  return output;
}


function labelsOffered(): Set<string> {
  const src = readFileSync(COMPONENT, "utf8");
  const re = /sent_via\s*===\s*"([a-z_]+)"/g;
  const s = new Set<string>();
  for (const m of src.matchAll(re)) s.add(m[1]!);
  return s;
}


function valuesEmitidos(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const area of AREAS_OF_WRITE) {
    for (const file of readFiles(path.join(ROOT, area))) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/sent_via:\s*"([a-z_]+)"/g)) {
        const v = m[1]!;
        map.set(v, [...(map.get(v) ?? []), path.relative(ROOT, file)]);
      }

      for (const m of src.matchAll(/sent_via:[^\n]*?\?\s*\("([a-z_]+)"[^\n]*?:\s*\("([a-z_]+)"/g)) {
        for (const v of [m[1]!, m[2]!]) {
          map.set(v, [...(map.get(v) ?? []), path.relative(ROOT, file)]);
        }
      }
      for (const m of src.matchAll(/sent_via:\s*([a-zA-Z_$][\w$]*)\s*\(/g)) {
        const name = m[1]!;
        const definition = new RegExp(`function\\s+${name}\\s*\\([\\s\\S]*?\\n\\}`).exec(src);
        if (!definition) continue;
        for (const returned of definition[0].matchAll(/return\s+"([a-z_]+)"/g)) {
          const v = returned[1]!;
          map.set(v, [...(map.get(v) ?? []), path.relative(ROOT, file)]);
        }
      }
    }
  }
  for (const [v, where] of valuesMapOfAuthorship()) {
    map.set(v, [...(map.get(v) ?? []), ...where]);
  }
  return map;
}


function defaultOfColumn(): string | null {
  const sql = readFileSync(BASELINE, "utf8");
  const m = /"sent_via"\s+"text"\s+DEFAULT\s+'([a-z_]+)'/.exec(sql);
  return m?.[1] ?? null;
}


const AUTHORSHIP_SEND_TS = path.join(ROOT, "app", "api", "v1", "messages", "_handler.ts");

function valuesMapOfAuthorship(): Map<string, string[]> {
  const src = readFileSync(AUTHORSHIP_SEND_TS, "utf8");
  const block = /export function origemDaMensagem[\s\S]*?\n\}/.exec(src);
  const map = new Map<string, string[]>();
  if (block === null) return map;
  for (const m of block[0].matchAll(/return\s+"([a-z_]+)"/g)) {
    const v = m[1]!;
    map.set(v, [...(map.get(v) ?? []), path.relative(ROOT, AUTHORSHIP_SEND_TS)]);
  }
  return map;
}


function vocabularyDatabase(): Set<string> {
  const sql = readFileSync(BASELINE, "utf8");
  const m = /CONSTRAINT "messages_sent_via_check" CHECK \(\("sent_via" = ANY \(ARRAY\[([^\]]+)\]/.exec(sql);
  if (m === null) return new Set();
  return new Set([...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!));
}

const offered = labelsOffered();
const emitidos = valuesEmitidos();
const pattern = defaultOfColumn();
const vocabulary = vocabularyDatabase();
const produced = new Set<string>([...emitidos.keys(), ...(pattern ? [pattern] : [])]);

describe("the balloon's origin label", () => {
  it("extractors are alive — positive control before concluding", () => {
    expect(offered.size, `nenhum \`sent_via === "…"\` em ${COMPONENT}`).toBeGreaterThan(0);
    expect(emitidos.size, "nenhum `sent_via: \"…\"` em app/, lib/ ou workers/").toBeGreaterThan(0);
    expect(pattern, "DEFAULT de messages.sent_via não encontrado no baseline").not.toBeNull();
    expect(vocabulary.size, "CHECK messages_sent_via_check não encontrado").toBeGreaterThan(0);
    expect(
      valuesMapOfAuthorship().size,
      "a função de autoria (origemDaMensagem) sumiu de messages/_handler.ts, ou os retornos deixaram de ser literais: nos dois casos a leitura fica cega, e cega ela concorda com tudo",
    ).toBeGreaterThan(0);

    expect(offered.has("ai"), "o rótulo da IA sumiu do componente").toBe(true);
    expect(emitidos.has("external_device"), "ninguém mais grava external_device?").toBe(true);
    expect(
      emitidos.has("system"),
      "o valor que a #866 criou (token de servidor não é a IA) não foi lido em emissor nenhum",
    ).toBe(true);
  });

  it("every label the screen offers corresponds to a value that someone RECORDS", () => {
    const orfaos = [...offered]
      .filter((v) => !produced.has(v))
      .filter((v) => !(v in LABEL_WITHOUT_EMISSOR_OF_PURPOSE));

    expect(
      orfaos,
      `MessageBubble nomeia ${JSON.stringify(orfaos)}, mas nenhuma linha de ` +
        `app/, lib/ ou workers/ grava esse valor em messages.sent_via, e ele não ` +
        `é o DEFAULT da coluna ('${pattern}'). Um rótulo que o dado nunca produz é ` +
        `controle decorativo: a tela promete uma distinção que o motor não faz. ` +
        `Emissores achados: ${JSON.stringify([...produced].sort())}.`,
    ).toEqual([]);
  });

  it("every value that someone records has a label — otherwise the distinction dies silently", () => {
    const mudos = [...produced]
      .filter((v) => !offered.has(v))
      .filter((v) => !(v in EMISSOR_WITHOUT_LABEL_OF_PURPOSE));

    expect(
      mudos,
      `estes valores chegam a messages.sent_via e o balão não os nomeia: ` +
        `${JSON.stringify(mudos)}. Emitidos por: ` +
        JSON.stringify(Object.fromEntries([...emitidos].map(([k, v]) => [k, [...new Set(v)]]))),
    ).toEqual([]);
  });

  it("every label offered is a value that the BANK accepts", () => {
    const outDoCheck = [...offered].filter((v) => !vocabulary.has(v));
    expect(
      outDoCheck,
      `o componente nomeia ${JSON.stringify(outDoCheck)}, que o CHECK ` +
        `messages_sent_via_check recusa (${JSON.stringify([...vocabulary].sort())}).`,
    ).toEqual([]);
  });
});
