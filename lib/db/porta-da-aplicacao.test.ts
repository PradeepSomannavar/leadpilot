import { describe, expect, it, vi } from "vitest";

const pool = vi.hoisted(() => ({ query: vi.fn(async () => ({ rows: [{ id: 1 }] })) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn(() => pool) }));
vi.mock("@/lib/agent-engine/db/pool", () => ({ createPool: vi.fn(() => pool) }));

import { createPool } from "@/lib/agent-engine/db/pool";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { portaDaAplicacao } from "@/lib/db";

describe("Application port", () => {
  it("Constructing the application port does not touch the pool; queries use the existing process pool", async () => {
    const entry = portaDaAplicacao();
    expect(getRequestPool).not.toHaveBeenCalled();

    expect(await entry.query("select $1::int as id", [1])).toEqual([{ id: 1 }]);

    expect(getRequestPool).toHaveBeenCalled();
    expect(createPool).not.toHaveBeenCalled();
    expect(pool.query).toHaveBeenCalledWith("select $1::int as id", [1]);
  });
});
