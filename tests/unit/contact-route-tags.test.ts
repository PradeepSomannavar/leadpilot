import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const logError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => ({ logger: { error: logError, info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }));

const ORG = "org-1";
type Row = Record<string, unknown>;
function databaseFalse(rowsLocal: Row[], error: { message: string } | null = null) {
  const from = () => {
    let rows = [...rowsLocal];
    let limit = Infinity;
    const chain = {
      select: () => chain,
      eq: (col: string, val: unknown) => ((rows = rows.filter((l) => l[col] === val)), chain),
      neq: (col: string, val: unknown) => {
        rows = rows.filter((l) => (val === "{}" ? (l[col] as unknown[]).length > 0 : l[col] !== val));
        return chain;
      },
      order: (col: string, o: { ascending: boolean }) => {
        rows = [...rows].sort(
          (x, y) => String(x[col]).localeCompare(String(y[col])) * (o.ascending ? 1 : -1),
        );
        return chain;
      },
      limit: (n: number) => ((limit = n), chain),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve({ data: error ? null : rows.slice(0, limit), error: error }).then(response),
    };
    return chain;
  };
  return { from } as never;
}

async function callsRoute() {
  const { GET } = await import("@/app/api/v1/contact-tags/route");
  const response = await GET(new NextRequest("http://x/api/v1/contact-tags"));
  return {
    status: response.status,
    body: (await response.json()) as { data?: string[]; error?: { message: string } },
  };
}

beforeEach(() => {
  logError.mockReset();
  vi.mocked(requireRole).mockResolvedValue({ ok: true, org: { orgId: ORG, name: "Org", role: "agent" } } as never);
});

describe("GET /api/v1/contact-tags", () => {
  it("returns the tags in use in the organization's contacts, without repeating and in order", async () => {
    vi.mocked(createClient).mockResolvedValue(databaseFalse([
      { organization_id: ORG, tags: ["vip", "google"] },
      { organization_id: ORG, tags: ["google"] },
      { organization_id: ORG, tags: [] },
      { organization_id: "org-2", tags: ["segredo-de-outra-org"] },
    ]));

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data).toEqual(["google", "vip"]);
  });

  it("the most used come first, not the first in the alphabet", async () => {
    vi.mocked(createClient).mockResolvedValue(databaseFalse([
      { organization_id: ORG, tags: ["abelha"] },
      { organization_id: ORG, tags: ["zebra"] },
      { organization_id: ORG, tags: ["zebra"] },
      { organization_id: ORG, tags: ["zebra"] },
    ]));

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data).toEqual(["zebra", "abelha"]);
  });

  it("normalizes how the editor writes: 'VIP', 'vip' and 'vip' are ONE tag", async () => {
    vi.mocked(createClient).mockResolvedValue(databaseFalse([
      { organization_id: ORG, tags: ["VIP"] },
      { organization_id: ORG, tags: ["vip "] },
      { organization_id: ORG, tags: ["vip"] },
    ]));

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data).toEqual(["vip"]);
  });

  it("reads the most recent contacts and stops at the ceiling: the old tag does not fit", async () => {
    const old = { organization_id: ORG, tags: ["antiga"], updated_at: "2020-01-01T00:00:00.000Z" };
    const recentes = Array.from({ length: 1000 }, () => ({
      organization_id: ORG, tags: ["recente"], updated_at: "2026-09-15T12:00:00.000Z",
    }));
    vi.mocked(createClient).mockResolvedValue(databaseFalse([old, ...recentes]));

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data).toEqual(["recente"]);
  });

  it("returns a maximum of 200 tags, first in order", async () => {
    const many = Array.from({ length: 250 }, (_, i) => `tag-${String(i).padStart(3, "0")}`);
    vi.mocked(createClient).mockResolvedValue(databaseFalse([
      { organization_id: ORG, tags: many, updated_at: "2026-09-15T12:00:00.000Z" },
    ]));

    const { status, body } = await callsRoute();

    expect(status).toBe(200);
    expect(body.data).toHaveLength(200);
    expect(body.data?.[199]).toBe("tag-199");
    expect(body.data).not.toContain("tag-200");
  });

  it("failure to read becomes an error, not an empty list", async () => {
    vi.mocked(createClient).mockResolvedValue(databaseFalse([], { message: "boom" }));

    const { status } = await callsRoute();

    expect(status).toBe(500);
  });

  it("the customer receives the product phrase and the log receives the cause", async () => {
    vi.mocked(createClient).mockResolvedValue(databaseFalse([], { message: "permission denied for table contacts" }));

    const { body } = await callsRoute();

    expect(body.error?.message).toBe("We couldn't load the tags.");
    expect(JSON.stringify(body)).not.toContain("permission denied");
    expect(logError).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ cause: "permission denied for table contacts", orgId: ORG }),
    );
  });
});
