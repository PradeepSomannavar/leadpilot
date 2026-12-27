import { describe, expect, it } from "vitest";
import { lerPaginasDeUso } from "./usage-pages";

describe("complete usage above the PostgREST limit", () => {
  it("reads 1501 rows without repetition or truncation", async () => {
    const rowsLocal = Array.from({ length: 1501 }, (_, i) => ({
      id: String(i).padStart(6, "0"),
      custo: 1,
    }));
    let calls = 0;
    const allLocal = await lerPaginasDeUso(async (afterLocal, size) => {
      calls++;
      return {
        data: rowsLocal
          .filter((l) => afterLocal === null || l.id > afterLocal)
          .slice(0, Math.min(size, 1000)),
        error: null,
      };
    });
    expect(allLocal).toHaveLength(1501);
    expect(new Set(allLocal.map((l) => l.id)).size).toBe(1501);
    expect(calls).toBe(5);
  });
  it("fails rather than presenting partial totals when the second page fails", async () => {
    await expect(
      lerPaginasDeUso(async (afterLocal) =>
        afterLocal === null
          ? {
              data: Array.from({ length: 500 }, (_, i) => ({ id: String(i).padStart(6, "0") })),
              error: null,
            }
          : { data: null, error: { code: "timeout" } },
      ),
    ).rejects.toThrow("usage_page_failed");
  });
  it("rejects a repeated cursor", async () => {
    await expect(
      lerPaginasDeUso(async () => ({
        data: Array.from({ length: 500 }, () => ({ id: "igual" })),
        error: null,
      })),
    ).rejects.toThrow("usage_cursor_stalled");
  });
});

it("continues when the server caps pages below 500", async () => {
  const rows = Array.from({ length: 251 }, (_, i) => ({ id: String(i).padStart(6, "0") }));
  const all = await lerPaginasDeUso(async (after) => ({
    data: rows.filter((r) => after === null || r.id > after).slice(0, 100),
    error: null,
  }));
  expect(all).toHaveLength(251);
});
