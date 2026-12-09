import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const POLICY = readFileSync(join(ROOT, "lib", "retention", "politica.ts"), "utf8");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");


const OWNER_IN_SQL: Record<string, string> = {
  QUEUE: "fn_podar_fila_de_jobs",
  AUDIT: "fn_expurgar_auditoria_vencida",
  CALENDAR_MIRROR: "fn_expurgar_espelho_da_agenda",
  CASE_CONVERSATION: "fn_expurgar_conversa_do_caso_vencida",
  HANDOFF: "fn_expurgar_passagens_vencidas",
  CASE_NOTICE: "fn_expurgar_avisos_de_caso_vencidos",
  PROSPECTING: "fn_expurgar_prospeccao_vencida",

  JEV_OBSERVATION: "fn_expurgar_observacoes_do_jev",

  GOLDEN_CANDIDATE: "fn_expurgar_candidatos_do_golden",

  AI_TELEMETRY: "fn_expurgar_telemetria_de_ia_vencida",
  SEND_PACE: "fn_expurgar_ritmo_de_envio_vencido",
  SENT_COPY: "fn_expurgar_copias_enviadas_vencidas",
  CHECKPOINT: "fn_expurgar_checkpoints_superados",
};

const OWNER_BY_COLUMN: Record<string, readonly [string, string]> = {
  MEDIA: ["fn_enfileirar_midia_vencida", "o.media_retention_days"],
};

const WITHOUT_FUNCTION_IN_SQL: Record<string, string> = {
  LEAD_CAPTURE: "admin client",
  DRAFT: "admin client",
};

function pairsDeclared(): string[] {
  const names = [...POLICY.matchAll(/export const DEFAULT_([A-Z_]+)_RETENTION_DAYS\b/g)]
    .map((m) => m[1] as string);
  return [...new Set(names)].sort();
}

function value(prefix: string, which: "DEFAULT" | "MIN"): number {
  const m = new RegExp(`export const ${which}_${prefix}_RETENTION_DAYS\\s*=\\s*(\\d+)`).exec(POLICY);
  if (!m) throw new Error(`INSTRUMENTO: não achei ${which}_${prefix}_RETENTION_DAYS em politica.ts`);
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
    const expected = `greatest(coalesce(p_retencao_dias, ${value(prefix, "DEFAULT")}), ${value(prefix, "MIN")})`;


    expect(bodyOfFunction(fn)).toContain(expected);
  });

  it.each(Object.keys(OWNER_BY_COLUMN))("the floor of %s is in the body of its function", (prefix) => {
    const [fn, column] = OWNER_BY_COLUMN[prefix] as readonly [string, string];
    const expected = `greatest(coalesce(${column}, ${value(prefix, "DEFAULT")}), ${value(prefix, "MIN")})`;
    expect(bodyOfFunction(fn)).toContain(expected);
  });

  it.each(Object.entries(WITHOUT_FUNCTION_IN_SQL))(
    "%s's exemption has the reason written in politica.ts",
    (prefix, excerpt) => {
      const i = POLICY.indexOf(`DEFAULT_${prefix}_RETENTION_DAYS`);
      expect(i).toBeGreaterThan(-1);


      expect(POLICY.slice(Math.max(0, i - 2500), i + 500)).toContain(excerpt);
    },
  );
});
