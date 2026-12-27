import { describe, expect, it } from "vitest";

import {
  availabilityScheduleSchema,
  conversationSectorSchema,
  sectorAssignmentSchema,
  sectorPatchSchema,
} from "@/lib/schemas/routing";

describe("service queue contracts", () => {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";

  it("attendant link is SET: empty = no queue, and the old format does not pass", () => {
    expect(sectorAssignmentSchema.parse({ sector_ids: [] })).toEqual({ sector_ids: [] });
    expect(sectorAssignmentSchema.parse({ sector_ids: [uuid, other] })).toEqual({
      sector_ids: [uuid, other],
    });

    expect(sectorAssignmentSchema.safeParse({ sector_id: uuid }).success).toBe(false);

    expect(sectorAssignmentSchema.safeParse({ sector_ids: [uuid], extra: 1 }).success).toBe(false);
  });

  it("the timetable is the SAME shape as the journey (and invalid window is rejected)", () => {
    const schedule = {
      timezone: "America/Sao_Paulo",
      windows: [{ dow: 1, start: "09:00", end: "18:00" }],
    };
    expect(availabilityScheduleSchema.parse(schedule)).toMatchObject({ timezone: "America/Sao_Paulo" });
    expect(
      availabilityScheduleSchema.safeParse({
        timezone: "America/Sao_Paulo",
        windows: [{ dow: 1, start: "18:00", end: "09:00" }],
      }).success,
    ).toBe(false);

    expect(
      availabilityScheduleSchema.safeParse({
        timezone: "Marte/Olympus",
        windows: [{ dow: 1, start: "09:00", end: "18:00" }],
      }).success,
    ).toBe(false);
  });

  it("Sector PATCH accepts time alone and continues to refuse empty body", () => {
    expect(sectorPatchSchema.safeParse({ schedule: { timezone: "UTC", windows: [] } }).success).toBe(true);
    expect(sectorPatchSchema.safeParse({}).success).toBe(false);
  });

  it("(#3876 F3) the queue color is #rrggbb or null — the SHAPE is the border, the palette is the screen", () => {
    for (const tone of ["#00655a", "#3E63DD", "#000000", "#ffffff"]) {
      expect(sectorPatchSchema.safeParse({ color: tone }).success, tone).toBe(true);
    }
    expect(sectorPatchSchema.parse({ color: null })).toEqual({ color: null });


    for (const invalido of ["azul", "#abc", "#00655g", "00655a", "#00655aa", "", 123]) {
      expect(sectorPatchSchema.safeParse({ color: invalido }).success, String(invalido)).toBe(false);
    }

    expect(sectorPatchSchema.safeParse({ color: "#00655a" }).success).toBe(true);

    expect(sectorPatchSchema.safeParse({ color: "#00655a", cor: "#00655a" }).success).toBe(false);
  });

  it("the queue of a conversation accepts null (return to the usual behavior)", () => {
    expect(conversationSectorSchema.parse({ sector_id: null })).toEqual({ sector_id: null });
    expect(conversationSectorSchema.parse({ sector_id: uuid })).toEqual({ sector_id: uuid });
    expect(conversationSectorSchema.safeParse({ sector_id: "não-é-uuid" }).success).toBe(false);
  });
});
