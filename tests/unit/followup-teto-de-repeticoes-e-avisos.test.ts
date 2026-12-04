import { describe, expect, it, vi } from "vitest";

import {
  runSilenceSweep,
  type SilencePointer,
  type SilenceSweepDb,
} from "../../lib/followup/silence-sweep";
import { triggerConfigSchema } from "../../lib/followup/api-schemas";
import {
  avisosDoGatilho,
  validateFlowForPublish,
  PUBLISH_WARNING_CODES,
} from "../../lib/followup/validate-publish";

const DEPS_BASE = {
  gateDb: { loadEnabledPublishedFollowupAgents: async () => [] },
  clock: () => new Date("2026-10-15T12:00:00Z"),
};

function fakeDb(opts: {
  teto?: number;
  contagem?: Map<string, number>;
  omitirMetodo?: boolean;
  insert?: SilenceSweepDb["insertEnrollment"];
}): SilenceSweepDb {
  const pointer: SilencePointer = {
    id: "p-1",
    organization_id: "org-1",
    active_version_id: "v-1",
    threshold_minutes: 1440,
    segments: [],
    ...(opts.teto ? { max_enrollments_por_contato: opts.teto } : {}),
  };
  const db: SilenceSweepDb = {
    loadActiveSilencePointers: async () => [pointer],
    loadSilentContactIds: async () => ["novato", "veterano"],
    loadContatosComRetornoVivo: async () => new Set<string>(),
    loadEncerramentosDoFluxo: async () => new Map(),
    loadContatosComPessoaNoComando: async () => new Set<string>(),
    loadContatosComInscricaoViva: async () => new Set<string>(),
    loadTriggerNode: async () => ({ id: "t-1", pedeAgente: false }),
    loadContactIdsEmCooldown: async () => new Set<string>(),
    insertEnrollment: opts.insert ?? (async () => ({ inserted: true })),
  };
  if (!opts.omitirMetodo) {
    db.loadContagemDeInscricoes = async () => opts.contagem ?? new Map();
  }
  return db;
}

describe("ceiling of repetitions in the sweep", () => {
  it("whoever hit the ceiling is left out; Who still has time comes in", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({
      teto: 3,
      contagem: new Map([
        ["novato", 1],
        ["veterano", 3],
      ]),
      insert,
    });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_teto_de_repeticoes).toBe(1);
    expect(summary.enrolled).toBe(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ contact_id: "novato" }));
  });

  it("count ABOVE the ceiling also slashes (not equality)", async () => {
    const db = fakeDb({ teto: 2, contagem: new Map([["veterano", 9]]) });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_teto_de_repeticoes).toBe(1);
    expect(summary.enrolled).toBe(1);
  });

  it("WITHOUT configured ceiling: the count is not even consulted", async () => {
    const db = fakeDb({ contagem: new Map([["veterano", 99]]) });
    const espia = vi.fn(db.loadContagemDeInscricoes!);
    db.loadContagemDeInscricoes = espia;

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(espia).not.toHaveBeenCalled();
    expect(summary.skipped_teto_de_repeticoes).toBe(0);
    expect(summary.enrolled).toBe(2);
  });

  it("configured ceiling and adapter without method: fault CLOSED", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({ teto: 3, omitirMetodo: true, insert });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.enrolled).toBe(0);
    expect(summary.skipped_teto_de_repeticoes).toBe(2);
    expect(insert).not.toHaveBeenCalled();
  });

  it("contact absent from the count counts as zero and enters", async () => {
    const db = fakeDb({ teto: 1, contagem: new Map([["veterano", 1]]) });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.enrolled).toBe(1);
    expect(summary.skipped_teto_de_repeticoes).toBe(1);
  });
});

describe("the ceiling contract", () => {
  const base = { kind: "silence", params: { threshold_minutes: 1440 } };

  it("accepts 1 to 50", () => {
    for (const n of [1, 3, 50]) {
      const cfg = { ...base, params: { ...base.params, max_enrollments_por_contato: n } };
      expect(triggerConfigSchema.safeParse(cfg).success).toBe(true);
    }
  });

  it("refuses 0, negative and fractional — 0 is said by OMITTING the field", () => {
    for (const n of [0, -1, 2.5, 51]) {
      const cfg = { ...base, params: { ...base.params, max_enrollments_por_contato: n } };
      expect(triggerConfigSchema.safeParse(cfg).success).toBe(false);
    }
  });

  it("the usual trigger, without the field, remains valid", () => {
    expect(triggerConfigSchema.safeParse(base).success).toBe(true);
  });
});

describe("trigger warnings in publication", () => {
  const silence = (params: Record<string, unknown>) =>
    triggerConfigSchema.parse({ kind: "silence", params: { threshold_minutes: 180, ...params } });

  it("flow of raw silence yields the THREE warnings", () => {
    const notices = avisosDoGatilho(silence({}));
    expect(notices.map((a) => a.code).sort()).toEqual([...PUBLISH_WARNING_CODES].sort());
  });

  it("each filled knob silences its warning, and only your", () => {
    expect(avisosDoGatilho(silence({ max_silence_minutes: 360 })).map((a) => a.code)).toEqual([
      "silencio_sem_limite_de_repeticoes",
      "silencio_alcanca_nao_atendido",
    ]);
    expect(
      avisosDoGatilho(silence({ max_enrollments_por_contato: 3 })).map((a) => a.code),
    ).toEqual(["silencio_sem_teto", "silencio_alcanca_nao_atendido"]);
    expect(
      avisosDoGatilho(silence({ exige_resposta_da_equipe: true })).map((a) => a.code),
    ).toEqual(["silencio_sem_teto", "silencio_sem_limite_de_repeticoes"]);
  });

  it("with all three filled in, no warning", () => {
    const notices = avisosDoGatilho(
      silence({
        max_silence_minutes: 360,
        max_enrollments_por_contato: 3,
        exige_resposta_da_equipe: true,
      }),
    );
    expect(notices).toEqual([]);
  });

  it("trigger that is NOT silent does not give any warning", () => {
    expect(avisosDoGatilho(triggerConfigSchema.parse({ kind: "manual" }))).toEqual([]);
    expect(
      avisosDoGatilho(
        triggerConfigSchema.parse({
          kind: "stage_change",
          params: { stage_id: "44444444-4444-4444-8444-444444444444" },
        }),
      ),
    ).toEqual([]);
  });

  it("missing trigger does not give warning (nothing to say about what is not known)", () => {
    expect(avisosDoGatilho(undefined)).toEqual([]);
  });

  it("every warning message tells you what to DO, not just that there is something wrong", () => {
    for (const notice of avisosDoGatilho(silence({}))) {
      expect(notice.message.length).toBeGreaterThan(80);
    }
  });
});

describe("the compatibility of the validation result", () => {
  const graphValido = {
    nodes: [
      { id: "t", type: "trigger", label: "Começo", position: { x: 0, y: 0 }, config: {} },
      {
        id: "a",
        type: "action",
        label: "Manda",
        position: { x: 0, y: 0 },
        config: { mode: "text", body: "Oi" },
      },
      { id: "f", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "e0", source: "t", target: "a", priority: 0, condition: { type: "always" } },
      { id: "e1", source: "a", target: "f", priority: 0, condition: { type: "always" } },
    ],
  };

  it("without a trigger in the context, success does NOT gain a new field (old consumer intact)", () => {
    const r = validateFlowForPublish(graphValido as never, {});
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings).toBeUndefined();
  });

  it("with raw silence trigger, success carries the warnings", () => {
    const r = validateFlowForPublish(graphValido as never, {
      trigger: triggerConfigSchema.parse({ kind: "silence", params: { threshold_minutes: 180 } }),
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.warnings).toHaveLength(3);
  });

  it("FAILURE graph remains disapproved, and warnings travel alongside errors", () => {
    const withoutTrigger = { nodes: [], edges: [] };
    const r = validateFlowForPublish(withoutTrigger as never, {
      trigger: triggerConfigSchema.parse({ kind: "silence", params: { threshold_minutes: 180 } }),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {

      expect(r.errors.length).toBeGreaterThan(0);
      expect(r.warnings).toHaveLength(3);
    }
  });
});
