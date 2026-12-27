import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  type PruneDb,
  BATCH_SIZE,
  hadEffect,
  pruneHistory,
} from "@/app/api/v1/cron/data-retention/route";
import {
  DEFAULT_AI_TELEMETRY_RETENTION_DAYS,
  MIN_AI_TELEMETRY_RETENTION_DAYS,
} from "@/lib/retention/policy";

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

const FN = "fn_purge_expired_turn_traces";
const LEGACY_FN = "fn_expurgar_traco_do_turno_vencido";
const ROOT = join(__dirname, "..", "..");
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(ROOT, "supabase", "legacy-migrations", "20261027013000_9021_o_traco_do_turno_tem_prazo.sql"),
  "utf8",
);
const CRON = readFileSync(join(ROOT, "app", "api", "v1", "cron", "data-retention", "route.ts"), "utf8");

function databaseGravador(returns: Record<string, number[]> = {}): {
  db: PruneDb;
  chamadas: { nome: string; dias: number; limite: number }[];
} {
  const calls: { nome: string; dias: number; limite: number }[] = [];
  const remaining = Object.fromEntries(Object.entries(returns).map(([k, v]) => [k, [...v]]));
  const db: PruneDb = {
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
    const r = await pruneHistory(db, {});

    expect(ofPodaDoTraco(calls)).toEqual([
      { nome: FN, dias: DEFAULT_AI_TELEMETRY_RETENTION_DAYS, limite: BATCH_SIZE },
    ]);
    expect(r.retencao_traco_dias).toBe(DEFAULT_AI_TELEMETRY_RETENTION_DAYS);
  });

  it("the telemetry knob moves BOTH prunings — the trace does not have its own window", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const r = await pruneHistory(db, { AI_TELEMETRY_RETENTION_DAYS: "500" });

    expect(ofPodaDoTraco(calls)[0]?.dias).toBe(500);
    expect(calls.find((c) => c.nome === "fn_purge_expired_ai_telemetry")?.dias).toBe(500);
    expect(r.retencao_traco_dias).toBe(500);
  });

  it("knob below the floor is raised, with notice naming the key", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const r = await pruneHistory(db, { AI_TELEMETRY_RETENTION_DAYS: "1" });

    expect(ofPodaDoTraco(calls)[0]?.dias).toBe(MIN_AI_TELEMETRY_RETENTION_DAYS);
    expect(r.avisos).toEqual([expect.stringContaining("AI_TELEMETRY_RETENTION_DAYS")]);
  });

  it("drains in batches: full batch asks for another, incomplete batch for", async () => {
    const { db, chamadas: calls } = databaseGravador({ [FN]: [BATCH_SIZE, 3] });
    const r = await pruneHistory(db, {});

    expect(ofPodaDoTraco(calls)).toHaveLength(2);
    expect(r.tracos_apagados).toBe(BATCH_SIZE + 3);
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

    const r = await pruneHistory(db, {});
    expect(r.falhas).toEqual([expect.stringContaining(FN)]);

    expect(calls.some((c) => c.nome === "fn_purge_expired_ai_telemetry")).toBe(true);
  });
});

describe("round that only erased trace still audit", () => {
  it("traces_deleted > 0 → there was an effect", async () => {
    const { db } = databaseGravador({ [FN]: [7] });
    const r = await pruneHistory(db, {});
    expect(r.tracos_apagados).toBe(7);
    expect(hadEffect(r)).toBe(true);
  });

  it("nothing erased → no effect (the other direction)", async () => {
    const { db } = databaseGravador();
    expect(hadEffect(await pruneHistory(db, {}))).toBe(false);
  });
});

describe("dash SQL: family form and same numbers as TypeScript", () => {
  function definition(source: string, name: string): string {
    const start = source.toLowerCase().lastIndexOf(`create or replace function public.${name}(`);
    expect(start, `INSTRUMENTO: ${name} ausente`).toBeGreaterThan(-1);
    return source.slice(start, source.indexOf("$$;", start));
  }

  it("the baseline body is the SAME as migration 9021", () => {


    expect(definition(BASELINE, FN).split("$$")[1]).toBe(definition(MIGRATION, LEGACY_FN).split("$$")[1]);
  });

  it("is set, without line selector, and the floor lives in the body", () => {
    const c = definition(BASELINE, FN);
    expect(c).toMatch(/security definer/i);
    expect(c).toMatch(/set search_path to 'public', 'pg_temp'/i);

    expect(c).toMatch(
      new RegExp(
        `create or replace function public\\.${FN}\\(p_retencao_dias integer default null::integer, p_limite integer default null::integer\\)`,
        "i",
      ),
    );
    expect(c).toContain(`greatest(coalesce(p_retencao_dias, ${DEFAULT_AI_TELEMETRY_RETENTION_DAYS}), ${MIN_AI_TELEMETRY_RETENTION_DAYS})`);
    expect(c).toContain("interval");
    expect(c).toContain("limit v_limite");
  });

  it("revoked from both origins and granted only to the server, in BOTH artifacts", () => {
    const signature = `public.${FN}(p_retencao_dias integer, p_limite integer)`;
    expect(BASELINE).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated, service_role;`);
    expect(BASELINE.match(new RegExp(`^GRANT .* ON FUNCTION public\\.${FN}\\(.*\\) TO .*;$`, "gm"))).toEqual([
      `GRANT ALL ON FUNCTION ${signature} TO service_role;`,
    ]);
    expect(MIGRATION).toContain(
      `revoke execute on function public.${LEGACY_FN}(int,int) from public, anon, authenticated;`,
    );
    expect(MIGRATION).toContain(`grant  execute on function public.${LEGACY_FN}(int,int) to service_role;`);
  });

  it("cron calls for the union of the loop and the name is in it", () => {
    expect(CRON).toContain(`"${FN}"`);
    expect(CRON).toMatch(
      new RegExp(`executarDreno\\(falhas, "${FN}", \\(\\) => drenar\\(db, "${FN}", telemetriaDeIa\\.dias\\)`),
    );
  });
});
