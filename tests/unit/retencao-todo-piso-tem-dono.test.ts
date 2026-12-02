import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const POLICY = readFileSync(join(ROOT, "lib", "retencao", "politica.ts"), "utf8");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");


const OWNER_IN_SQL: Record<string, string> = {
  FILA: "fn_podar_fila_de_jobs",
  AUDITORIA: "fn_expurgar_auditoria_vencida",
  ESPELHO_AGENDA: "fn_expurgar_espelho_da_agenda",
  CONVERSA_DO_CASO: "fn_expurgar_conversa_do_caso_vencida",
  PASSAGEM: "fn_expurgar_passagens_vencidas",
  AVISO_DE_CASO: "fn_expurgar_avisos_de_caso_vencidos",
  PROSPECCAO: "fn_expurgar_prospeccao_vencida",

  OBSERVACOES_DO_JEV: "fn_expurgar_observacoes_do_jev",

  CANDIDATOS_GOLDEN: "fn_expurgar_candidatos_do_golden",

  TELEMETRIA_DE_IA: "fn_expurgar_telemetria_de_ia_vencida",
  RITMO_DE_ENVIO: "fn_expurgar_ritmo_de_envio_vencido",
  COPIAS_ENVIADAS: "fn_expurgar_copias_enviadas_vencidas",
  CHECKPOINTS: "fn_expurgar_checkpoints_superados",
};

const OWNER_BY_COLUMN: Record<string, readonly [string, string]> = {
  MIDIA: ["fn_enfileirar_midia_vencida", "o.media_retention_days"],
};

const WITHOUT_FUNCTION_IN_SQL: Record<string, string> = {
  CAPTACAO: "admin client",
  RASCUNHO: "admin client",
};

function pairsDeclared(): string[] {
  const names = [...POLICY.matchAll(/export const RETENCAO_([A-Z_]+)_DIAS_PADRAO\b/g)]
    .map((m) => m[1] as string);
  return [...new Set(names)].sort();
}

function value(prefix: string, which: "PADRAO" | "PISO"): number {
  const m = new RegExp(`export const RETENCAO_${prefix}_DIAS_${which}\\s*=\\s*(\\d+)`).exec(POLICY);
  if (!m) throw new Error(`INSTRUMENTO: não achei RETENCAO_${prefix}_DIAS_${which} em politica.ts`);
  return Number(m[1]);
}

function bodyOfFunction(name: string): string {
  const i = BASELINE.lastIndexOf(`create or replace function public.${name}(`);
  if (i < 0) throw new Error(`INSTRUMENTO: função ${name} não existe no baseline`);
  const end = BASELINE.indexOf("$$;", i);
  return BASELINE.slice(i, end > i ? end : i + 4000);
}

describe("every retention floor has an owner in the SQL, or written exemption", () => {
  it("the scan finds the pairs (void guard)", () => {


    expect(pairsDeclared().length).toBeGreaterThanOrEqual(4);
  });

  it("every declared pair is mapped: either it has the owner function, or it is exempt", () => {


    const orfaos = pairsDeclared().filter(
      (p) => !(p in OWNER_IN_SQL) && !(p in OWNER_BY_COLUMN) && !(p in WITHOUT_FUNCTION_IN_SQL),
    );
    expect(
      orfaos,
      "Par de retenção exportado em politica.ts sem dono: acrescente a função " +
        "que o aplica em DONO_NO_SQL, ou isente em SEM_FUNCAO_NO_SQL escrevendo " +
        "a razão em politica.ts. Piso que só existe no TypeScript é decorativo.",
    ).toEqual([]);
  });

  it.each(Object.keys(OWNER_IN_SQL))("the floor of %s is in the body of its function", (prefix) => {
    const fn = OWNER_IN_SQL[prefix] as string;
    const expected = `greatest(coalesce(p_retencao_dias, ${value(prefix, "PADRAO")}), ${value(prefix, "PISO")})`;


    expect(bodyOfFunction(fn)).toContain(expected);
  });

  it.each(Object.keys(OWNER_BY_COLUMN))("the floor of %s is in the body of its function", (prefix) => {
    const [fn, column] = OWNER_BY_COLUMN[prefix] as readonly [string, string];
    const expected = `greatest(coalesce(${column}, ${value(prefix, "PADRAO")}), ${value(prefix, "PISO")})`;
    expect(bodyOfFunction(fn)).toContain(expected);
  });

  it.each(Object.entries(WITHOUT_FUNCTION_IN_SQL))(
    "%s's exemption has the reason written in politica.ts",
    (prefix, excerpt) => {
      const i = POLICY.indexOf(`RETENCAO_${prefix}_DIAS_PADRAO`);
      expect(i).toBeGreaterThan(-1);


      expect(POLICY.slice(Math.max(0, i - 2500), i + 500)).toContain(excerpt);
    },
  );
});
