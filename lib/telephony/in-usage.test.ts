import { afterEach, describe, expect, it, vi } from "vitest";

import { isTelephonyInUse } from "./in-usage";

type Row = Record<string, unknown>;

function databaseFake(tables: Record<string, Row[] | Error | { erro: string }>) {
  const from = vi.fn((table: string) => {
    const filters: Array<[string, unknown]> = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      limit: () => query,
      then: (resolveLocal: (r: { data: Row[] | null; error: unknown }) => unknown, rejectLocal: (e: unknown) => unknown) => {
        const content = tables[table] ?? [];
        if (content instanceof Error) return Promise.reject(content).then(resolveLocal, rejectLocal);
        if (!Array.isArray(content)) return Promise.resolve({ data: null, error: { message: content.erro } }).then(resolveLocal, rejectLocal);
        const data = content.filter((l) => filters.every(([c, v]) => l[c] === v)).slice(0, 1);
        return Promise.resolve({ data, error: null }).then(resolveLocal, rejectLocal);
      },
    };
    return query;
  });
  return { db: { from } as never, from };
}

const ORG = "org-1";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Telephony in use", () => {
  it("A saved organization trunk means enabled", async () => {
    const { db } = databaseFake({ voip_trunk_settings: [{ organization_id: ORG }] });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(true);
  });

  it("Without a trunk, an active number used for inbound organization resolution means enabled", async () => {
    const { db } = databaseFake({ phone_numbers: [{ id: "n1", organization_id: ORG, is_active: true }] });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(true);
  });

  it("INACTIVE numbers do not count", async () => {
    const { db } = databaseFake({ phone_numbers: [{ id: "n1", organization_id: ORG, is_active: false }] });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(false);
  });

  it("SIP call history alone enables the Calls screen", async () => {
    const { db } = databaseFake({ voice_calls: [{ id: "c1", organization_id: ORG, provider: "sip" }] });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(true);
  });

  it("WhatsApp wacalls history alone disables because the Calls screen would be empty", async () => {
    const { db } = databaseFake({ voice_calls: [{ id: "c1", organization_id: ORG, provider: "wacalls" }] });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(false);
  });

  it("Installation VOIP_TRUNK_ENDPOINT enables without database reads", async () => {
    vi.stubEnv("VOIP_TRUNK_ENDPOINT", "trunk-da-instalacao");
    const { db, from } = databaseFake({});
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  it("No configured sources means disabled", async () => {
    const { db } = databaseFake({});
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(false);
  });

  it("ANOTHER organization's rows do not enable this menu", async () => {
    const { db } = databaseFake({
      voip_trunk_settings: [{ organization_id: "org-2" }],
      phone_numbers: [{ id: "n1", organization_id: "org-2", is_active: true }],
      voice_calls: [{ id: "c1", organization_id: "org-2", provider: "sip" }],
    });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(false);
  });

  it("One failing source does not hide another; active numbers remain valid", async () => {
    const { db } = databaseFake({
      voip_trunk_settings: { erro: "boom" },
      voice_calls: new Error("rede"),
      phone_numbers: [{ id: "n1", organization_id: ORG, is_active: true }],
    });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(true);
  });

  it("All sources failing disables without throwing", async () => {
    const { db } = databaseFake({
      voip_trunk_settings: { erro: "boom" },
      phone_numbers: new Error("rede"),
      voice_calls: { erro: "boom" },
    });
    await expect(isTelephonyInUse(db, ORG)).resolves.toBe(false);
  });
});
