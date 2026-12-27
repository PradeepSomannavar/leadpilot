import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { ORG_ID, PIPE, authOk, makeDb, type LeadRow } from "@/tests/helpers/stages-db-double";

const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BIA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AGENT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const ctx = () => ({ params: Promise.resolve({ id: PIPE }) });
const request = (qs: string) =>
  new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/leads${qs}`);

function deal(id: string, position: number, over: Record<string, unknown> = {}): LeadRow {
  return {
    id,
    stage_id: "e1",
    pipeline_id: PIPE,
    organization_id: ORG_ID,
    contact_id: null,
    position_in_stage: position,
    status: "open",
    title: id,
    owner_user_id: null,
    owner_agent_id: null,
    ...over,
  } as unknown as LeadRow;
}

/** Bia owns the first three and Ana the next two, with one agent-owned and one unassigned. */
const PIPELINE: LeadRow[] = [
  deal("l1", 10, { owner_user_id: BIA }),
  deal("l2", 20, { owner_user_id: BIA, status: "won" }),
  deal("l3", 30, { owner_user_id: BIA, status: "lost" }),
  deal("l4", 40, { owner_user_id: ANA }),
  deal("l5", 50, { owner_user_id: ANA, status: "won" }),
  deal("l6", 60, { owner_agent_id: AGENT }),
  deal("l7", 70),
];

async function ids(res: Response) {
  const body = (await res.json()) as { data: Array<{ id: string }>; meta?: { has_more: boolean } };
  return { ids: body.data.map((l) => l.id), hasMore: body.meta?.has_more };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET …/leads with toolbar filters", () => {
  it("⭐ Owner filters BEFORE pagination: Ana's first page contains HER deals", async () => {
    authOk();
    makeDb({ leads: PIPELINE });
    const { GET } = await import("./route");

    const r = await ids(await GET(request(`?page=1&per_page=2&owner=${ANA}`), ctx()));

    // Filtering page [l1, l2] after reading it would yield [] — the original UI bug.
    expect(r.ids).toEqual(["l4", "l5"]);
    expect(r.hasMore).toBe(false);
  });

  it("changing the owner changes the response (Vânia and Josi used to see the same results)", async () => {
    authOk();
    makeDb({ leads: PIPELINE });
    const { GET } = await import("./route");

    const anaDeals = await ids(await GET(request(`?owner=${ANA}`), ctx()));
    const biaDeals = await ids(await GET(request(`?owner=${BIA}`), ctx()));

    expect(anaDeals.ids).toEqual(["l4", "l5"]);
    expect(biaDeals.ids).toEqual(["l1", "l2", "l3"]);
  });

  it("`agent:<uuid>` matches the AGENT owner, not a person with the same ID", async () => {
    authOk();
    makeDb({ leads: PIPELINE });
    const { GET } = await import("./route");

    const r = await ids(await GET(request(`?owner=agent:${AGENT}`), ctx()));

    expect(r.ids).toEqual(["l6"]);
  });

  it("`unassigned` means NO owner — an agent-owned deal has an owner, just as on the board", async () => {
    authOk();
    makeDb({ leads: PIPELINE });
    const { GET } = await import("./route");

    const r = await ids(await GET(request("?owner=unassigned"), ctx()));

    expect(r.ids).toEqual(["l7"]);
  });

  it("Status filters and combines with Owner (AND, not OR)", async () => {
    authOk();
    makeDb({ leads: PIPELINE });
    const { GET } = await import("./route");

    const wonDeals = await ids(await GET(request("?status=won"), ctx()));
    const biaWonDeals = await ids(await GET(request(`?status=won&owner=${BIA}`), ctx()));

    expect(wonDeals.ids).toEqual(["l2", "l5"]);
    expect(biaWonDeals.ids).toEqual(["l2"]);
  });

  it("toolbar values `any` and `all` return the entire pipeline, just like no filter", async () => {
    authOk();
    makeDb({ leads: PIPELINE });
    const { GET } = await import("./route");

    const allItems = await ids(await GET(request("?owner=any&status=all"), ctx()));

    expect(allItems.ids).toEqual(["l1", "l2", "l3", "l4", "l5", "l6", "l7"]);
  });

  it("an unrecognized filter returns 422 without querying deals", async () => {
    authOk();
    const reads: string[] = [];
    makeDb({
      leads: PIPELINE,
      readError: (table) => {
        reads.push(table);
        return null;
      },
    });
    const { GET } = await import("./route");

    const invalidOwner = await GET(request("?owner=vania"), ctx());
    const invalidStatus = await GET(request("?status=ganho"), ctx());
    const invalidAgent = await GET(request("?owner=agent:xyz"), ctx());

    expect(invalidOwner.status).toBe(422);
    expect(invalidStatus.status).toBe(422);
    expect(invalidAgent.status).toBe(422);
    // The response must not return the entire pipeline as if it were filtered.
    expect(reads).not.toContain("crm_leads");
  });

  it("filters do not expose another organization: `organization_id` stays in the query", async () => {
    authOk();
    const seen: Array<Array<[string, unknown]>> = [];
    makeDb({
      leads: PIPELINE,
      readError: (table, filters) => {
        if (table === "crm_leads") seen.push(filters);
        return null;
      },
    });
    const { GET } = await import("./route");

    await GET(request(`?owner=${ANA}&status=open`), ctx());

    expect(seen[0]).toContainEqual(["organization_id", ORG_ID]);
    expect(seen[0]).toContainEqual(["owner_user_id", ANA]);
    expect(seen[0]).toContainEqual(["status", "open"]);
  });
});
