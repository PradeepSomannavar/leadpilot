import { describe, expect, it } from "vitest";

import {
  aggregateByStage,
  stageEntry,
  anchorSource,
  hoursInStage,
  type MeasuredStage,
  type LeadUnderMeasurement,
} from "./tempo-da-etapa";

const NOW = new Date("2026-10-03T12:00:00.000Z");


const CREATED_AT = "2026-09-23T12:00:00.000Z";

const MOVED_AT = "2026-09-24T12:00:00.000Z";

function row(over: Partial<LeadUnderMeasurement> = {}): LeadUnderMeasurement {
  return {
    stage_id: "et-2",
    stage_changed_at: MOVED_AT,
    created_at: CREATED_AT,
    ...over,
  };
}

function stage(stages: readonly MeasuredStage[], stageId: string): MeasuredStage {
  const found = stages.find((e) => e.stageId === stageId);
  if (!found) throw new Error(`a etapa ${stageId} não apareceu no relatório`);
  return found;
}

describe("time-of the-etapa · of qual coluna vem the relógio", () => {

  it("with carimbo: the âncora é stage_changed_at and the etapa tem 216h, nãthe 240h", () => {
    const lead = row();

    expect(anchorSource(lead)).toBe("stage_changed_at");
    expect(stageEntry(lead)).toBe(MOVED_AT);
    expect(hoursInStage(lead, NOW)).toBeCloseTo(216, 5);
  });


  it("without carimbo: the reserva é created_at (240h), NEVER the data of atividade", () => {
    const lead = row({ stage_changed_at: null });

    expect(anchorSource(lead)).toBe("created_at");
    expect(stageEntry(lead)).toBe(CREATED_AT);
    expect(hoursInStage(lead, NOW)).toBeCloseTo(240, 5);
  });



  it("last_activity_at more recente nãthe zera the relógio, with carimbo and without ele", () => {
    const withTimestamp = row({ last_activity_at: NOW.toISOString() });
    expect(hoursInStage(withTimestamp, NOW)).toBeCloseTo(216, 5);

    const withoutTimestamp = row({
      stage_changed_at: null,
      last_activity_at: NOW.toISOString(),
    });
    expect(hoursInStage(withoutTimestamp, NOW)).toBeCloseTo(240, 5);


    const activityOld = row({
      last_activity_at: "2026-06-01T12:00:00.000Z",
    });
    expect(hoursInStage(activityOld, NOW)).toBeCloseTo(216, 5);
  });

  it("carimbo in the futuro nãthe vira idade negativa", () => {
    const lead = row({ stage_changed_at: "2026-10-05T12:00:00.000Z" });

    expect(hoursInStage(lead, NOW)).toBe(0);
  });
});

describe("time-of the-etapa · agregarPorEtapa — quantidade and time by etapa", () => {
  const leads: LeadUnderMeasurement[] = [
    row(),
    row({ stage_changed_at: null }),
    row({ stage_id: "et-1", stage_changed_at: "2026-10-02T12:00:00.000Z" }),
    row({ stage_id: "et-1", stage_changed_at: "2026-09-29T12:00:00.000Z" }),
    row({ stage_id: "et-1", stage_changed_at: "2026-09-19T12:00:00.000Z" }),
  ];

  it("conta quantos há in each etapa and mede the time of each the", () => {
    const stages = aggregateByStage(leads, NOW);



    expect(stages.map((e) => e.stageId)).toEqual(["et-2", "et-1"]);

    const et2 = stage(stages, "et-2");
    expect(et2.quantidade).toBe(2);
    expect(et2.horasMedia).toBeCloseTo(228, 5);
    expect(et2.horasMediana).toBeCloseTo(228, 5);

    expect(et2.comCarimbo).toBe(1);
    expect(et2.semCarimbo).toBe(1);

    const et1 = stage(stages, "et-1");
    expect(et1.quantidade).toBe(3);
    expect(et1.horasMedia).toBeCloseTo(152, 5);
    expect(et1.horasMediana).toBeCloseTo(96, 5);
    expect(et1.comCarimbo).toBe(3);
    expect(et1.semCarimbo).toBe(0);
  });

  it("the agregado também ignora last_activity_at: mesma lista, result idêntico", () => {
    const withActivity = leads.map((l, i) => ({
      ...l,


      last_activity_at:
        i % 2 === 0 ? NOW.toISOString() : "2026-01-01T00:00:00.000Z",
    }));

    expect(aggregateByStage(withActivity, NOW)).toEqual(
      aggregateByStage(leads, NOW),
    );
  });

  it("without ninguém in the etapa nãthe há row — and nãthe há méday zero", () => {
    expect(aggregateByStage([], NOW)).toEqual([]);
  });
});
