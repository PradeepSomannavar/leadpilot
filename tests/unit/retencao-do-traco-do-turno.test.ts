import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  type PodaDb,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
} from "@/app/api/v1/cron/data-retention/route";
import {
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
} from "@/lib/retencao/politica";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo", INTERNAL_SECRET: "" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: 0, error: null }),
    from: () => ({
      delete: () => ({ lt: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) }),
    }),
  }),
}));

const FN = "fn_expurgar_traco_do_turno_vencido";
const ROOT = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(ROOT, "supabase", "migrations", "20261027013000_9021_o_traco_do_turno_tem_prazo.sql"),
  "utf8",
);
const CRON = readFileSync(join(ROOT, "app", "api", "v1", "cron", "data-retention", "route.ts"), "utf8");

function databaseGravador(returns: Record<string, number[]> = {}): {
  db: PodaDb;
  chamadas: { nome: string; dias: number; limite: number }[];
} {
  const calls: { nome: string; dias: number; limite: number }[] = [];
  const remaining = Object.fromEntries(Object.entries(returns).map(([k, v]) => [k, [...v]]));
  const db: PodaDb = {
    async rpc(name, args) {
      calls.push({ nome: name, dias: args.p_retencao_dias, limite: args.p_limite });
      return { data: remaining[name]?.shift() ?? 0, error: null };
    },
    async apagarRascunhos() {
      return { data: 0, error: null };
    },
    async enfileirarMidia() {
      return { data: { vencidas: 0, orfas: 0 }, error: null };
    },
  };
  return { db, chamadas: calls };
}

const ofPodaDoTraco = (calls: { nome: string; dias: number; limite: number }[]) =>
  calls.filter((c) => c.nome === FN);

describe("cron drains shift trace with AI telemetry deadline", () => {
  it("without knob, a call with telemetry pattern and loop lot", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const r = await podarHistorico(db, {});

    expect(ofPodaDoTraco(calls)).toEqual([
      { nome: FN, dias: RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO, limite: TAMANHO_DO_LOTE },
    ]);
    expect(r.retencao_traco_dias).toBe(RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO);
  });

  it("the telemetry knob moves BOTH prunings — the trace does not have its own window", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const r = await podarHistorico(db, { AI_TELEMETRY_RETENTION_DAYS: "500" });

    expect(ofPodaDoTraco(calls)[0]?.dias).toBe(500);
    expect(calls.find((c) => c.nome === "fn_expurgar_telemetria_de_ia_vencida")?.dias).toBe(500);
    expect(r.retencao_traco_dias).toBe(500);
  });

  it("knob below the floor is raised, with notice naming the key", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const r = await podarHistorico(db, { AI_TELEMETRY_RETENTION_DAYS: "1" });

    expect(ofPodaDoTraco(calls)[0]?.dias).toBe(RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO);
    expect(r.avisos).toEqual([expect.stringContaining("AI_TELEMETRY_RETENTION_DAYS")]);
  });

  it("drains in batches: full batch asks for another, incomplete batch for", async () => {
    const { db, chamadas: calls } = databaseGravador({ [FN]: [TAMANHO_DO_LOTE, 3] });
    const r = await podarHistorico(db, {});

    expect(ofPodaDoTraco(calls)).toHaveLength(2);
    expect(r.tracos_apagados).toBe(TAMANHO_DO_LOTE + 3);
    expect(r.lotes_tracos).toBe(2);
    expect(r.tracos_tem_resto).toBe(false);
  });

  it("dash pruning failure is NAMED and does not drop sisters", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const original = db.rpc.bind(db);
    db.rpc = async (name, args) => {
      if (name === FN) return { data: null, error: { message: "permission denied" } };
      return original(name, args);
    };

    const r = await podarHistorico(db, {});
    expect(r.falhas).toEqual([expect.stringContaining(FN)]);

    expect(calls.some((c) => c.nome === "fn_expurgar_telemetria_de_ia_vencida")).toBe(true);
  });
});

describe("round that only erased trace still audit", () => {
  it("traces_deleted > 0 → there was an effect", async () => {
    const { db } = databaseGravador({ [FN]: [7] });
    const r = await podarHistorico(db, {});
    expect(r.tracos_apagados).toBe(7);
    expect(houveEfeito(r)).toBe(true);
  });

  it("nothing erased → no effect (the other direction)", async () => {
    const { db } = databaseGravador();
    expect(houveEfeito(await podarHistorico(db, {}))).toBe(false);
  });
});

describe("dash SQL: family form and same numbers as TypeScript", () => {
  function body(source: string): string {
    const i = source.lastIndexOf(`create or replace function public.${FN}(`);
    expect(i, `INSTRUMENTO: ${FN} ausente`).toBeGreaterThan(-1);
    return source.slice(i, source.indexOf("$$;", i));
  }

  it("the baseline body is the SAME as migration 9021", () => {


    expect(body(BASELINE)).toBe(body(MIGRATION));
  });

  it("is set, without line selector, and the floor lives in the body", () => {
    const c = body(BASELINE);
    expect(c).toContain("security definer");
    expect(c).toContain("set search_path = public, pg_temp");

    expect(c).toMatch(
      new RegExp(
        `create or replace function public\\.${FN}\\(\\s*p_retencao_dias int default null,\\s*p_limite int default null\\s*\\)`,
      ),
    );
    expect(c).toContain(`greatest(coalesce(p_retencao_dias, ${RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO}), ${RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO})`);
    expect(c).toContain("interval");
    expect(c).toContain("limit v_limite");
  });

  it("revoked from both origins and granted only to the server, in BOTH artifacts", () => {
    for (const source of [BASELINE, MIGRATION]) {
      expect(source).toContain(
        `revoke execute on function public.${FN}(int,int) from public, anon, authenticated;`,
      );
      expect(source).toContain(`grant  execute on function public.${FN}(int,int) to service_role;`);
    }
  });

  it("cron calls for the union of the loop and the name is in it", () => {
    expect(CRON).toContain(`"${FN}"`);
    expect(CRON).toMatch(
      new RegExp(`executarDreno\\(falhas, "${FN}", \\(\\) => drenar\\(db, "${FN}", telemetriaDeIa\\.dias\\)`),
    );
  });
});
