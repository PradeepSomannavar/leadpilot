import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const { drenar } = vi.hoisted(() => ({ drenar: vi.fn() }));

vi.mock("@/lib/event-log/trava-do-dreno", () => ({
  drainExclusively: (...args: unknown[]) => drenar(...args),
}));
vi.mock("@/lib/event-log/register-handlers", () => ({ ensureHandlersRegistered: () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ fake: "admin" }) }));
vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));

import { GET } from "./route";

const req = { headers: new Headers() } as unknown as NextRequest;

beforeEach(() => drenar.mockReset());

describe("GET/POST /api/v1/cron/event-log-drain", () => {
  it("outra passada drenando: 200 com o campo de pulo (nunca 409)", async () => {
    drenar.mockResolvedValue({ ok: true, pulado: "outro_dreno" });

    const res = await GET(req);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: { ok: true, pulado: "outro_dreno" } });
  });

  it("passada normal: 200 com o resumo do dreno, sem campo de pulo", async () => {
    drenar.mockResolvedValue({ scanned: 2, done: 2, retried: 0, failed: 0, dead: 0 });

    const res = await GET(req);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ data: { scanned: 2, done: 2 } });
  });

  it("fila vazia: 200 com contadores zerados", async () => {
    drenar.mockResolvedValue({ scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 });

    const res = await GET(req);

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ data: { scanned: 0 } });
  });
});
