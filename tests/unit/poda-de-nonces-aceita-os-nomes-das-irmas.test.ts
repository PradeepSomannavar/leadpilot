import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const BASELINE = readFileSync("supabase/baseline.sql", "utf8");
const CRON = readFileSync("app/api/v1/cron/data-retention/route.ts", "utf8");
const MIGRATION = readFileSync(
  "supabase/migrations/20260920120000_0364_a_poda_de_nonces_aceita_os_nomes_das_irmas.sql",
  "utf8",
);


const NAMES_DO_CRON = ["p_retencao_dias", "p_limite"];

const PODAS = [
  "fn_podar_fila_de_jobs",
  "fn_expurgar_auditoria_vencida",
  "fn_expurgar_espelho_da_agenda",
  "fn_expurgar_nonces_de_oauth",
  "fn_expurgar_conversa_do_caso_vencida",
  "fn_expurgar_passagens_vencidas",
  "fn_expurgar_avisos_de_caso_vencidos",

  "fn_expurgar_traco_do_turno_vencido",
];

const TARGET = "fn_expurgar_nonces_de_oauth";

const RE_CREATES = (fn: string) =>
  new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+"?public"?\\s*\\.\\s*"?${fn}"?\\s*\\(`,
    "gi",
  );

const RE_DROPS = new RegExp(
  `drop\\s+function\\s+if\\s+exists\\s+"?public"?\\s*\\.\\s*"?${TARGET}"?\\s*\\(\\s*int\\s*,\\s*int\\s*\\)`,
  "gi",
);

function namesDeclared(text: string, fn: string): string[][] {
  const achados: string[][] = [];
  for (const m of text.matchAll(RE_CREATES(fn))) {
    const opens = (m.index ?? 0) + m[0].length - 1;
    let depth = 0;
    let closes = -1;
    for (let i = opens; i < text.length; i += 1) {
      if (text[i] === "(") depth += 1;
      else if (text[i] === ")") {
        depth -= 1;
        if (depth === 0) {
          closes = i;
          break;
        }
      }
    }
    if (closes === -1) continue;
    achados.push(
      text
        .slice(opens + 1, closes)
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0] ?? "")
        .filter((name) => name.length > 0),
    );
  }
  return achados;
}


function signatureInEffective(text: string, fn: string): string[] {
  const all = namesDeclared(text, fn);
  expect(all.length, `${fn} não é declarada em create or replace no arquivo`).toBeGreaterThan(0);
  return all[all.length - 1]!;
}

describe("OAuth nonce pruning accepts sister names", () => {
  it("cron speaks two names, and these are", () => {
    const cited = [...new Set(CRON.match(/\bp_[a-z_]+\b/g) ?? [])].sort();
    expect(cited).toEqual([...NAMES_DO_CRON].sort());
    expect(CRON).toMatch(/await db\.rpc\(nome, \{\s*p_retencao_dias: dias,\s*p_limite: TAMANHO_DO_LOTE,/);
  });

  it("pruning the same loop declares exactly both names", () => {
    for (const fn of PODAS) {
      expect(signatureInEffective(BASELINE, fn), `${fn} não declara os nomes que o cron envia`)
        .toEqual(NAMES_DO_CRON);
    }
  });

  it("cron calls them all through the same loop", () => {
    for (const fn of PODAS) {
      expect(CRON, `${fn} não é chamada pelo cron`).toContain(`"${fn}"`);
    }
  });

  it("NEW installation drops old signature before recreating (baseline)", () => {
    const drops = [...BASELINE.matchAll(RE_DROPS)].map((m) => m.index ?? -1);
    const creates = [...BASELINE.matchAll(RE_CREATES(TARGET))].map((m) => m.index ?? -1);
    expect(drops.length, "supabase/baseline.sql não derruba a assinatura (int, int)").toBeGreaterThan(0);
    expect(creates.length).toBeGreaterThan(0);
    expect(Math.min(...drops)).toBeLessThan(Math.max(...creates));
  });

  it("UPDATE drops old signature before recreating (0364)", () => {
    const drops = [...MIGRATION.matchAll(RE_DROPS)].map((m) => m.index ?? -1);
    const creates = [...MIGRATION.matchAll(RE_CREATES(TARGET))].map((m) => m.index ?? -1);
    expect(drops.length, "a 0364 não derruba a assinatura (int, int)").toBeGreaterThan(0);
    expect(creates.length).toBeGreaterThan(0);
    expect(Math.min(...drops)).toBeLessThan(Math.max(...creates));
  });

  it("New installation and existing installation receive the SAME signature", () => {
    expect(signatureInEffective(MIGRATION, TARGET)).toEqual(signatureInEffective(BASELINE, TARGET));
    expect(signatureInEffective(MIGRATION, TARGET)).toEqual(NAMES_DO_CRON);
    expect(MIGRATION).toMatch(
      /revoke execute on function public\.fn_expurgar_nonces_de_oauth\(int, int\) from public, anon, authenticated;/,
    );
    expect(MIGRATION).toMatch(
      /grant execute on function public\.fn_expurgar_nonces_de_oauth\(int, int\) to service_role;/,
    );
  });
});
