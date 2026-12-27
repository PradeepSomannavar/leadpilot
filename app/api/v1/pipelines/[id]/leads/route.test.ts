import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { ORG_ID, PIPE, authOk, makeDb, type LeadRow } from "@/tests/helpers/stages-db-double";

const OTHER_PIPELINE = "77777777-7777-4777-8777-777777777777";

const ctx = (id: string = PIPE) => ({ params: Promise.resolve({ id }) });

const request = (qs = "", id: string = PIPE) =>
  new NextRequest(`http://localhost/api/v1/pipelines/${id}/leads${qs}`);

function listDeal(id: string, over: Record<string, unknown> = {}): LeadRow {
  return {
    id,
    stage_id: "e1",
    pipeline_id: PIPE,
    organization_id: ORG_ID,
    contact_id: null,
    position_in_stage: 0,
    status: "open",
    title: id,
    ...over,
  } as unknown as LeadRow;
}

const FIVE_DEALS: LeadRow[] = [
  listDeal("l1", { position_in_stage: 10, title: "Um" }),
  listDeal("l2", { position_in_stage: 20, title: "Dois" }),
  listDeal("l3", { position_in_stage: 30, title: "Três" }),
  listDeal("l4", { position_in_stage: 40, title: "Quatro" }),
  listDeal("l5", { position_in_stage: 50, title: "Cinco" }),
];

/** The parsed body of the success envelope. */
async function readBody(res: Response) {
  return (await res.json()) as {
    data: Array<{ id: string }>;
    meta?: { page: number; per_page: number; has_more: boolean };
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/leads", () => {
  it("requires viewer — reading the list requires the same permission as opening the board", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");
    await GET(request(), ctx());
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("viewer");
  });

  it("without auth → forwards the guard response without querying the database", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");
    const res = await GET(request("?page=2&per_page=2"), ctx());
    expect(res.status).toBe(401);
    expect(db.escritas).toEqual([]);
  });

  it("⭐ PAGE 2 returns only its items, and `meta` indicates there are more", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");

    const { data, meta } = await readBody(await GET(request("?page=2&per_page=2"), ctx()));

    // Without `range` in the query, this fails because the entire pipeline is returned.
    expect(data.map((l) => l.id)).toEqual(["l3", "l4"]);
    expect(meta).toEqual({ page: 2, per_page: 2, has_more: true });
    expect(meta).not.toHaveProperty("total");
  });

  it("the LAST page does not indicate another page", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");

    const { data, meta } = await readBody(await GET(request("?page=3&per_page=2"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l5"]);
    expect(meta?.has_more).toBe(false);
  });

  it("a full final page does NOT have a next page — only an extra row would indicate one", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");

    const res = await GET(request("?page=1&per_page=5"), ctx());
    const { data, meta } = await readBody(res);

    expect(data).toHaveLength(5);
    expect(meta).toEqual({ page: 1, per_page: 5, has_more: false });
  });

  it("the `per_page + 1` row determines `has_more` and is NOT returned to the UI", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");

    // `per_page=2` in a pipeline of 5: the database returns 3 and the UI receives 2.
    const { data, meta } = await readBody(await GET(request("?page=1&per_page=2"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(meta?.has_more).toBe(true);

    const lastPage = await readBody(await GET(request("?page=2&per_page=4"), ctx()));
    expect(lastPage.data.map((l) => l.id)).toEqual(["l5"]);
    expect(lastPage.meta?.has_more).toBe(false);
  });

  it("⭐ ties do not shuffle the page: `id` breaks them deterministically", async () => {
    authOk();
    const tiedDeals = [
      listDeal("l2", { position_in_stage: 10, title: "Dois" }),
      listDeal("l1", { position_in_stage: 10, title: "Um" }),
    ];
    makeDb({ leads: tiedDeals });
    const { GET } = await import("./route");

    const p1 = await readBody(await GET(request("?page=1&per_page=1"), ctx()));
    const p2 = await readBody(await GET(request("?page=2&per_page=1"), ctx()));

    expect(p1.data.map((l) => l.id)).toEqual(["l1"]);
    expect(p2.data.map((l) => l.id)).toEqual(["l2"]);
    expect(p1.meta?.has_more).toBe(true);
    expect(p2.meta?.has_more).toBe(false);

    // TABLE order changes but page order does not. This is what the tie-breaker guarantees.
    makeDb({ leads: [...tiedDeals].reverse() });
    const { GET: GET2 } = await import("./route");
    const reorderedPage = await readBody(await GET2(request("?page=1&per_page=1"), ctx()));
    expect(reorderedPage.data.map((l) => l.id)).toEqual(["l1"]);
  });

  it("uses the same order as the board (`position_in_stage`)", async () => {
    authOk();
    // Database rows are out of order: removing `.order` would shuffle the page.
    makeDb({ leads: [FIVE_DEALS[2]!, FIVE_DEALS[0]!, FIVE_DEALS[4]!, FIVE_DEALS[1]!, FIVE_DEALS[3]!] });
    const { GET } = await import("./route");

    const { data } = await readBody(await GET(request("?page=1&per_page=10"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l1", "l2", "l3", "l4", "l5"]);
  });

  it("archived deals and deals from ANOTHER pipeline are excluded, including from `has_more`", async () => {
    authOk();
    makeDb({
      leads: [
        FIVE_DEALS[0]!,
        listDeal("arq", { position_in_stage: 60, status: "archived" }),
        listDeal("outro", { position_in_stage: 70, pipeline_id: OTHER_PIPELINE }),
      ],
    });
    const { GET } = await import("./route");

    const { data, meta } = await readBody(await GET(request("?page=1&per_page=10"), ctx()));

    expect(data.map((l) => l.id)).toEqual(["l1"]);
    // One deal, `per_page` 10: nothing after it, so there is no next page. If
    // archived deals counted, the route could advertise a page that comes back empty.
    expect(meta).toEqual({ page: 1, per_page: 10, has_more: false });
  });

  it("caps `per_page` at the maximum instead of returning 422 and losing the entire list", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");

    const { meta } = await readBody(await GET(request("?per_page=5000"), ctx()));

    expect(meta?.per_page).toBe(200);
  });

  it("invalid `page` (`0`, `abc`) falls back to 1 — the response reports the actual page", async () => {
    authOk();
    makeDb({ leads: FIVE_DEALS });
    const { GET } = await import("./route");

    for (const invalidPage of ["0", "abc", "-3"]) {
      const { meta } = await readBody(await GET(request(`?page=${invalidPage}`), ctx()));
      expect(meta?.page).toBe(1);
    }
  });

  it("pipeline from another organization (or missing) → 404, not an empty list", async () => {
    authOk();
    // The row belongs to ANOTHER organization: `eq("organization_id")` separates
    // them — without it, another tenant's ID would expose that tenant's deals.
    makeDb({
      pipelines: [
        {
          id: OTHER_PIPELINE,
          name: "Alheio",
          slug: "alheio",
          description: null,
          position: 1000,
          is_default: false,
          is_archived: false,
          organization_id: "99999999-9999-4999-8999-999999999999",
        },
      ],
      leads: FIVE_DEALS,
    });
    const { GET } = await import("./route");

    const res = await GET(request("", OTHER_PIPELINE), ctx(OTHER_PIPELINE));

    expect(res.status).toBe(404);
  });

  it("database read error → 500, never `data: []` (an empty list would be misleading)", async () => {
    authOk();
    makeDb({
      leads: FIVE_DEALS,
      readError: (table) =>
        table === "crm_leads" ? { code: "XX000", message: "banco caiu" } : null,
    });
    const { GET } = await import("./route");

    const res = await GET(request("?page=1&per_page=2"), ctx());

    expect(res.status).toBe(500);
  });
});

describe("organization isolation as measured by the query filters", () => {
  it("includes `organization_id` in BOTH pipeline and deal reads", async () => {
    authOk();
    const seenFilters: Record<string, Array<Array<[string, unknown]>>> = {};
    makeDb({
      leads: FIVE_DEALS,
      readError: (table, filters) => {
        (seenFilters[table] ??= []).push(filters);
        return null;
      },
    });
    const { GET } = await import("./route");

    await GET(request("?page=1&per_page=2"), ctx());

    expect(seenFilters.crm_pipelines?.[0]).toContainEqual(["organization_id", ORG_ID]);
    expect(seenFilters.crm_leads?.[0]).toContainEqual(["organization_id", ORG_ID]);
    expect(seenFilters.crm_leads?.[0]).toContainEqual(["pipeline_id", PIPE]);
  });

  it("pipeline with the right ID but from another organization → 404", async () => {
    authOk();
    makeDb({
      pipelines: [
        {
          id: PIPE,
          name: "Do vizinho",
          slug: "vizinho",
          description: null,
          position: 1000,
          is_default: false,
          is_archived: false,
          organization_id: "99999999-9999-4999-8999-999999999999",
        },
      ],
      leads: FIVE_DEALS,
    });
    const { GET } = await import("./route");

    const res = await GET(request(), ctx(PIPE));

    expect(res.status).toBe(404);
  });
});

const ROOT = process.cwd();

/** The text of the migration that creates the index, found by index NAME. */
function indexMigration(): { arquivo: string; sql: string } {
  const dir = join(ROOT, "supabase", "legacy-migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql"));
  const filesWithIndex = files.filter((f) =>
    readFileSync(join(dir, f), "utf8").includes("idx_crm_leads_org_pipeline_position_id"),
  );
  expect(
    filesWithIndex,
    "nenhuma migration cria idx_crm_leads_org_pipeline_position_id — o índice que a página precisa não existe no DDL",
  ).toHaveLength(1);
  return { arquivo: filesWithIndex[0]!, sql: readFileSync(join(dir, filesWithIndex[0]!), "utf8") };
}

describe("the pagination index (migration and baseline appendix)", () => {
  it("the migration follows repository conventions and describes itself in the header", () => {
    const { arquivo: filename, sql } = indexMigration();

    expect(filename).toMatch(/^\d{14}_\d{4}_[a-z0-9_]+\.sql$/);
    expect(sql).toMatch(/^-- manifest:[ \t]*\S/m);
  });

  it("creates the index idempotently on the four columns in query order", () => {
    const { sql } = indexMigration();

    // `if not exists`: the migration can run against a database that already
    // applied it (as the `baseline` does when installing over an existing setup).
    expect(sql).toMatch(/create index if not exists idx_crm_leads_org_pipeline_position_id/i);
    expect(sql).toMatch(
      /on\s+public\.crm_leads\s*\(\s*organization_id\s*,\s*pipeline_id\s*,\s*position_in_stage\s*,\s*id\s*\)/i,
    );
  });

  it("the baseline appendix has the SAME index — this is what self-host installations apply", () => {
    const { sql } = indexMigration();
    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

    // The fresh baseline is dumped by pg_dump, which uppercases SQL keywords.
    // Compare without case while requiring the same index definitions.
    const baselineLower = baseline.toLowerCase();
    for (const line of sql
      .split("\n")
      .filter((l) => /^(create index|comment on index)/i.test(l))) {
      expect(baselineLower, `o baseline não tem: ${line}`).toContain(line.toLowerCase());
    }
    expect(baseline).toMatch(/create index if not exists idx_crm_leads_org_pipeline_position_id/i);
  });
});
