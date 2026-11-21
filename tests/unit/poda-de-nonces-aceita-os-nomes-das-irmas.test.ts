import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const BASELINE = readFileSync("supabase/baseline.sql", "utf8");
const CRON = readFileSync("app/api/v1/cron/data-retention/route.ts", "utf8");
const MIGRATION = readFileSync(
  "supabase/migrations/20260920120000_0364_a_poda_de_nonces_aceita_os_nomes_das_irmas.sql",
  "utf8",
);

/** Os dois nomes que o cron manda em `db.rpc(nome, { ... })`. */
const NOMES_DO_CRON = ["p_retencao_dias", "p_limite"];

const PODAS = [
  "fn_podar_fila_de_jobs",
  "fn_expurgar_auditoria_vencida",
  "fn_expurgar_espelho_da_agenda",
  "fn_expurgar_nonces_de_oauth",
  "fn_expurgar_conversa_do_caso_vencida",
  "fn_expurgar_passagens_vencidas",
  "fn_expurgar_avisos_de_caso_vencidos",
  // 0778 (#3201): o traço do turno, com a janela da telemetria da IA.
  "fn_expurgar_traco_do_turno_vencido",
];

const ALVO = "fn_expurgar_nonces_de_oauth";

const RE_CRIA = (fn: string) =>
  new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+"?public"?\\s*\\.\\s*"?${fn}"?\\s*\\(`,
    "gi",
  );

const RE_DERRUBA = new RegExp(
  `drop\\s+function\\s+if\\s+exists\\s+"?public"?\\s*\\.\\s*"?${ALVO}"?\\s*\\(\\s*int\\s*,\\s*int\\s*\\)`,
  "gi",
);

function nomesDeclarados(texto: string, fn: string): string[][] {
  const achados: string[][] = [];
  for (const m of texto.matchAll(RE_CRIA(fn))) {
    const abre = (m.index ?? 0) + m[0].length - 1;
    let profundidade = 0;
    let fecha = -1;
    for (let i = abre; i < texto.length; i += 1) {
      if (texto[i] === "(") profundidade += 1;
      else if (texto[i] === ")") {
        profundidade -= 1;
        if (profundidade === 0) {
          fecha = i;
          break;
        }
      }
    }
    if (fecha === -1) continue;
    achados.push(
      texto
        .slice(abre + 1, fecha)
        .split(",")
        .map((p) => p.trim().split(/\s+/)[0] ?? "")
        .filter((nome) => nome.length > 0),
    );
  }
  return achados;
}

/** A assinatura em vigor num arquivo: a última declaração da função. */
function assinaturaEmVigor(texto: string, fn: string): string[] {
  const todas = nomesDeclarados(texto, fn);
  expect(todas.length, `${fn} não é declarada em create or replace no arquivo`).toBeGreaterThan(0);
  return todas[todas.length - 1]!;
}

describe("a poda de nonces de OAuth aceita os nomes das irmãs", () => {
  it("o cron fala dois nomes, e são estes", () => {
    const citados = [...new Set(CRON.match(/\bp_[a-z_]+\b/g) ?? [])].sort();
    expect(citados).toEqual([...NOMES_DO_CRON].sort());
    expect(CRON).toMatch(/await db\.rpc\(nome, \{\s*p_retencao_dias: dias,\s*p_limite: TAMANHO_DO_LOTE,/);
  });

  it("as podas do mesmo laço declaram exatamente os dois nomes", () => {
    for (const fn of PODAS) {
      expect(assinaturaEmVigor(BASELINE, fn), `${fn} não declara os nomes que o cron envia`)
        .toEqual(NOMES_DO_CRON);
    }
  });

  it("o cron chama todas pelo mesmo laço", () => {
    for (const fn of PODAS) {
      expect(CRON, `${fn} não é chamada pelo cron`).toContain(`"${fn}"`);
    }
  });

  it("a instalação NOVA derruba a assinatura antiga antes de recriar (baseline)", () => {
    const derruba = [...BASELINE.matchAll(RE_DERRUBA)].map((m) => m.index ?? -1);
    const cria = [...BASELINE.matchAll(RE_CRIA(ALVO))].map((m) => m.index ?? -1);
    expect(derruba.length, "supabase/baseline.sql não derruba a assinatura (int, int)").toBeGreaterThan(0);
    expect(cria.length).toBeGreaterThan(0);
    expect(Math.min(...derruba)).toBeLessThan(Math.max(...cria));
  });

  it("a ATUALIZAÇÃO derruba a assinatura antiga antes de recriar (0364)", () => {
    const derruba = [...MIGRATION.matchAll(RE_DERRUBA)].map((m) => m.index ?? -1);
    const cria = [...MIGRATION.matchAll(RE_CRIA(ALVO))].map((m) => m.index ?? -1);
    expect(derruba.length, "a 0364 não derruba a assinatura (int, int)").toBeGreaterThan(0);
    expect(cria.length).toBeGreaterThan(0);
    expect(Math.min(...derruba)).toBeLessThan(Math.max(...cria));
  });

  it("instalação nova e instalação existente recebem a MESMA assinatura", () => {
    expect(assinaturaEmVigor(MIGRATION, ALVO)).toEqual(assinaturaEmVigor(BASELINE, ALVO));
    expect(assinaturaEmVigor(MIGRATION, ALVO)).toEqual(NOMES_DO_CRON);
    expect(MIGRATION).toMatch(
      /revoke execute on function public\.fn_expurgar_nonces_de_oauth\(int, int\) from public, anon, authenticated;/,
    );
    expect(MIGRATION).toMatch(
      /grant execute on function public\.fn_expurgar_nonces_de_oauth\(int, int\) to service_role;/,
    );
  });
});
