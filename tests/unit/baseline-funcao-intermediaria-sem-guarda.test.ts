import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

const rowOf = (sql: string, post: number): number => sql.slice(0, post).split("\n").length;


const GUARDS_STRONG = ["full", "support", "mfa"] as const;
type StoresStrong = (typeof GUARDS_STRONG)[number];

interface Definition {
  nome: string;
  pos: number;
  linha: number;
  guardas: Record<StoresStrong, number>;
  corpo: string;
}

function definitions(sql: string): Definition[] {
  const achadas: Definition[] = [];
  const re = /create\s+(?:or\s+replace\s+)?function\s+(?:"public"|public)\s*\.\s*"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
  for (let m = re.exec(sql); m !== null; m = re.exec(sql)) {
    const opens = /\$([a-z_]*)\$/i.exec(sql.slice(m.index, m.index + 1200));
    if (!opens) continue;
    const brand = opens[0];
    const end = sql.indexOf(brand, m.index + opens.index + brand.length);
    if (end === -1) continue;
    const bruto = sql.slice(m.index, end + brand.length);
    const cont = (rx: RegExp) => (bruto.match(rx) ?? []).length;
    achadas.push({
      nome: m[1]!.toLowerCase(),
      pos: m.index,
      linha: rowOf(sql, m.index),
      guardas: {
        full: cont(/fn_is_platform_admin_full/gi),
        support: cont(/fn_support_write_allowed/gi),
        mfa: cont(/fn_session_mfa_proven/gi),
      },
      corpo: bruto
        .split("\n")
        .map((l) => l.replace(/--.*$/, ""))
        .join(" ")
        .replace(/\$[a-z_]*\$/gi, "###")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase(),
    });
  }
  return achadas;
}

interface Intermediate {
  chave: string;
  linhaDaIntermediaria: number;
  linhaDaFinal: number;
  faltando: StoresStrong[];
}

function intermediariasWithoutStores(sql: string): Intermediate[] {
  const start = sql.search(/^-- ---- .* \(migration \d+\) ----/m);
  const byName = new Map<string, Definition[]>();
  for (const d of definitions(sql)) byName.set(d.nome, [...(byName.get(d.nome) ?? []), d]);

  const achadas: Intermediate[] = [];
  for (const [name, list] of byName) {
    if (list.length < 2) continue;
    const endLocal = list[list.length - 1]!;
    let n = 0;
    for (const d of list.slice(0, -1)) {
      if (d.pos < start) continue;
      if (d.corpo === endLocal.corpo) continue;
      n++;
      const missing = GUARDS_STRONG.filter((g) => endLocal.guardas[g] > d.guardas[g]);
      if (missing.length > 0) {
        achadas.push({
          chave: `${name} #${n}`,
          linhaDaIntermediaria: d.linha,
          linhaDaFinal: endLocal.linha,
          faltando: [...missing],
        });
      }
    }
  }
  return achadas.sort((a, b) => a.chave.localeCompare(b.chave));
}

const WITHOUT_STORES_DECLARED = new Map<string, string>([
  ["fn_conversation_assign #1", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["fn_conversation_assign #2", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["fn_conversation_assign #3", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["fn_conversation_assign #4", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["fn_conversation_assign #5", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["emit_event #1", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["fn_mesclar_contatos #1", "sem `fn_support_write_allowed`; a guarda nasceu depois (linha 18687)"],
  ["fn_agenda_settings #1", "sem `fn_session_mfa_proven`; a guarda nasceu depois (linha 21931)"],
  ["fn_appointment_change_core #1", "sem `fn_session_mfa_proven`; a guarda nasceu depois (linha 21931)"],
  ["fn_google_selection #1", "sem `fn_session_mfa_proven`; a guarda nasceu depois (linha 21931)"],
  ["fn_google_resolve #1", "sem `fn_session_mfa_proven`; a guarda nasceu depois (linha 21931)"],
]);

const SINTETICO = `
create or replace function public.fn_enfraquece (p text) returns void language plpgsql as $$
begin perform 1; end $$;

create or replace function public.fn_pre_apendice (p text) returns void language plpgsql as $$
begin perform 1; end $$;

-- ---- apêndice (migration 9999) ----
create or replace function public.fn_enfraquece (p text) returns void language plpgsql as $$
begin perform 1; end $$;

create or replace function public.fn_enfraquece (p text) returns void language plpgsql as $$
begin perform public.fn_session_mfa_proven(); end $$;

create or replace function public.fn_igual (p text) returns void language plpgsql as $$
begin perform public.fn_session_mfa_proven(); perform 1; end $$;

create or replace function public.fn_igual (p text) returns void language plpgsql as $$
begin perform public.fn_session_mfa_proven(); end $$;

create or replace function public.fn_final_afrouxa (p text) returns void language plpgsql as $$
begin perform public.fn_session_mfa_proven(); end $$;

create or replace function public.fn_final_afrouxa (p text) returns void language plpgsql as $$
begin perform 1; end $$;

create or replace function public.fn_pre_apendice (p text) returns void language plpgsql as $$
begin perform public.fn_session_mfa_proven(); end $$;
`;

describe("intermediate function does not weaken strong guard", () => {
  it("the instrument, against known forms", () => {
    const achadas = intermediariasWithoutStores(SINTETICO);

    expect(achadas.map((a) => a.chave)).toEqual(["fn_enfraquece #1"]);
    expect(achadas[0]!.faltando).toEqual(["mfa"]);
    expect(achadas.map((a) => a.chave)).not.toContain("fn_igual #1");
    expect(achadas.map((a) => a.chave)).not.toContain("fn_final_afrouxa #1");
    expect(achadas.map((a) => a.chave)).not.toContain("fn_pre_apendice #1");


    expect(definitions(SINTETICO).length).toBeGreaterThanOrEqual(8);
  });

  it("only the declared ones, and none of the declared ones age", () => {
    const keys = intermediariasWithoutStores(BASELINE).map((a) => a.chave);
    expect(
      [...keys].sort(),
      "intermediária nova enfraquecendo guarda forte rumo à final: conserte (se a guarda já existir " +
        "antes dela) ou declare em SEM_GUARDA_DECLARADAS com o motivo.\n",
    ).toEqual([...WITHOUT_STORES_DECLARED.keys()].sort());
    expect(
      [...WITHOUT_STORES_DECLARED.keys()].filter((k) => !keys.includes(k)),
      "a intermediária declarada deixou de enfraquecer guarda: remova de SEM_GUARDA_DECLARADAS",
    ).toEqual([]);
  });

  it("legacy pass of fn_lgpd_anonymize_contact uses `_full` — hole from #2196 does not return due to interrupted pass", () => {
    expect(intermediariasWithoutStores(BASELINE).map((a) => a.chave)).not.toContain(
      "fn_lgpd_anonymize_contact #1",
    );
    expect(
      BASELINE,
      "o portão sem scope da #2196 reapareceu no baseline — uma atualização interrompida o deixaria de pé",
    ).not.toContain("fn_is_platform_admin() and support is null");
  });
});
