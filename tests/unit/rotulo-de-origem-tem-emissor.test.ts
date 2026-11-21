import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

/** Onde o rótulo é decidido. */
const COMPONENTE = path.join(RAIZ, "components", "inbox", "MessageBubble.tsx");

const AREAS_DE_ESCRITA = ["app", "lib", "workers"];

const BASELINE = path.join(RAIZ, "supabase", "baseline.sql");

const ROTULO_SEM_EMISSOR_DE_PROPOSITO: Record<string, string> = {};

const EMISSOR_SEM_ROTULO_DE_PROPOSITO: Record<string, string> = {};

function lerArquivos(dir: string): string[] {
  const saida: string[] = [];
  const pilha = [dir];
  while (pilha.length > 0) {
    const atual = pilha.pop()!;
    for (const entrada of readdirSync(atual)) {
      if (entrada === "node_modules" || entrada === ".next") continue;
      const p = path.join(atual, entrada);
      if (statSync(p).isDirectory()) {
        pilha.push(p);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entrada)) continue;
      if (/\.test\.(ts|tsx)$/.test(entrada)) continue;
      saida.push(p);
    }
  }
  return saida;
}

/** Os valores que o componente sabe NOMEAR: `message.sent_via === "X"`. */
function rotulosOferecidos(): Set<string> {
  const src = readFileSync(COMPONENTE, "utf8");
  const re = /sent_via\s*===\s*"([a-z_]+)"/g;
  const s = new Set<string>();
  for (const m of src.matchAll(re)) s.add(m[1]!);
  return s;
}

/** Os valores que alguma linha de produção ESCREVE: `sent_via: "X"`. */
function valoresEmitidos(): Map<string, string[]> {
  const mapa = new Map<string, string[]>();
  for (const area of AREAS_DE_ESCRITA) {
    for (const arquivo of lerArquivos(path.join(RAIZ, area))) {
      const src = readFileSync(arquivo, "utf8");
      for (const m of src.matchAll(/sent_via:\s*"([a-z_]+)"/g)) {
        const v = m[1]!;
        mapa.set(v, [...(mapa.get(v) ?? []), path.relative(RAIZ, arquivo)]);
      }
      // A forma ternária de `_handler.ts`: `sent_via: cond ? ("ai" as const) : ("user" as const)`
      for (const m of src.matchAll(/sent_via:[^\n]*?\?\s*\("([a-z_]+)"[^\n]*?:\s*\("([a-z_]+)"/g)) {
        for (const v of [m[1]!, m[2]!]) {
          mapa.set(v, [...(mapa.get(v) ?? []), path.relative(RAIZ, arquivo)]);
        }
      }
      for (const m of src.matchAll(/sent_via:\s*([a-zA-Z_$][\w$]*)\s*\(/g)) {
        const nome = m[1]!;
        const definicao = new RegExp(`function\\s+${nome}\\s*\\([\\s\\S]*?\\n\\}`).exec(src);
        if (!definicao) continue;
        for (const devolvido of definicao[0].matchAll(/return\s+"([a-z_]+)"/g)) {
          const v = devolvido[1]!;
          mapa.set(v, [...(mapa.get(v) ?? []), path.relative(RAIZ, arquivo)]);
        }
      }
    }
  }
  for (const [v, onde] of valoresDoMapaDeAutoria()) {
    mapa.set(v, [...(mapa.get(v) ?? []), ...onde]);
  }
  return mapa;
}

/** O DEFAULT da coluna é um emissor: toda linha que omite `sent_via` cai nele. */
function defaultDaColuna(): string | null {
  const sql = readFileSync(BASELINE, "utf8");
  const m = /"sent_via"\s+"text"\s+DEFAULT\s+'([a-z_]+)'/.exec(sql);
  return m?.[1] ?? null;
}

/** Onde `Actor` vira `sent_via` — a função que decide a autoria do envio. */
const AUTORIA_DO_ENVIO_TS = path.join(RAIZ, "app", "api", "v1", "messages", "_handler.ts");

function valoresDoMapaDeAutoria(): Map<string, string[]> {
  const src = readFileSync(AUTORIA_DO_ENVIO_TS, "utf8");
  const bloco = /export function origemDaMensagem[\s\S]*?\n\}/.exec(src);
  const mapa = new Map<string, string[]>();
  if (bloco === null) return mapa;
  for (const m of bloco[0].matchAll(/return\s+"([a-z_]+)"/g)) {
    const v = m[1]!;
    mapa.set(v, [...(mapa.get(v) ?? []), path.relative(RAIZ, AUTORIA_DO_ENVIO_TS)]);
  }
  return mapa;
}

/** O vocabulário que o banco ACEITA — o CHECK. */
function vocabularioDoBanco(): Set<string> {
  const sql = readFileSync(BASELINE, "utf8");
  const m = /CONSTRAINT "messages_sent_via_check" CHECK \(\("sent_via" = ANY \(ARRAY\[([^\]]+)\]/.exec(sql);
  if (m === null) return new Set();
  return new Set([...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!));
}

const oferecidos = rotulosOferecidos();
const emitidos = valoresEmitidos();
const padrao = defaultDaColuna();
const vocabulario = vocabularioDoBanco();
const produzidos = new Set<string>([...emitidos.keys(), ...(padrao ? [padrao] : [])]);

describe("o rótulo de origem do balão", () => {
  it("os extratores estão vivos — controle positivo antes de concluir", () => {
    expect(oferecidos.size, `nenhum \`sent_via === "…"\` em ${COMPONENTE}`).toBeGreaterThan(0);
    expect(emitidos.size, "nenhum `sent_via: \"…\"` em app/, lib/ ou workers/").toBeGreaterThan(0);
    expect(padrao, "DEFAULT de messages.sent_via não encontrado no baseline").not.toBeNull();
    expect(vocabulario.size, "CHECK messages_sent_via_check não encontrado").toBeGreaterThan(0);
    expect(
      valoresDoMapaDeAutoria().size,
      "a função de autoria (origemDaMensagem) sumiu de messages/_handler.ts, ou os retornos deixaram de ser literais: nos dois casos a leitura fica cega, e cega ela concorda com tudo",
    ).toBeGreaterThan(0);

    expect(oferecidos.has("ai"), "o rótulo da IA sumiu do componente").toBe(true);
    expect(emitidos.has("external_device"), "ninguém mais grava external_device?").toBe(true);
    expect(
      emitidos.has("system"),
      "o valor que a #866 criou (token de servidor não é a IA) não foi lido em emissor nenhum",
    ).toBe(true);
  });

  it("todo rótulo que a tela oferece corresponde a um valor que alguém GRAVA", () => {
    const orfaos = [...oferecidos]
      .filter((v) => !produzidos.has(v))
      .filter((v) => !(v in ROTULO_SEM_EMISSOR_DE_PROPOSITO));

    expect(
      orfaos,
      `MessageBubble nomeia ${JSON.stringify(orfaos)}, mas nenhuma linha de ` +
        `app/, lib/ ou workers/ grava esse valor em messages.sent_via, e ele não ` +
        `é o DEFAULT da coluna ('${padrao}'). Um rótulo que o dado nunca produz é ` +
        `controle decorativo: a tela promete uma distinção que o motor não faz. ` +
        `Emissores achados: ${JSON.stringify([...produzidos].sort())}.`,
    ).toEqual([]);
  });

  it("todo valor que alguém grava tem rótulo — senão a distinção morre calada", () => {
    const mudos = [...produzidos]
      .filter((v) => !oferecidos.has(v))
      .filter((v) => !(v in EMISSOR_SEM_ROTULO_DE_PROPOSITO));

    expect(
      mudos,
      `estes valores chegam a messages.sent_via e o balão não os nomeia: ` +
        `${JSON.stringify(mudos)}. Emitidos por: ` +
        JSON.stringify(Object.fromEntries([...emitidos].map(([k, v]) => [k, [...new Set(v)]]))),
    ).toEqual([]);
  });

  it("todo rótulo oferecido é um valor que o BANCO aceita", () => {
    const foraDoCheck = [...oferecidos].filter((v) => !vocabulario.has(v));
    expect(
      foraDoCheck,
      `o componente nomeia ${JSON.stringify(foraDoCheck)}, que o CHECK ` +
        `messages_sent_via_check recusa (${JSON.stringify([...vocabulario].sort())}).`,
    ).toEqual([]);
  });
});
