import { describe, expect, it } from "vitest";

import {
  DIAS_MAXIMO_DO_RECORTE,
  DIAS_MINIMO_DO_RECORTE,
  diasDeRecorte,
  recortaEncerradosAntigos,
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
    expect(diasDeRecorte({ ocultar_encerrados_dias: 30 })).toBe(30);
  });

  it("missing key, `0`, negative, fractional and text values are DISABLED", () => {
    expect(diasDeRecorte({})).toBeNull();
    expect(diasDeRecorte(null)).toBeNull();
    expect(diasDeRecorte(undefined)).toBeNull();
    expect(diasDeRecorte({ ocultar_encerrados_dias: 0 })).toBeNull();
    expect(diasDeRecorte({ ocultar_encerrados_dias: -5 })).toBeNull();
    expect(diasDeRecorte({ ocultar_encerrados_dias: 2.5 })).toBeNull();
    expect(diasDeRecorte({ ocultar_encerrados_dias: "30" })).toBeNull();
  });

  it("above cap is also DISABLED: prevents infinite cutoffs", () => {
    expect(diasDeRecorte({ ocultar_encerrados_dias: DIAS_MAXIMO_DO_RECORTE })).toBe(
      DIAS_MAXIMO_DO_RECORTE,
    );
    expect(diasDeRecorte({ ocultar_encerrados_dias: DIAS_MAXIMO_DO_RECORTE + 1 })).toBeNull();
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
    recortaEncerradosAntigos(board, days, NOW).map((l) => l.id);

  it("hides only closed items dated beyond cutoff", () => {
    expect(ids(30)).toEqual(["ganho-2", "sem-data", "data-torta", "aberto-400"]);
  });

  it("disabled (null) returns entire list in original order", () => {
    expect(ids(null)).toEqual(board.map((l) => l.id));
    expect(ids(0)).toEqual(board.map((l) => l.id));
  });

  it("EXACT cutoff day remains: option says 'MORE than N days'", () => {
    const exact = [deal("no-dia", { status: "won", closed_at: has(30) })];
    expect(recortaEncerradosAntigos(exact, 30, NOW).map((l) => l.id)).toEqual(["no-dia"]);
  });

  it("1 day already hides yesterday's win: minimum is valid", () => {
    expect(ids(DIAS_MINIMO_DO_RECORTE)).not.toContain("ganho-40");
    expect(ids(DIAS_MINIMO_DO_RECORTE)).not.toContain("ganho-2");
  });

  it("link-requested deal (`manter`) remains even if closed long ago", () => {
    const remain = recortaEncerradosAntigos(board, 30, NOW, "perdido-90").map((l) => l.id);
    expect(remain).toContain("perdido-90");
    expect(remain).not.toContain("ganho-40");
  });

  it("returns COPY without filtering: caller does not see list mutation", () => {
    const returned = recortaEncerradosAntigos(board, null, NOW);
    expect(returned).not.toBe(board);
    expect(returned).toEqual(board);
  });
});
