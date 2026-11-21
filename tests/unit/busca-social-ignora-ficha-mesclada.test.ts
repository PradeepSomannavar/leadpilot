import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { RAIZ_DO_REPO } from "./helpers/varrer-codigo";

const ALVO = "lib/channels/zernio/ingest.ts";

function semComentarios(ts: string): string {
  return ts.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

export function cadeiasDeContacts(ts: string): string[] {
  const limpo = semComentarios(ts);
  const cadeias: string[] = [];
  const abre = /\.from\(\s*["'`]contacts["'`]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = abre.exec(limpo)) !== null) {
    const resto = limpo.slice(m.index);
    // O terminador é o primeiro `;` — as cadeias do supabase-js sempre acabam
    // nele, mesmo quebradas em dez linhas.
    const fim = resto.indexOf(";");
    cadeias.push(resto.slice(0, fim === -1 ? resto.length : fim));
  }
  return cadeias;
}

/** Só as cadeias que consultam a identidade social. */
export function buscasPorIdentidadeSocial(ts: string): string[] {
  return cadeiasDeContacts(ts).filter(
    (c) => /\.(eq|in)\(\s*["'`]social_identity["'`]/.test(c) && /\.select\(/.test(c),
  );
}

export function ignoraFichaMesclada(cadeia: string): boolean {
  return /\.is\(\s*["'`]is_merged_into["'`]\s*,\s*null\s*\)/.test(cadeia);
}

const FONTE = readFileSync(path.join(RAIZ_DO_REPO, ALVO), "utf8");
const BUSCAS = buscasPorIdentidadeSocial(FONTE);

describe("busca por social_identity em public.contacts", () => {
  it("enxerga o corpus que existe — varredura que não acha nada é varredura que não olhou", () => {
    expect(BUSCAS.length).toBeGreaterThanOrEqual(2);
  });

  it("ignora a ficha mesclada em TODA busca por identidade social", () => {
    const semGuarda = BUSCAS.filter((c) => !ignoraFichaMesclada(c)).map(
      (c) => `${ALVO} — busca por social_identity sem '.is("is_merged_into", null)': ${c.slice(0, 120).replace(/\s+/g, " ").trim()}`,
    );
    expect(semGuarda).toEqual([]);
  });

  it("acusa o defeito e absolve o conserto", () => {
    const defeito = `const { data } = await admin.from("contacts").select("id").eq("organization_id", org).eq("social_identity", identity).maybeSingle();`;
    const conserto = `const { data } = await admin.from("contacts").select("id").eq("organization_id", org).eq("social_identity", identity).is("is_merged_into", null).maybeSingle();`;

    expect(buscasPorIdentidadeSocial(defeito).map(ignoraFichaMesclada)).toEqual([false]);
    expect(buscasPorIdentidadeSocial(conserto).map(ignoraFichaMesclada)).toEqual([true]);

    // Prosa não é código: o defeito citado num comentário não reprova ninguém.
    expect(buscasPorIdentidadeSocial(`// ${defeito}`)).toEqual([]);

    const comProsaNoMeio = `await admin.from("contacts").select("id")\n  // por que a guarda existe\n  .eq("organization_id", org).eq("social_identity", identity).is("is_merged_into", null).maybeSingle();`;
    expect(buscasPorIdentidadeSocial(comProsaNoMeio).map(ignoraFichaMesclada)).toEqual([true]);

    // Outra tabela com o mesmo nome de coluna não é alvo desta cerca.
    expect(
      buscasPorIdentidadeSocial(
        `await admin.from("contacts_arquivo").select("id").eq("social_identity", x);`,
      ),
    ).toEqual([]);

    // Escrita (insert) não é busca — não se filtra ficha mesclada ao criar.
    expect(
      buscasPorIdentidadeSocial(
        `await admin.from("contacts").insert({ social_identity: identity }).select("id").single();`,
      ),
    ).toEqual([]);
  });
});
