import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET,
  type PodaDb,
  type ResultadoDaRetencao,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
} from "@/app/api/v1/cron/data-retention/route";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import {
  RETENCAO_CHECKPOINTS_DIAS_PADRAO,
  RETENCAO_CHECKPOINTS_DIAS_PISO,
  RETENCAO_COPIAS_ENVIADAS_DIAS_PADRAO,
  RETENCAO_COPIAS_ENVIADAS_DIAS_PISO,
  RETENCAO_RITMO_DE_ENVIO_DIAS_PADRAO,
  RETENCAO_RITMO_DE_ENVIO_DIAS_PISO,
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
  RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
} from "@/lib/retencao/politica";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: "segredo", INTERNAL_SECRET: "" },
}));
const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));


let deletedByFunction: Record<string, number> = {};
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string) => ({ data: deletedByFunction[name] ?? 0, error: null }),
    from: () => {
      const q: Record<string, unknown> = {
        eq: () => q,
        in: () => q,
        limit: () => q,
        then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
      };
      const erasing: Record<string, unknown> = {
        lt: () => erasing,
        select: () => erasing,
        order: () => erasing,
        limit: () => erasing,
        then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
      };
      return { select: () => q, update: () => q, delete: () => erasing };
    },
  }),
}));

const NEW = {
  "fn_expurgar_telemetria_de_ia_vencida": {
    chave: "AI_TELEMETRY_RETENTION_DAYS",
    padrao: RETENCAO_TELEMETRIA_DE_IA_DIAS_PADRAO,
    piso: RETENCAO_TELEMETRIA_DE_IA_DIAS_PISO,
    campo: "telemetria_de_ia_apagada",
  },
  "fn_expurgar_ritmo_de_envio_vencido": {
    chave: "PACING_LEDGER_RETENTION_DAYS",
    padrao: RETENCAO_RITMO_DE_ENVIO_DIAS_PADRAO,
    piso: RETENCAO_RITMO_DE_ENVIO_DIAS_PISO,
    campo: "ritmo_de_envio_apagado",
  },
  "fn_expurgar_copias_enviadas_vencidas": {
    chave: "OUTBOUND_COPIES_RETENTION_DAYS",
    padrao: RETENCAO_COPIAS_ENVIADAS_DIAS_PADRAO,
    piso: RETENCAO_COPIAS_ENVIADAS_DIAS_PISO,
    campo: "copias_enviadas_apagadas",
  },
  "fn_expurgar_checkpoints_superados": {
    chave: "LEAD_CHECKPOINT_RETENTION_DAYS",
    padrao: RETENCAO_CHECKPOINTS_DIAS_PADRAO,
    piso: RETENCAO_CHECKPOINTS_DIAS_PISO,
    campo: "checkpoints_apagados",
  },
} as const;
type New = keyof typeof NEW;
const NAMES = Object.keys(NEW) as New[];

function databaseGravador(returns: Partial<Record<string, number[]>> = {}): {
  db: PodaDb;
  chamadas: { nome: string; dias: number }[];
} {
  const calls: { nome: string; dias: number }[] = [];
  const remaining = Object.fromEntries(Object.entries(returns).map(([k, v]) => [k, [...(v ?? [])]]));
  const db: PodaDb = {
    async rpc(name, args) {
      calls.push({ nome: name, dias: args.p_retencao_dias });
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

describe("pruneHistoric — the four AI prunings", () => {
  it("without knob, calls each function ONCE with the pattern and without warning", async () => {
    const { db, chamadas: calls } = databaseGravador();
    const r = await podarHistorico(db, {});
    for (const name of NAMES) {
      const ofValue = calls.filter((c) => c.nome === name);
      expect(ofValue, name).toEqual([{ nome: name, dias: NEW[name].padrao }]);
    }
    expect(r.avisos).toEqual([]);
  });

  it.each(NAMES)("%s: knob below the floor is HIGH, with notice naming the key", async (name) => {
    const { chave: key, piso: floor } = NEW[name];
    const { db, chamadas: calls } = databaseGravador();
    const r = await podarHistorico(db, { [key]: "1" } as Parameters<typeof podarHistorico>[1]);
    expect(calls.find((c) => c.nome === name)?.dias).toBe(floor);
    expect(r.avisos).toEqual([expect.stringContaining(key)]);
  });

  it("drains in batches: full batch asks for another, incomplete batch for", async () => {
    const { db, chamadas: calls } = databaseGravador({
      fn_expurgar_checkpoints_superados: [TAMANHO_DO_LOTE, 3],
    });
    const r = await podarHistorico(db, {});
    expect(calls.filter((c) => c.nome === "fn_expurgar_checkpoints_superados")).toHaveLength(2);
    expect(r.checkpoints_apagados).toBe(TAMANHO_DO_LOTE + 3);
    expect(r.lotes_checkpoints).toBe(2);
    expect(r.checkpoints_tem_resto).toBe(false);
  });

  it("the report provides the effective deadline for each", async () => {
    const { db } = databaseGravador();
    const r = await podarHistorico(db, { AI_TELEMETRY_RETENTION_DAYS: "500" });
    expect(r.retencao_telemetria_de_ia_dias).toBe(500);
    expect(r.retencao_ritmo_de_envio_dias).toBe(RETENCAO_RITMO_DE_ENVIO_DIAS_PADRAO);
    expect(r.retencao_copias_enviadas_dias).toBe(RETENCAO_COPIAS_ENVIADAS_DIAS_PADRAO);
    expect(r.retencao_checkpoints_dias).toBe(RETENCAO_CHECKPOINTS_DIAS_PADRAO);
  });
});

describe("there was Effect — round that only pruned the AI still audits", () => {
  it.each(NAMES)("only %s went out → there was an effect", async (name) => {
    const { db } = databaseGravador({ [name]: [1] });
    const r: ResultadoDaRetencao = await podarHistorico(db, {});
    expect(r[NEW[name].campo]).toBe(1);
    expect(houveEfeito(r)).toBe(true);
  });

  it("nothing erased → no effect (the other direction)", async () => {
    const { db } = databaseGravador();
    expect(houveEfeito(await podarHistorico(db, {}))).toBe(false);
  });
});

describe("o handler HTTP", () => {
  beforeEach(() => {
    auditou.mockClear();
    deletedByFunction = {};
  });

  it("round that only deleted checkpoint surpassed writes retention.sweep_run with the count", async () => {
    deletedByFunction = { fn_expurgar_checkpoints_superados: 4 };
    const answer = await GET({ headers: new Headers({ authorization: "Bearer segredo" }) } as never);
    expect(answer.status).toBe(200);
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { checkpoints_apagados: 4, jobs_apagados: 0 },
    });
  });
});

describe("guards live in the body of baseline functions", () => {
  const ROOT = join(__dirname, "..", "..");
  const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
  const MIGRATIONS = join(ROOT, "supabase", "migrations");

  function body(source: string, name: New): string {
    const i = source.lastIndexOf(`create or replace function public.${name}(`);
    if (i < 0) throw new Error(`INSTRUMENTO: ${name} ausente`);
    return source.slice(i, source.indexOf("$$;", i));
  }

  function latestDefining(): Map<New, { arquivo: string; fonte: string }> {
    const files = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const achadas = new Map<New, { arquivo: string; fonte: string }>();
    for (let i = files.length - 1; i >= 0 && achadas.size < NAMES.length; i -= 1) {
      const file = files[i]!;
      const source = readFileSync(join(MIGRATIONS, file), "utf8");
      for (const name of NAMES) {
        if (!achadas.has(name) && source.includes(`create or replace function public.${name}(`)) {
          achadas.set(name, { arquivo: file, fonte: source });
        }
      }
    }
    for (const name of NAMES) {

      if (!achadas.has(name)) throw new Error(`INSTRUMENTO: nenhuma migration define ${name}`);
    }
    return achadas;
  }
  const DEFINING = latestDefining();

  it.each(NAMES)("%s: the body of the baseline is the SAME as the last migration that defines it", (name) => {
    const definidora = DEFINING.get(name)!;
    expect(body(BASELINE, name), definidora.arquivo).toBe(body(definidora.fonte, name));
  });

  it.each(NAMES)("%s: revoked from both sources and granted only to the server", (name) => {
    expect(BASELINE).toContain(
      `revoke execute on function public.${name}(int,int) from public, anon, authenticated;`,
    );
    expect(BASELINE).toContain(`grant  execute on function public.${name}(int,int) to service_role;`);
  });

  it.each(NAMES)("%s: the only parameter is age and lot — no row selector", (name) => {
    const signature = body(BASELINE, name).slice(0, 200);
    expect(signature).toMatch(/\(\s*p_retencao_dias int default null,\s*p_limite int default null\s*\)/);
  });

  it("telemetry: legacy copy of 0130 doesn't exit (update.sh would resurrect it)", () => {
    expect(body(BASELINE, "fn_expurgar_telemetria_de_ia_vencida")).toContain(
      "c.legacy_invocation_id is null",
    );
  });

  it("rhythm: only those who have a NEWER shipment of the same number leave", () => {
    expect(body(BASELINE, "fn_expurgar_ritmo_de_envio_vencido")).toMatch(
      /n\.channel_session_id = p\.channel_session_id\s+and n\.sent_at > p\.sent_at/,
    );
  });

  it("copies: the minimum window in SQL is SPINNING_DEFAULTS", () => {


    const c = body(BASELINE, "fn_expurgar_copias_enviadas_vencidas");
    expect(c).toContain(`greatest(${SPINNING_DEFAULTS.windowSize}, case when`);
    expect(c).toContain(`coalesce(j.janela, ${SPINNING_DEFAULTS.windowSize})`);
  });

  it("checkpoints: the boundary is the SAME columns that latestCheckpoint filters", () => {
    const c = body(BASELINE, "fn_expurgar_checkpoints_superados");
    const reader = readFileSync(join(ROOT, "lib", "agent-engine", "agent", "inbound-turn.ts"), "utf8");


    const crop = /and conversation_id=\$3 and service_revision=\$4 and demanda_id is not distinct from \$5::uuid and demanda_revision is not distinct from \$6::bigint/;
    expect(reader).toMatch(crop);
    for (const col of ["conversation_id", "service_revision", "demanda_id", "demanda_revision"]) {
      expect(c, col).toContain(`n.${col} is not distinct from k.${col}`);
    }
    expect(c).toContain("n.seq > k.seq");
    expect(c).toContain("payload->>'origin_job_id'");
    expect(c).toContain("j.status in ('pending', 'running')");
  });

  it("event_log is OUT of all new pruning", () => {
    for (const name of NAMES) expect(body(BASELINE, name), name).not.toContain("event_log");
  });
});
