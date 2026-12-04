import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

import type { Logger } from "@/lib/agent-engine/obs/logger";

import { sincronizarAvisoDoDrain, TITULO_DRAIN_PARADO } from "./vigilancia-do-drain";

function fakePool(error?: Error) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    async query(sql: string, params?: unknown[]) {
      if (error) throw error;
      queries.push({ sql, params: params ?? [] });
      return { rows: [] };
    },
  } as unknown as pg.Pool;
  return { pool, consultas: queries };
}

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as Logger;

describe("drain-loop notification: visible feedback (#2505)", () => {
  it("stopped: opens for each missing organization in one statement, deduplicating by title", async () => {
    const { pool, consultas: queries } = fakePool();

    await sincronizarAvisoDoDrain(pool, "parado", log);

    expect(queries).toHaveLength(1);
    const { sql, params } = queries[0]!;
    expect(sql).toContain("insert into agent_inbox_items");
    expect(sql, "sem o `not exists` o reaper abriria um aviso por tique").toContain("not exists");
    expect(sql).toContain("'other'");
    expect(sql).toContain("'warn'");
    expect(sql, "o título tem de ser parâmetro, não literal colado").toContain("$1");
    expect(params).toEqual([
      TITULO_DRAIN_PARADO,
      expect.stringContaining("parou de avançar"),
    ]);
  });

  it("healthy: resolves the episode (status resolved + resolved_at)", async () => {
    const { pool, consultas: queries } = fakePool();

    await sincronizarAvisoDoDrain(pool, "saudavel", log);

    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toContain("set status = 'resolved', resolved_at = now()");
    expect(queries[0]!.sql).toContain("kind = 'other' and title = $1 and status = 'open'");
    expect(queries[0]!.params).toEqual([TITULO_DRAIN_PARADO]);
  });

  it("Central downtime becomes `warn`, never `error`, and never throws", async () => {
    const { pool } = fakePool(new Error("fetch failed"));
    const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await expect(
      sincronizarAvisoDoDrain(pool, "parado", l as unknown as Logger),
    ).resolves.toBeUndefined();

    expect(l.error).not.toHaveBeenCalled();
    expect(l.warn).toHaveBeenCalledWith(
      expect.stringContaining("falhei ao sincronizar o aviso"),
      expect.objectContaining({ error: "fetch failed" }),
    );
  });

  it("resolution failure is a `warn`: the notification cannot crash the worker", async () => {
    const { pool } = fakePool(new Error("fetch failed"));
    const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await expect(
      sincronizarAvisoDoDrain(pool, "saudavel", l as unknown as Logger),
    ).resolves.toBeUndefined();

    expect(l.warn).toHaveBeenCalledTimes(1);
    expect(l.error).not.toHaveBeenCalled();
  });
});
