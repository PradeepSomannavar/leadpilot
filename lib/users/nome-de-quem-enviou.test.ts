import { beforeEach, describe, expect, it, vi } from "vitest";

import { nomesDosAtendentes } from "./nome-do-atendente";
import { comNomeDeQuemEnviou } from "./nome-de-quem-enviou";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SentVia } from "@/lib/types/messaging";

vi.mock("./nome-do-atendente", () => ({ nomesDosAtendentes: vi.fn() }));
vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const namedItems = vi.mocked(nomesDosAtendentes);

const MEMBERS: Record<string, string[]> = { "org-1": ["u-andreia", "u-thamyres", "u-removido"] };
const filtersOfOrg: string[] = [];

function adminFake() {
  return {
    from: (table: string) => {
      expect(table).toBe("user_organizations");
      return {
        select: () => ({
          eq: (column: string, orgId: string) => {
            expect(column).toBe("organization_id");
            filtersOfOrg.push(orgId);
            return {
              in: async (_c: string, ids: string[]) => ({
                data: ids
                  .filter((id) => (MEMBERS[orgId] ?? []).includes(id))
                  .map((user_id) => ({ user_id })),
                error: null,
              }),
            };
          },
        }),
      };
    },
  };
}

function row(over: {
  id: string;
  sent_via: SentVia;
  sent_by_user_id: string | null;
  direction?: "inbound" | "outbound";
}) {
  return { direction: "outbound" as const, ...over };
}

beforeEach(() => {
  filtersOfOrg.length = 0;
  vi.mocked(isServiceRoleConfigured).mockReturnValue(true);
  vi.mocked(createAdminClient).mockReset().mockReturnValue(adminFake() as never);
  namedItems.mockReset();
  namedItems.mockResolvedValue(
    new Map<string, string | null>([
      ["u-andreia", "Andreia Cristina de Souza"],
      ["u-thamyres", "Thamyres"],
    ]),
  );
});

describe("#4031 — sender name in page payload", () => {
  it("Two team members on one page have distinct names", async () => {
    const page = await comNomeDeQuemEnviou([
      row({ id: "m1", sent_via: "user", sent_by_user_id: "u-andreia" }),
      row({ id: "m2", sent_via: "user", sent_by_user_id: "u-thamyres" }),
      row({ id: "m3", sent_via: "crm", sent_by_user_id: "u-andreia" }),
    ], "org-1");

    expect(page.map((m) => [m.id, m.sent_by_user_name])).toEqual([
      ["m1", "Andreia Cristina de Souza"],
      ["m2", "Thamyres"],
      ["m3", "Andreia Cristina de Souza"],
    ]);
  });

  it("ONE read per page with DISTINCT IDs, never one per message", async () => {
    await comNomeDeQuemEnviou([
      row({ id: "m1", sent_via: "user", sent_by_user_id: "u-andreia" }),
      row({ id: "m2", sent_via: "user", sent_by_user_id: "u-andreia" }),
      row({ id: "m3", sent_via: "user", sent_by_user_id: "u-thamyres" }),
      row({ id: "m4", sent_via: "crm", sent_by_user_id: "u-andreia" }),
    ], "org-1");

    expect(namedItems).toHaveBeenCalledOnce();
    expect(namedItems.mock.calls[0]![0]).toBe("org-1");
    expect(namedItems.mock.calls[0]![1]).toEqual(["u-andreia", "u-thamyres"]);
    expect(filtersOfOrg).toEqual(["org-1"]);
  });

  it("AI, automation, system and mobile skip lookups and return null", async () => {
    const pageLocal = await comNomeDeQuemEnviou([
      row({ id: "ia", sent_via: "ai", sent_by_user_id: null }),
      row({ id: "auto", sent_via: "automation", sent_by_user_id: null }),
      row({ id: "sis", sent_via: "system", sent_by_user_id: null }),
      row({ id: "cel", sent_via: "external_device", sent_by_user_id: null }),
    ], "org-1");

    expect(namedItems).not.toHaveBeenCalled();
    expect(pageLocal.every((m) => m.sent_by_user_name === null)).toBe(true);
  });

  it("INBOUND customer messages do not become attendant names", async () => {
    const pageLocal2 = await comNomeDeQuemEnviou([
      row({ id: "in", sent_via: "user", sent_by_user_id: "u-andreia", direction: "inbound" }),
    ], "org-1");

    expect(namedItems).not.toHaveBeenCalled();
    expect(pageLocal2[0]!.sent_by_user_name).toBeNull();
  });

  it("Pages without human messages perform no reads", async () => {
    expect(await comNomeDeQuemEnviou([], "org-1")).toEqual([]);
    expect(namedItems).not.toHaveBeenCalled();
  });

  it("Unresolved lookup names return null without crashing the page", async () => {
    namedItems.mockResolvedValue(new Map());
    const pageLocal3 = await comNomeDeQuemEnviou([
      row({ id: "m1", sent_via: "user", sent_by_user_id: "u-removido" }),
    ], "org-1");
    expect(pageLocal3[0]!.sent_by_user_name).toBeNull();
  });

  it("Does not mutate the handler array shared with MCP and invariants", async () => {
    const original = row({ id: "m1", sent_via: "user", sent_by_user_id: "u-andreia" });
    const pageLocal4 = await comNomeDeQuemEnviou([original], "org-1");
    expect(original).not.toHaveProperty("sent_by_user_name");
    expect(pageLocal4[0]).not.toBe(original);
  });

  it("Nonmember IDs have no names and never reach lookup", async () => {
    const pageLocal5 = await comNomeDeQuemEnviou(
      [
        row({ id: "m1", sent_via: "user", sent_by_user_id: "u-andreia" }),
        row({ id: "m2", sent_via: "user", sent_by_user_id: "u-de-fora" }),
      ],
      "org-1",
    );

    expect(filtersOfOrg).toEqual(["org-1"]);
    expect(namedItems).toHaveBeenCalledOnce();
    expect(namedItems.mock.calls[0]![1]).toEqual(["u-andreia"]);
    expect(pageLocal5.map((m) => [m.id, m.sent_by_user_name])).toEqual([
      ["m1", "Andreia Cristina de Souza"],
      ["m2", null],
    ]);
  });

  it("Uses the supplied organization; another organization's members have no name", async () => {
    const pageLocal6 = await comNomeDeQuemEnviou(
      [row({ id: "m1", sent_via: "user", sent_by_user_id: "u-andreia" })],
      "org-2",
    );

    expect(filtersOfOrg).toEqual(["org-2"]);
    expect(namedItems).not.toHaveBeenCalled();
    expect(pageLocal6[0]!.sent_by_user_name).toBeNull();
  });

  it("Without service role, performs no reads and falls back to attendant label", async () => {
    vi.mocked(isServiceRoleConfigured).mockReturnValue(false);
    const pageLocal7 = await comNomeDeQuemEnviou(
      [row({ id: "m1", sent_via: "user", sent_by_user_id: "u-andreia" })],
      "org-1",
    );

    expect(createAdminClient).not.toHaveBeenCalled();
    expect(namedItems).not.toHaveBeenCalled();
    expect(pageLocal7[0]!.sent_by_user_name).toBeNull();
  });
});
