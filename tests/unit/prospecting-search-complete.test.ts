import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import { synchronizeSearch } from "@/lib/prospecting/store";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(),
}));

vi.mock("@/lib/prospecting/provider-dispatcher", () => ({
  organizationProvider: vi.fn(),
  providerRequiresOrganizationCredential: vi.fn(async () => true),
  validateOrganizationCredential: vi.fn(),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: vi.fn(async () => "CHAVE"),
  encryptWebhookSecret: vi.fn(async () => "CHAVE"),
}));

import { organizationProvider } from "@/lib/prospecting/provider-dispatcher";

const ORG = "00000000-0000-4000-8000-000000000001";
const CAMP = "00000000-0000-4000-8000-000000000002";

function item(placeId: string, extra: Record<string, unknown> = {}) {
  return {
    placeId,
    title: `Empresa ${placeId}`,
    phoneUnformatted: "+5511999990000",
    website: "https://empresa.test",
    categoryName: "Clínica",
    address: "Rua X",
    url: "https://maps.test/x",
    totalScore: 4.9,
    reviewsCount: 30,
    emails: [],
    ...extra,
  };
}


function databaseFake(seen: Set<string>) {
  const updates: Array<{ sql: string; params: unknown[] }> = [];
  return {
    updates,
    db: {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("from prospecting_settings")) {
          return { rows: [{ credential_encrypted: "cifrada" }] };
        }
        if (sql.includes("insert into prospecting_candidates")) {
          const place = params[2] as string;
          if (seen.has(place)) return { rowCount: 0 };
          seen.add(place);
          updates.push({ sql, params });
          return { rowCount: 1 };
        }
        return { rows: [] };
      },
    } as never,
  };
}

describe("synchronizeSearch with pure enrichment", () => {
  beforeEach(() => {
    vi.mocked(audit).mockReset();
  });

  it("resolves aggregator in the insert and audits the funnel once", async () => {
    vi.mocked(organizationProvider).mockResolvedValue({
      readSearch: async () => ({ status: "SUCCEEDED", defaultDatasetId: "data-1" }),
      readResults: async () => [
        item("p1", { website: "https://instagram.com/x" }),
        item("p2"),
        { title: "", placeId: "" },
      ],
    } as never);
    const { db } = databaseFake(new Set());
    await synchronizeSearch(
      db,
      {} as never,
      {
        id: CAMP,
        organization_id: ORG,
        search: { limit: 20 },
        run_id: "run-1",
        dataset_id: null,
      } as never,
    );
    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
    const call = vi.mocked(audit).mock.calls[0]![0] as { action: string; metadata: Record<string, unknown> };
    expect(call.action).toBe("prospecting.search_completed");
    expect(call.metadata).toMatchObject({ total: 3, inseridos: 2, invalidos: 1, duplicados: 0 });
    expect(call.metadata["classes_puras"]).toMatchObject({ agregador: 1 });
  });

  it("duplicate counts as already-in-base and does not reinsert", async () => {
    vi.mocked(organizationProvider).mockResolvedValue({
      readSearch: async () => ({ status: "SUCCEEDED", defaultDatasetId: "data-1" }),
      readResults: async () => [item("p1")],
    } as never);
    const { db, updates } = databaseFake(new Set(["p1"]));
    await synchronizeSearch(
      db,
      {} as never,
      {
        id: CAMP,
        organization_id: ORG,
        search: { limit: 20 },
        run_id: "run-1",
        dataset_id: null,
      } as never,
    );
    expect(updates).toHaveLength(0);
    const call = vi.mocked(audit).mock.calls[0]![0] as { metadata: Record<string, unknown> };
    expect(call.metadata).toMatchObject({ total: 1, inseridos: 0, duplicados: 1, invalidos: 0 });
  });
});
