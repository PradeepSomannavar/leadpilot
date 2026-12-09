import { describe, expect, it } from "vitest";

import { anchorOnDashboardClose } from "@/lib/calendar/ancora-depois-de-marcar";


const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

describe("where the grid goes when the markup panel closes", () => {
  it("⛔ takes until the day of the newly scheduled appointment", () => {
    const destination = anchorOnDashboardClose("2026-09-24T11:30:00.000Z", startOfDay);
    expect(destination).not.toBeNull();
    expect(destination?.getDate()).toBe(24);
    expect(destination?.getMonth()).toBe(8);
  });

  it("⛔ DO NOT touch the grid of those who only opened and gave up", () => {
    expect(anchorOnDashboardClose(null, startOfDay)).toBeNull();
    expect(anchorOnDashboardClose(undefined, startOfDay)).toBeNull();
    expect(anchorOnDashboardClose("", startOfDay)).toBeNull();
  });

  it("illegible date does not teleport anywhere", () => {


    expect(anchorOnDashboardClose("nao é data", startOfDay)).toBeNull();
  });

  it("returns the DAY, with the time reset to zero — the anchor is the day of the vision", () => {


    const destination = anchorOnDashboardClose("2026-09-24T23:45:00.000Z", startOfDay);
    expect(destination?.getHours()).toBe(0);
    expect(destination?.getMinutes()).toBe(0);
  });

  it("CONTROL: uses the date function it receives, not one from within", () => {
    const marcador = new Date(1999, 0, 1);
    expect(anchorOnDashboardClose("2026-09-24T11:30:00.000Z", () => marcador)).toBe(marcador);
  });
});
