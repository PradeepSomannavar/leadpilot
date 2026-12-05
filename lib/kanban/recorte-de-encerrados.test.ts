import { describe, expect, it } from "vitest";

import {
  MAX_CUTOFF_DAYS,
  MIN_CUTOFF_DAYS,
  cutoffDays,
  filterOutOldClosedDeals,
} from "@/lib/kanban/recorte-de-encerrados";

const NOW = new Date("2026-10-23T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const has = (days: number) => new Date(NOW.getTime() - days * DAY).toISOString();

const deal = (id: string, patch: Record<string, unknown>) =>
  ({ id, status: "open", closed_at: null, ...patch }) as unknown as {
    id: string;
    status: "open" | "won" | "lost";
    closed_at: string | null;
  };

describe("diasDeRecorte — pipeline settings", () => {
  it("reads configured number", () => {
    expect(cutoffDays({ ocultar_encerrados_dias: 30 })).toBe(30);
  });

  it("missing key, `0`, negative, fractional and text values are DISABLED", () => {
    expect(cutoffDays({})).toBeNull();
    expect(cutoffDays(null)).toBeNull();
    expect(cutoffDays(undefined)).toBeNull();
    expect(cutoffDays({ ocultar_encerrados_dias: 0 })).toBeNull();
    expect(cutoffDays({ ocultar_encerrados_dias: -5 })).toBeNull();
    expect(cutoffDays({ ocultar_encerrados_dias: 2.5 })).toBeNull();
    expect(cutoffDays({ ocultar_encerrados_dias: "30" })).toBeNull();
  });

  it("above cap is also DISABLED: prevents infinite cutoffs", () => {
    expect(cutoffDays({ ocultar_encerrados_dias: MAX_CUTOFF_DAYS })).toBe(
      MAX_CUTOFF_DAYS,
    );
    expect(cutoffDays({ ocultar_encerrados_dias: MAX_CUTOFF_DAYS + 1 })).toBeNull();
  });
});

describe("recortaEncerradosAntigos — three rules", () => {
  const board = [
    deal("ganho-40", { status: "won", closed_at: has(40) }),
    deal("ganho-2", { status: "won", closed_at: has(2) }),
    deal("perdido-90", { status: "lost", closed_at: has(90) }),
    deal("sem-data", { status: "lost", closed_at: null }),
    deal("data-torta", { status: "won", closed_at: "ontem" }),
    deal("aberto-400", { status: "open", closed_at: null }),
  ];

  const ids = (days: number | null) =>
    filterOutOldClosedDeals(board, days, NOW).map((l) => l.id);

  it("hides only closed items dated beyond cutoff", () => {
    expect(ids(30)).toEqual(["ganho-2", "sem-data", "data-torta", "aberto-400"]);
  });

  it("disabled (null) returns entire list in original order", () => {
    expect(ids(null)).toEqual(board.map((l) => l.id));
    expect(ids(0)).toEqual(board.map((l) => l.id));
  });

  it("EXACT cutoff day remains: option says 'MORE than N days'", () => {
    const exact = [deal("no-dia", { status: "won", closed_at: has(30) })];
    expect(filterOutOldClosedDeals(exact, 30, NOW).map((l) => l.id)).toEqual(["no-dia"]);
  });

  it("1 day already hides yesterday's win: minimum is valid", () => {
    expect(ids(MIN_CUTOFF_DAYS)).not.toContain("ganho-40");
    expect(ids(MIN_CUTOFF_DAYS)).not.toContain("ganho-2");
  });

  it("link-requested deal (`manter`) remains even if closed long ago", () => {
    const remain = filterOutOldClosedDeals(board, 30, NOW, "perdido-90").map((l) => l.id);
    expect(remain).toContain("perdido-90");
    expect(remain).not.toContain("ganho-40");
  });

  it("returns COPY without filtering: caller does not see list mutation", () => {
    const returned = filterOutOldClosedDeals(board, null, NOW);
    expect(returned).not.toBe(board);
    expect(returned).toEqual(board);
  });
});
