import { describe, expect, it, vi } from "vitest";

import {
  isArchivedColumnMissing,
  queryTolerantToMissingArchived,
  type DbErrorLike,
} from "@/lib/channels/archived";


type Answer = { data: string[] | null; error: DbErrorLike | null };

const withoutColumn: DbErrorLike = {
  code: "42703",
  message: "column channel_sessions_1.archived_at does not exist",
};

describe("isArchivedColumnMissing", () => {
  it("recognizes missing column of 0100", () => {
    expect(isArchivedColumnMissing(withoutColumn)).toBe(true);
  });

  it("42703 from ANOTHER column is not our case — real error does not become fallback", () => {
    expect(
      isArchivedColumnMissing({ code: "42703", message: 'column "locale" does not exist' }),
    ).toBe(false);
  });

  it("error with another SQLSTATE is not our case, nor citing archived_at", () => {
    expect(isArchivedColumnMissing({ code: "42501", message: "permission denied archived_at" })).toBe(
      false,
    );
    expect(isArchivedColumnMissing(null)).toBe(false);
  });
});

describe("queryTolerantToMissingArchived", () => {
  it("up-to-date bank: only runs the query with the filter", async () => {
    const withValue = vi.fn(async (): Promise<Answer> => ({ data: ["a"], error: null }));
    const without = vi.fn(async (): Promise<Answer> => ({ data: ["a", "arquivado"], error: null }));

    const r = await queryTolerantToMissingArchived(withValue, without);

    expect(r.data).toEqual(["a"]);
    expect(r.schemaOutdated).toBe(false);
    expect(without).not.toHaveBeenCalled();
  });

  it("missing column: repeats without the filter and SIGNALS — the operator needs to know that it remains to migrate", async () => {
    const withValue = vi.fn(async (): Promise<Answer> => ({ data: null, error: withoutColumn }));
    const without = vi.fn(async (): Promise<Answer> => ({ data: ["a"], error: null }));

    const r = await queryTolerantToMissingArchived(withValue, without);

    expect(r.data).toEqual(["a"]);
    expect(r.error).toBeNull();
    expect(r.schemaOutdated).toBe(true);
  });

  it("A real mistake becomes an error — no second attempt will mask it", async () => {
    const withValue = vi.fn(async (): Promise<Answer> => ({ data: null, error: { code: "42501", message: "permission denied" } }));
    const without = vi.fn(async (): Promise<Answer> => ({ data: ["a"], error: null }));

    const r = await queryTolerantToMissingArchived(withValue, without);

    expect(r.error).toEqual({ code: "42501", message: "permission denied" });
    expect(r.data).toBeNull();
    expect(without).not.toHaveBeenCalled();
  });
});
