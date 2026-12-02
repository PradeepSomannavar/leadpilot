import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  GET,
  MAX_LOTES,
  type PodaDb,
  TAMANHO_DO_LOTE,
  houveEfeito,
  podarHistorico,
} from "@/app/api/v1/cron/data-retention/route";

import {
  RETENCAO_AUDITORIA_DIAS_PADRAO,
  RETENCAO_AUDITORIA_DIAS_PISO,
  RETENCAO_CANDIDATOS_GOLDEN_DIAS_PADRAO,
  RETENCAO_CANDIDATOS_GOLDEN_DIAS_PISO,
  RETENCAO_AVISO_DE_CASO_DIAS_PADRAO,
  RETENCAO_CONVERSA_DO_CASO_DIAS_PADRAO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,
  RETENCAO_ESPELHO_AGENDA_DIAS_PISO,
  RETENCAO_FILA_DIAS_PADRAO,
  RETENCAO_PASSAGEM_DIAS_PADRAO,
  RETENCAO_FILA_DIAS_PISO,
  RETENCAO_MIDIA_DIAS_PISO,
  RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO,
  RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO,
  RETENCAO_PROSPECCAO_DIAS_PADRAO,
  RETENCAO_PROSPECCAO_DIAS_PISO,
  RETENCAO_RASCUNHO_DIAS_PADRAO,
  RETENCAO_RASCUNHO_DIAS_PISO,
  RETENCAO_TETO_DIAS,
  interpretarRetencao,
} from "@/lib/retencao/politica";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: "segredo",
    INTERNAL_SECRET: "",
    JOB_QUEUE_RETENTION_DAYS: "",
    AUDIT_LOG_RETENTION_DAYS: "",
  },
}));
const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));


let answerRpc: { data: number | null; error: { message: string } | null } = {
  data: 0,
  error: null,
};
let contactsAnonymized: Array<{ id: string; organization_id: string }> = [];
let tablesRead: string[] = [];
let draftsDeleted: Array<{ id: string }> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => answerRpc,
    from: (table: string) => {
      tablesRead.push(table);
      const q: Record<string, unknown> = {
        eq: () => q,
        in: () => q,
        limit: () => q,
        then: (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: contactsAnonymized, error: null }).then(r),
      };
      let ordered = false;
      const erasing: Record<string, unknown> = {
        lt: () => erasing,
        select: () => erasing,
        order: () => {
          ordered = true;
          return erasing;
        },
        limit: () => {
          if (!ordered) throw new Error("PGRST109: A 'limit' was applied without an explicit 'order'");
          return erasing;
        },
        then: (r: (v: unknown) => unknown) =>
          Promise.resolve({ data: draftsDeleted, error: null }).then(r),
      };
      return { select: () => q, update: () => q, delete: () => erasing };
    },
  }),
}));

function databaseThatReturns(sequences: {
  fila: number[];
  auditoria: number[];

  rascunhos?: number[];

  midia?: Array<{ vencidas: number; orfas?: number; expurgadas?: number }>;
  erroEm?: string[];
  falhaDepoisDe?: { nome: string; lotes: number };

  erroRascunhos?: boolean;

  erroMidia?: boolean;
}): {
  db: PodaDb;
  chamadas: { nome: string; dias: number; limite: number }[];

  cortes: string[];

  lotesDeMidia: number[];
} {
  const calls: { nome: string; dias: number; limite: number }[] = [];
  const callsByName = new Map<string, number>();
  const cortes: string[] = [];
  const batchesOfMedia: number[] = [];
  const remaining = {
    fila: [...sequences.fila],
    auditoria: [...sequences.auditoria],
    rascunhos: [...(sequences.rascunhos ?? [0])],
    midia: [...(sequences.midia ?? [{ vencidas: 0, orfas: 0 }])],
  };
  const db: PodaDb = {
    async rpc(name, args) {
      const number = (callsByName.get(name) ?? 0) + 1;
      callsByName.set(name, number);
      calls.push({ nome: name, dias: args.p_retencao_dias, limite: args.p_limite });
      if (sequences.erroEm?.includes(name)) {


        return { data: null, error: { message: "permission denied (dublê)" } };
      }
      if (sequences.falhaDepoisDe?.nome === name && number > sequences.falhaDepoisDe.lotes) {
        return { data: null, error: { message: `timeout ao drenar ${name}` } };
      }
      const bucket = name === "fn_podar_fila_de_jobs" ? remaining.fila : remaining.auditoria;
      return { data: bucket.shift() ?? 0, error: null };
    },
    async apagarRascunhos(cut) {
      cortes.push(cut);
      if (sequences.erroRascunhos) {
        return { data: null, error: { message: "permission denied for table conversation_drafts" } };
      }
      return { data: remaining.rascunhos.shift() ?? 0, error: null };
    },
    async enfileirarMidia(batch) {
      batchesOfMedia.push(batch);
      if (sequences.erroMidia) {
        return { data: null, error: { message: "permission denied for function fn_enfileirar_midia_vencida" } };
      }
      return { data: remaining.midia.shift() ?? { vencidas: 0, orfas: 0 }, error: null };
    },
  };
  return { db, chamadas: calls, cortes, lotesDeMidia: batchesOfMedia };
}

describe("interpretRetention — the knob never drops the product", () => {
  it("missing or empty returns the default, without warning", () => {


    for (const bruto of [undefined, "", "   "]) {
      const r = interpretarRetencao(bruto, { chave: "K", padrao: 90, piso: 7 });
      expect(r).toEqual({ dias: 90, aviso: null });
    }
  });

  it("garbage returns the default WITH warning — never the reassuring phrase", () => {
    for (const bruto of ["noventa", "90d", "-1", "0", "1.5", "NaN"]) {
      const r = interpretarRetencao(bruto, { chave: "K", padrao: 90, piso: 7 });
      expect(r.dias, `entrada ${bruto}`).toBe(90);
      expect(r.aviso, `entrada ${bruto} sem aviso`).toContain("K=");
    }
  });

  it("value below the floor is HIGH, with warning", () => {
    const r = interpretarRetencao("2", { chave: "K", padrao: 90, piso: 7 });
    expect(r.dias).toBe(7);
    expect(r.aviso).toContain("=2 is below the floor of 7 days — using");
  });

  it("value above the ceiling is REDUCED to the ceiling, with a warning in the SAME format as the floor", () => {
    const r = interpretarRetencao("9999999", {
      chave: "AUDIT_LOG_RETENTION_DAYS",
      padrao: 90,
      piso: 7,
    });
    expect(r.dias).toBe(RETENCAO_TETO_DIAS);
    expect(r.aviso).toBe(
      `AUDIT_LOG_RETENTION_DAYS=9999999 is above the cap of ${RETENCAO_TETO_DIAS} days — ` +
        `using ${RETENCAO_TETO_DIAS}.`,
    );
  });

  it("value NO ceiling passes intact — the ceiling is inclusive", () => {
    expect(
      interpretarRetencao(String(RETENCAO_TETO_DIAS), { chave: "K", padrao: 90, piso: 7 }),
    ).toEqual({ dias: RETENCAO_TETO_DIAS, aviso: null });
  });

  it("valid value passes integer, without warning", () => {
    expect(interpretarRetencao("400", { chave: "K", padrao: 90, piso: 7 })).toEqual({
      dias: 400,
      aviso: null,
    });
  });
});

describe("pruneHistoric — the batch loop", () => {
  it("stops in the first incomplete batch (does not cost an extra trip)", async () => {
    const { db, chamadas: calls } = databaseThatReturns({
      fila: [TAMANHO_DO_LOTE, 7],
      auditoria: [0],
    });
    const r = await podarHistorico(db, {});
    expect(r.jobs_apagados).toBe(TAMANHO_DO_LOTE + 7);
    expect(r.lotes_fila).toBe(2);
    expect(r.fila_tem_resto).toBe(false);
    expect(r.lotes_auditoria).toBe(1);
    expect(calls.filter((c) => c.nome === "fn_podar_fila_de_jobs")).toHaveLength(2);
  });

  it("respects the ceiling by invocation and DECLARES that there is work left", async () => {


    const { db, chamadas: calls } = databaseThatReturns({
      fila: Array.from({ length: MAX_LOTES + 5 }, () => TAMANHO_DO_LOTE),
      auditoria: [0],
    });
    const r = await podarHistorico(db, {});
    expect(calls.filter((c) => c.nome === "fn_podar_fila_de_jobs")).toHaveLength(MAX_LOTES);
    expect(r.jobs_apagados).toBe(MAX_LOTES * TAMANHO_DO_LOTE);
    expect(r.fila_tem_resto).toBe(true);
  });

  it("asks bank for default days when .env is untouched", async () => {
    const { db, chamadas: calls } = databaseThatReturns({ fila: [0], auditoria: [0] });
    const r = await podarHistorico(db, {});
    expect(calls[0]).toEqual({
      nome: "fn_podar_fila_de_jobs",
      dias: RETENCAO_FILA_DIAS_PADRAO,
      limite: TAMANHO_DO_LOTE,
    });
    expect(calls[1]).toEqual({
      nome: "fn_expurgar_auditoria_vencida",
      dias: RETENCAO_AUDITORIA_DIAS_PADRAO,
      limite: TAMANHO_DO_LOTE,
    });
    expect(r.avisos).toEqual([]);
  });

  it("raises the knob below it to the floor and returns the warning", async () => {
    const { db, chamadas: calls } = databaseThatReturns({ fila: [0], auditoria: [0] });
    const r = await podarHistorico(db, {
      JOB_QUEUE_RETENTION_DAYS: "1",
      AUDIT_LOG_RETENTION_DAYS: "0",
    });
    expect(calls[0]?.dias).toBe(RETENCAO_FILA_DIAS_PISO);


    expect(calls[1]?.dias).toBe(RETENCAO_AUDITORIA_DIAS_PADRAO);
    expect(r.avisos).toHaveLength(2);
  });

  it("drains prospecting with standard 365 and raises the knob from 5 to floor 90", async () => {


    const { db, chamadas: calls } = databaseThatReturns({ fila: [0], auditoria: [0] });
    const r = await podarHistorico(db, { PROSPECCAO_RETENTION_DAYS: "5" });

    const ofProspecting = calls.find((c) => c.nome === "fn_expurgar_prospeccao_vencida");
    expect(ofProspecting?.dias).toBe(RETENCAO_PROSPECCAO_DIAS_PISO);
    expect(r.retencao_prospeccao_dias).toBe(RETENCAO_PROSPECCAO_DIAS_PISO);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toContain("PROSPECCAO_RETENTION_DAYS");
  });

  it("drains Jev's observations with default 90 and raises the knob from 7 to floor 30 (0421)", async () => {
    const withoutKnob = databaseThatReturns({ fila: [0], auditoria: [0] });
    await podarHistorico(withoutKnob.db, {});
    expect(withoutKnob.chamadas.find((c) => c.nome === "fn_expurgar_observacoes_do_jev")?.dias).toBe(
      RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO,
    );

    const { db, chamadas: calls } = databaseThatReturns({ fila: [0], auditoria: [0] });
    const r = await podarHistorico(db, { JEV_OBSERVACOES_RETENTION_DAYS: "7" });
    expect(calls.find((c) => c.nome === "fn_expurgar_observacoes_do_jev")?.dias).toBe(
      RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO,
    );
    expect(r.retencao_observacoes_do_jev_dias).toBe(RETENCAO_OBSERVACOES_DO_JEV_DIAS_PISO);
    expect(r.avisos).toEqual([expect.stringContaining("JEV_OBSERVACOES_RETENTION_DAYS")]);
  });

  it("a failing drain is NAMED and the sisters follow — the round is not all-or-nothing (#2508)", async () => {
    const { db, chamadas: calls } = databaseThatReturns({
      fila: [5],
      auditoria: [0],
      erroEm: ["fn_expurgar_auditoria_vencida"],
    });
    const r = await podarHistorico(db, {});

    expect(r.jobs_apagados, "a poda que rodou ANTES da falha perdeu a contagem").toBe(5);
    expect(r.auditoria_apagada).toBe(0);
    expect(r.falhas).toEqual([expect.stringContaining("fn_expurgar_auditoria_vencida")]);

    expect(calls.some((c) => c.nome === "fn_expurgar_espelho_da_agenda")).toBe(true);
  });

  it("error in ALL drains: rpc + media + drafts are named, without launching", async () => {
    const db: PodaDb = {
      async rpc(name) {
        return { data: null, error: { message: `permission denied for function ${name}` } };
      },
      async apagarRascunhos() {
        return { data: null, error: { message: "permission denied for table conversation_drafts" } };
      },
      async enfileirarMidia() {
        return { data: null, error: { message: "permission denied for function fn_enfileirar_midia_vencida" } };
      },
    };
    const r = await podarHistorico(db, {});



    expect(r.falhas).toHaveLength(18);
    expect(r.falhas.some((f) => f.includes("conversation_drafts"))).toBe(true);
    expect(r.falhas.some((f) => f.includes("fn_enfileirar_midia_vencida"))).toBe(true);
    expect(r.jobs_apagados).toBe(0);
  });

  it("⭐ drain interrupted in the middle: batches that have ALREADY passed are in the report (#2645)", async () => {
    const { db } = databaseThatReturns({
      fila: [3],
      auditoria: [TAMANHO_DO_LOTE, TAMANHO_DO_LOTE, TAMANHO_DO_LOTE],
      falhaDepoisDe: { nome: "fn_expurgar_auditoria_vencida", lotes: 2 },
    });
    const r = await podarHistorico(db, {});

    expect(r.auditoria_apagada, "o parcial dos lotes que passaram sumiu do relatório").toBe(
      TAMANHO_DO_LOTE * 2,
    );
    expect(r.lotes_auditoria).toBe(2);
    expect(r.falhas).toEqual([expect.stringContaining("fn_expurgar_auditoria_vencida")]);

    expect(r.jobs_apagados).toBe(3);
    expect(r.lotes_checkpoints).toBe(1);
  });

  it("drain name comes out ONCE in `falhas` — without duplicate prefix (#2645)", async () => {
    const { db } = databaseThatReturns({
      fila: [0],
      auditoria: [0],
      erroEm: ["fn_expurgar_auditoria_vencida"],
    });
    const r = await podarHistorico(db, {});

    const row = r.falhas.find((f) => f.includes("fn_expurgar_auditoria_vencida"))!;
    expect(row.startsWith("fn_expurgar_auditoria_vencida: ")).toBe(true);
    expect(row.match(/fn_expurgar_auditoria_vencida/g), "o nome saiu duplicado").toHaveLength(1);
  });

  it("long error message is cut off at 300, like the old way (#2645)", async () => {
    const db: PodaDb = {
      async rpc() {
        return { data: null, error: { message: "x".repeat(2000) } };
      },
      async apagarRascunhos() {
        return { data: 0, error: null };
      },
      async enfileirarMidia() {
        return { data: { vencidas: 0, orfas: 0 }, error: null };
      },
    };
    const r = await podarHistorico(db, {});


    expect(r.falhas).toHaveLength(16);
    for (const f of r.falhas) expect(f.length).toBeLessThanOrEqual(300);
  });
});

describe("the tenth pruning — the suggested draft expired (issue #1686)", () => {
  it("without knob, cuts 30 days behind the EXPIRATION date and reports the deadline", async () => {
    const { db, cortes } = databaseThatReturns({ fila: [0], auditoria: [0] });
    const before = Date.now();
    const r = await podarHistorico(db, {});

    expect(cortes).toHaveLength(1);
    const cut = Date.parse(cortes[0] as string);
    const expected = before - RETENCAO_RASCUNHO_DIAS_PADRAO * 86_400_000;
    expect(Math.abs(cut - expected)).toBeLessThan(10_000);
    expect(cut).toBeLessThan(before - 29 * 86_400_000);

    expect(r.retencao_rascunho_dias).toBe(RETENCAO_RASCUNHO_DIAS_PADRAO);
    expect(r.rascunhos_apagados).toBe(0);
    expect(r.lotes_rascunhos).toBe(1);
    expect(r.rascunhos_tem_resto).toBe(false);

    expect(r.avisos).toEqual([]);
  });

  it("knob below floor is RAISED to 7, with warning; garbage falls into pattern", async () => {
    const bottom = databaseThatReturns({ fila: [0], auditoria: [0] });
    const elevado = await podarHistorico(bottom.db, { DRAFT_RETENTION_DAYS: "1" });
    const cutElevado = Date.parse(bottom.cortes[0] as string);
    expect(Math.abs(cutElevado - (Date.now() - RETENCAO_RASCUNHO_DIAS_PISO * 86_400_000))).toBeLessThan(
      10_000,
    );
    expect(elevado.retencao_rascunho_dias).toBe(RETENCAO_RASCUNHO_DIAS_PISO);
    expect(elevado.avisos).toEqual([expect.stringContaining("DRAFT_RETENTION_DAYS")]);



    const lixo = databaseThatReturns({ fila: [0], auditoria: [0] });
    const r = await podarHistorico(lixo.db, { DRAFT_RETENTION_DAYS: "trezentos" });
    expect(r.retencao_rascunho_dias).toBe(RETENCAO_RASCUNHO_DIAS_PADRAO);
    expect(r.avisos).toEqual([expect.stringContaining("DRAFT_RETENTION_DAYS")]);
  });

  it("stops at incomplete lot and DECLARES rest when roof closes", async () => {
    const full = databaseThatReturns({
      fila: [0],
      auditoria: [0],
      rascunhos: Array.from({ length: MAX_LOTES + 3 }, () => TAMANHO_DO_LOTE),
    });
    const r = await podarHistorico(full.db, {});
    expect(full.cortes).toHaveLength(MAX_LOTES);
    expect(r.rascunhos_apagados).toBe(MAX_LOTES * TAMANHO_DO_LOTE);
    expect(r.rascunhos_tem_resto).toBe(true);

    const parcial = databaseThatReturns({
      fila: [0],
      auditoria: [0],
      rascunhos: [TAMANHO_DO_LOTE, 12],
    });
    const r2 = await podarHistorico(parcial.db, {});
    expect(parcial.cortes).toHaveLength(2);
    expect(r2.rascunhos_apagados).toBe(TAMANHO_DO_LOTE + 12);
    expect(r2.rascunhos_tem_resto).toBe(false);
    expect(r2.lotes_rascunhos).toBe(2);
  });

  it("error in the tenth pruning is NOMINATED and the sisters follow (#2508)", async () => {
    const db: PodaDb = {
      async rpc() {
        return { data: 0, error: null };
      },
      async apagarRascunhos() {
        return { data: null, error: { message: "permission denied for table conversation_drafts" } };
      },
      async enfileirarMidia() {
        return { data: { vencidas: 0, orfas: 0 }, error: null };
      },
    };
    const r = await podarHistorico(db, {});

    expect(r.falhas).toEqual([expect.stringContaining("conversation_drafts")]);
    expect(r.rascunhos_apagados).toBe(0);

    expect(r.lotes_fila).toBe(1);
    expect(r.lotes_checkpoints).toBe(1);
  });

  it("media pruning error (#1534) is NAMED and sisters follow (#2508)", async () => {
    const db: PodaDb = {
      async rpc() {
        return { data: 0, error: null };
      },
      async apagarRascunhos() {
        return { data: 0, error: null };
      },
      async enfileirarMidia() {
        return { data: null, error: { message: "permission denied for function fn_enfileirar_midia_vencida" } };
      },
    };
    const r = await podarHistorico(db, {});

    expect(r.falhas).toEqual([expect.stringContaining("fn_enfileirar_midia_vencida")]);
    expect(r.midia_enfileirada).toBe(0);
    expect(r.lotes_checkpoints).toBe(1);
  });
});

describe("there wasEffect — both directions", () => {
  const base = {
    jobs_apagados: 0,
    auditoria_apagada: 0,
    lotes_fila: 1,
    lotes_auditoria: 1,
    fila_tem_resto: false,
    auditoria_tem_resto: false,
    espelho_apagado: 0,

    nonces_apagados: 0,
    lotes_espelho: 0,
    espelho_tem_resto: false,
    retencao_fila_dias: RETENCAO_FILA_DIAS_PADRAO,
    retencao_auditoria_dias: RETENCAO_AUDITORIA_DIAS_PADRAO,
    retencao_espelho_dias: RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO,

    conversa_do_caso_apagada: 0,
    lotes_conversa_do_caso: 0,
    conversa_do_caso_tem_resto: false,
    retencao_conversa_do_caso_dias: RETENCAO_CONVERSA_DO_CASO_DIAS_PADRAO,

    passagens_apagadas: 0,
    lotes_passagens: 0,
    passagens_tem_resto: false,
    retencao_passagem_dias: RETENCAO_PASSAGEM_DIAS_PADRAO,

    avisos_de_caso_apagados: 0,
    lotes_avisos_de_caso: 0,
    avisos_de_caso_tem_resto: false,
    avisos_de_agendamento_apagados: 0,
    lotes_avisos_de_agendamento: 0,
    avisos_de_agendamento_tem_resto: false,
    retencao_aviso_de_caso_dias: RETENCAO_AVISO_DE_CASO_DIAS_PADRAO,

    prospeccao_apagada: 0,
    lotes_prospeccao: 0,
    prospeccao_tem_resto: false,
    retencao_prospeccao_dias: RETENCAO_PROSPECCAO_DIAS_PADRAO,

    observacoes_do_jev_apagadas: 0,
    lotes_observacoes_do_jev: 0,
    observacoes_do_jev_tem_resto: false,
    retencao_observacoes_do_jev_dias: RETENCAO_OBSERVACOES_DO_JEV_DIAS_PADRAO,

    rascunhos_apagados: 0,
    lotes_rascunhos: 0,
    rascunhos_tem_resto: false,
    retencao_rascunho_dias: RETENCAO_RASCUNHO_DIAS_PADRAO,

    candidatos_do_golden_apagados: 0,
    lotes_candidatos_do_golden: 0,
    candidatos_do_golden_tem_resto: false,
    retencao_candidatos_do_golden_dias: RETENCAO_CANDIDATOS_GOLDEN_DIAS_PADRAO,

    midia_enfileirada: 0,
    midia_expurgada: 0,
    lotes_midia: 0,
    midia_tem_resto: false,
    retencao_midia_dias: RETENCAO_MIDIA_DIAS_PISO,


    telemetria_de_ia_apagada: 0,
    lotes_telemetria_de_ia: 0,
    telemetria_de_ia_tem_resto: false,
    retencao_telemetria_de_ia_dias: 400,
    ritmo_de_envio_apagado: 0,
    lotes_ritmo_de_envio: 0,
    ritmo_de_envio_tem_resto: false,
    retencao_ritmo_de_envio_dias: 2,
    copias_enviadas_apagadas: 0,
    lotes_copias_enviadas: 0,
    copias_enviadas_tem_resto: false,
    retencao_copias_enviadas_dias: 30,
    checkpoints_apagados: 0,
    lotes_checkpoints: 0,
    checkpoints_tem_resto: false,
    retencao_checkpoints_dias: 180,

    tracos_apagados: 0,
    lotes_tracos: 0,
    tracos_tem_resto: false,
    retencao_traco_dias: 400,
    avisos: [] as string[],
    falhas: [] as string[],
  };

  it("round that did not delete anything DOES NOT occupy an audit line", () => {
    expect(houveEfeito(base)).toBe(false);
  });

  it("deleted nonce → audita, for the same reason as the other three", () => {
    expect(houveEfeito({ ...base, nonces_apagados: 1 })).toBe(true);
  });

  it("...and deleted unsuccessful prospecting candidate → ALSO audit (0408)", () => {
    expect(houveEfeito({ ...base, prospeccao_apagada: 1 })).toBe(true);
  });

  it("...and deleted Jev's expired observation → ALSO audit (0421)", () => {
    expect(houveEfeito({ ...base, observacoes_do_jev_apagadas: 1 })).toBe(true);
  });

  it("...and deleted expired draft → ALSO audit (issue #1686)", () => {
    expect(houveEfeito({ ...base, rascunhos_apagados: 1 })).toBe(true);
  });

  it("...and erased trace of the expired shift → ALSO audit (0778, #3201)", () => {
    expect(houveEfeito({ ...base, tracos_apagados: 1 })).toBe(true);
  });

  it("...and deleted the unsuccessful golden set candidate → ALSO audit (0428)", () => {
    expect(houveEfeito({ ...base, candidatos_do_golden_apagados: 1 })).toBe(true);
  });

  it("deleted job → audit; deleted audit → audit", () => {


    expect(houveEfeito({ ...base, jobs_apagados: 1 })).toBe(true);
    expect(houveEfeito({ ...base, auditoria_apagada: 1 })).toBe(true);
  });

  it("...and deleted the conversation about the case → ALSO audit (migration 0281)", () => {
    expect(houveEfeito({ ...base, conversa_do_caso_apagada: 1 })).toBe(true);
  });

  it("...and deleted expired ticket → ALSO audit (migration 0291)", () => {
    expect(houveEfeito({ ...base, passagens_apagadas: 1 })).toBe(true);
  });

  it("...and deleted overdue notice delivery → ALSO audit (migration 0292)", () => {
    expect(houveEfeito({ ...base, avisos_de_caso_apagados: 1 })).toBe(true);
    expect(houveEfeito({ ...base, avisos_de_agendamento_apagados: 1 })).toBe(true);
  });

  it("...and deleted the calendar mirror → ALSO audit (migration 0187)", () => {
    expect(houveEfeito({ ...base, espelho_apagado: 1 })).toBe(true);
  });
});

describe("TypeScript floors and SQL floors are the same numbers", () => {
  it("the four policy values appear literally in baseline.sql", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const sql = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");
    const block = sql.slice(sql.indexOf("-- ---- poda da fila e expurgo do audit (migration 0167)"));
    expect(block.length).toBeGreaterThan(500);
    expect(block).toContain(`greatest(coalesce(p_retencao_dias, ${RETENCAO_FILA_DIAS_PADRAO}), ${RETENCAO_FILA_DIAS_PISO})`);
    expect(block).toContain(
      `greatest(coalesce(p_retencao_dias, ${RETENCAO_AUDITORIA_DIAS_PADRAO}), ${RETENCAO_AUDITORIA_DIAS_PISO})`,
    );
  });

  it("...and the one with the calendar mirror too (migration 0187)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const sql = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");
    const block = sql.slice(sql.indexOf("-- ---- o espelho do Google é cache com prazo: função (migration 0187)"));
    expect(block.length).toBeGreaterThan(500);
    expect(block).toContain(
      `greatest(coalesce(p_retencao_dias, ${RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO}), ${RETENCAO_ESPELHO_AGENDA_DIAS_PISO})`,
    );
  });

  it("...and that of candidates for the golden set too (migration 0428)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const sql = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");
    const block = sql.slice(
      sql.indexOf("-- ---- os candidatos ao golden set viram linha de rótulo (migration 0428) ----"),
    );
    expect(block.length).toBeGreaterThan(500);
    expect(block).toContain(
      `greatest(coalesce(p_retencao_dias, ${RETENCAO_CANDIDATOS_GOLDEN_DIAS_PADRAO}), ${RETENCAO_CANDIDATOS_GOLDEN_DIAS_PISO})`,
    );
  });
});

describe("the HTTP handler — failure enters the track, void does not", () => {
  function requestAuthorized(): Parameters<typeof GET>[0] {

    return { headers: new Headers({ authorization: "Bearer segredo" }) } as never;
  }

  beforeEach(() => {
    auditou.mockClear();
    contactsAnonymized = [];
    draftsDeleted = [];
    tablesRead = [];
  });

  it("round that did not delete anything responds 200 and does NOT audit", async () => {
    answerRpc = { data: 0, error: null };
    const answer = await GET(requestAuthorized());
    expect(answer.status).toBe(200);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("round that erased AUDITA — the purge of the audit leaves a trace", async () => {
    answerRpc = { data: 7, error: null };
    await GET(requestAuthorized());
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { jobs_apagados: 7 },
    });
  });

  it("round that only deleted DRAFT expired also AUDITA (issue #1686)", async () => {
    answerRpc = { data: 0, error: null };
    draftsDeleted = [{ id: "rascunho-1" }];
    const answer = await GET(requestAuthorized());
    expect(answer.status).toBe(200);
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { rascunhos_apagados: 1, jobs_apagados: 0 },
    });
  });

  it("round that FAILED responds 500 and AUDITS the failure", async () => {
    answerRpc = { data: null, error: { message: "permission denied for table api_audit_log" } };
    const answer = await GET(requestAuthorized());
    expect(answer.status).toBe(500);
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "retention.sweep_run",
      metadata: { falhou: true },
    });
  });

  it("⭐ partial pruning: the LGPD scan RUN anyway, and the trail takes the counts of what was deleted (#2508)", async () => {
    answerRpc = { data: null, error: { message: "permission denied for table api_audit_log" } };
    draftsDeleted = [{ id: "rascunho-1" }];
    const answer = await GET(requestAuthorized());

    expect(answer.status, "poda parcial precisa continuar sinalizando 500").toBe(500);
    expect(tablesRead, "a varredura de LGPD foi pulada por causa da poda").toContain("contacts");

    expect(auditou).toHaveBeenCalledTimes(1);
    const metadata = (auditou.mock.calls[0]?.[0] as { metadata: Record<string, unknown> }).metadata;
    expect(metadata).toMatchObject({ falhou: true, rascunhos_apagados: 1 });
    expect(Array.isArray(metadata.falhas), "as falhas têm de ir NOMEADAS na trilha").toBe(true);
    expect((metadata.falhas as string[]).length).toBeGreaterThan(0);

    const body = (await answer.json()) as { error: { details: Record<string, unknown> } };
    expect(body.error.details, "o 500 perdeu o relatório da rodada").toMatchObject({
      rascunhos_apagados: 1,
      anonimizacoes_examinadas: 0,
    });
    expect(Array.isArray(body.error.details.falhas)).toBe(true);
  });
});
