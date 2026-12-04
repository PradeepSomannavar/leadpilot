import { describe, expect, it } from "vitest";

import { runSilenceSweep, type SilenceSweepDb, type SilenceSweepSummary } from "./silence-sweep";

const THRESHOLD_MINUTES = 120;

const DURATION_OF_BRANCH_MINUTES = 3;

const WINDOW_MINUTES = 200;

const T_0 = Date.parse("2026-09-25T12:00:00.000Z");

const MIN = 60_000;

interface Enrollment {
  contact_id: string;
  status: "active" | "completed";

  completa_em: number | null;

  updated_at: number;
}

function world(opts: { comGuarda: boolean }) {
  const now = { ms: T_0 };
  const enrollments: Enrollment[] = [];

  const db: SilenceSweepDb = {
    loadActiveSilencePointers: async () => [
      {
        id: "pointer-1",
        organization_id: "org-1",
        active_version_id: "version-1",
        threshold_minutes: THRESHOLD_MINUTES,
        segments: [],
      },
    ],

    loadSilentContactIds: async (_org, cutoffIso) =>
      T_0 - 300 * MIN <= Date.parse(cutoffIso) ? ["contato-a"] : [],
    loadContatosComRetornoVivo: async () => new Set<string>(),
    loadEncerramentosDoFluxo: async () => new Map(),
    loadContatosComPessoaNoComando: async () => new Set<string>(),
    loadTriggerNode: async () => ({ id: "no-trigger", pedeAgente: false }),
    loadContactIdsEmCooldown: async (_org, _pointer, contactIds, cutoffIso) => {
      if (!opts.comGuarda) return new Set<string>();
      const cut = Date.parse(cutoffIso);
      return new Set(
        enrollments
          .filter(
            (i) =>
              contactIds.includes(i.contact_id) &&
              i.status !== "active" &&
              i.updated_at >= cut,
          )
          .map((i) => i.contact_id),
      );
    },
    insertEnrollment: async (input) => {
      enrollments.push({
        contact_id: input.contact_id,
        status: "active",
        completa_em: now.ms + DURATION_OF_BRANCH_MINUTES * MIN,
        updated_at: now.ms,
      });
      return { inserted: true };
    },
    loadContatosComInscricaoViva: async (_org, contactIds) =>
      new Set(
        contactIds.filter((id) =>
          enrollments.some((i) => i.contact_id === id && i.status === "active"),
        ),
      ),
  };

  return {
    db,
    agora: now,
    inscricoes: enrollments,
    avancarMotor() {
      for (const i of enrollments) {
        if (i.status === "active" && i.completa_em !== null && i.completa_em <= now.ms) {
          i.status = "completed";
          i.updated_at = i.completa_em;
          i.completa_em = null;
        }
      }
    },
  };
}

const COUNTERS_ZERO: SilenceSweepSummary = {
  pointers_scanned: 0,
  pointers_gated_out: 0,
  enrolled: 0,
  skipped_existing: 0,
  skipped_cooldown: 0,
  skipped_pending_return: 0,
  skipped_reentry_pause: 0,
  skipped_human_owned: 0,
  skipped_sem_resposta_da_equipe: 0,
  skipped_resposta_a_automacao: 0,
  skipped_teto_de_repeticoes: 0,
  skipped_sem_agente_no_canal: 0,
  pointers_failed: 0,
};

async function runTicks(
  scenario: ReturnType<typeof world>,
  howManyMinutes: number,
): Promise<{ total: SilenceSweepSummary; noTique: SilenceSweepSummary[] }> {
  const total: SilenceSweepSummary = { ...COUNTERS_ZERO };
  const inTick: SilenceSweepSummary[] = [];

  for (let m = 0; m <= howManyMinutes; m++) {
    scenario.agora.ms = T_0 + m * MIN;
    scenario.avancarMotor();
    const summary = await runSilenceSweep({
      db: scenario.db,
      gateDb: { loadEnabledPublishedFollowupAgents: async () => [] },
      clock: () => new Date(scenario.agora.ms),
    });
    inTick.push(summary);
    for (const key of Object.keys(total) as Array<keyof SilenceSweepSummary>) {
      total[key] = total[key] + summary[key];
    }
  }

  return { total, noTique: inTick };
}

describe("runSilenceSweep — short branches do not reenroll every tick (#529)", () => {
  it("⭐ guard permits first enrollment but NONE immediately after short-branch completion", async () => {
    const scenarioLocal = world({ comGuarda: true });
    const { total, noTique: inTickLocal } = await runTicks(scenarioLocal, WINDOW_MINUTES);

    const first = inTickLocal[0];
    if (first === undefined) throw new Error("nenhum tique rodou");
    expect(first.enrolled).toBe(1);



    for (let m = 1; m < DURATION_OF_BRANCH_MINUTES; m++) {
      const tick = inTickLocal[m];
      if (tick === undefined) throw new Error(`o tique ${m} não rodou`);
      expect(tick.enrolled).toBe(0);
      expect(tick.skipped_existing).toBe(1);
    }



    const tickAfterOfBranch = inTickLocal[DURATION_OF_BRANCH_MINUTES + 1];
    if (tickAfterOfBranch === undefined) throw new Error("o tique seguinte ao fim do ramo não rodou");
    expect(tickAfterOfBranch.enrolled).toBe(0);
    expect(tickAfterOfBranch.skipped_cooldown).toBe(1);

    const windowOfChurn = inTickLocal.slice(
      DURATION_OF_BRANCH_MINUTES + 1,
      THRESHOLD_MINUTES + DURATION_OF_BRANCH_MINUTES,
    );
    expect(windowOfChurn.every((s) => s.enrolled === 0)).toBe(true);
    expect(scenarioLocal.inscricoes).toHaveLength(2);
    expect(total.enrolled).toBe(2);
    expect(total.skipped_cooldown).toBeGreaterThan(60);
  });

  it("⭐ guard provides SPACING, not permanent blocking; threshold permits reenrollment", async () => {
    const scenarioLocal2 = world({ comGuarda: true });
    const { noTique: inTickLocal2 } = await runTicks(
      scenarioLocal2,
      THRESHOLD_MINUTES + DURATION_OF_BRANCH_MINUTES + 5,
    );


    const minute = inTickLocal2.findIndex((s, index) => index > 0 && s.enrolled === 1);
    expect(minute).toBeGreaterThan(DURATION_OF_BRANCH_MINUTES + THRESHOLD_MINUTES);
    expect(scenarioLocal2.inscricoes).toHaveLength(2);
  });

  it("CONTROL: unguarded short branches enroll roughly every 4 minutes (#529)", async () => {
    const withoutGuard = world({ comGuarda: false });
    const withGuard = world({ comGuarda: true });

    const without = await runTicks(withoutGuard, WINDOW_MINUTES);
    const withValue = await runTicks(withGuard, WINDOW_MINUTES);

    expect(withoutGuard.inscricoes.length).toBeGreaterThanOrEqual(
      WINDOW_MINUTES / (DURATION_OF_BRANCH_MINUTES + 1) - 2,
    );
    expect(withGuard.inscricoes).toHaveLength(2);
    expect(withoutGuard.inscricoes.length).toBeGreaterThan(withGuard.inscricoes.length * 10);



    expect(without.total.skipped_cooldown).toBe(0);
    expect(without.total.enrolled).toBe(withoutGuard.inscricoes.length);
  });
});
