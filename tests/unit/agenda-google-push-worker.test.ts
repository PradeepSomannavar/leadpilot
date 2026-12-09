import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconcileAppointment } from "@/lib/calendar/google/sync-executor";
vi.mock("@/lib/calendar/google/membros", () => ({
  onlyFromActiveMembers: vi.fn(async (db, rows) => rows),
}));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/calendar/google/sync-executor", () => ({ reconcileAppointment: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "cron", INTERNAL_SECRET: null } }));
import { onlyFromActiveMembers } from "@/lib/calendar/google/membros";
import { GET } from "@/app/api/v1/cron/agenda-google-push/route";
const org = "aaaaaaaa-0000-4000-8000-00000000000a";
let rows: Array<{ id: string; organization_id: string }>;
let filters: string[];
beforeEach(() => {
  vi.clearAllMocks();
  rows = [{ id: "appointment", organization_id: org }];
  filters = [];
  const chain: Record<string, unknown> = {
    select: () => chain,
    or: (v: string) => {
      filters.push(v);
      return chain;
    },
    in: (column: string, values: readonly string[]) => {
      filters.push(`in:${column}=${values.join(",")}`);
      return chain;
    },
    gt: () => chain,
    lte: () => chain,
    not: () => chain,
    order: () => chain,
    limit: async () => ({ data: rows, error: null }),
  };
  vi.mocked(createAdminClient).mockReturnValue({ from: () => chain } as never);
  vi.mocked(reconcileAppointment).mockResolvedValue("processed");
});
const request = (authorized = true) =>
  new NextRequest("http://localhost/api/v1/cron/agenda-google-push", {
    headers: authorized ? { authorization: "Bearer cron" } : {},
  });
describe("push uses the common executor by commitment", () => {
  it("publishes by organization/id by common claim, without selecting incidental connection", async () => {
    expect((await GET(request())).status).toBe(200);
    expect(reconcileAppointment).toHaveBeenCalledWith(expect.anything(), org, "appointment");
    expect(filters[0]).toContain("needs_google_push.eq.true");


    expect(filters).toContain("in:status=pending,confirmed,cancelled");
  });
  it("no connection/claim available does not mark success or audit delivery", async () => {
    vi.mocked(reconcileAppointment).mockResolvedValue("busy");
    await GET(request());
    expect(audit).not.toHaveBeenCalled();
  });
  it("cancellation follows the same identity and protocol as the executor", async () => {
    rows = [{ id: "cancelled", organization_id: org }];
    await GET(request());
    expect(reconcileAppointment).toHaveBeenCalledWith(expect.anything(), org, "cancelled");
  });
  it("executor error is counted with correct org without faking success", async () => {
    vi.mocked(reconcileAppointment).mockResolvedValue("failed");
    await GET(request());
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: org,
        metadata: expect.objectContaining({ falhas: 1, processados: 0 }),
      }),
    );
  });
  it("former member rejected by executor does not impede other organizations and does not mix audit", async () => {
    rows.push({ id: "other", organization_id: "another-org" });
    vi.mocked(reconcileAppointment)
      .mockRejectedValueOnce(new Error("google_owner_unavailable"))
      .mockResolvedValueOnce("processed");
    await GET(request());
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "another-org",
        metadata: expect.objectContaining({ processados: 1, falhas: 0 }),
      }),
    );
  });
  it("no secret is 401 before DB/effect", async () => {
    expect((await GET(request(false))).status).toBe(401);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(reconcileAppointment).not.toHaveBeenCalled();
  });
  it("empty round or observation without change does not audit", async () => {
    rows = [];
    await GET(request());
    expect(audit).not.toHaveBeenCalled();
    rows = [{ id: "same", organization_id: org }];
    vi.mocked(reconcileAppointment).mockResolvedValue("unchanged");
    await GET(request());
    expect(audit).not.toHaveBeenCalled();
  });
});

it("former member is deleted before delivering commitment to executor/token", async () => {
  vi.mocked(onlyFromActiveMembers).mockResolvedValueOnce([]);
  await GET(request());
  expect(reconcileAppointment).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
});

it("holder drafted during selection is terminal without auditing repeated inaction", async () => {
  vi.mocked(reconcileAppointment).mockResolvedValue("terminal");
  await GET(request());
  await GET(request());
  expect(reconcileAppointment).toHaveBeenCalledTimes(2);
  expect(audit).not.toHaveBeenCalled();
});
