import { beforeEach, expect, it, vi } from "vitest";

import { validatePartnerCredentials } from "./connect";

const accountZap = {
  _id: "a".repeat(24),
  platform: "whatsapp",
  displayName: "Store",
  metadata: { displayPhoneNumber: "5511999999999", qualityRating: "GREEN" },
};

function responsesAccounts(accountsLocal: unknown[], profilesLocal: unknown[] = [], profilesFail = false) {
  return async (url: string) => {
    if (String(url).endsWith("/v1/accounts")) return new Response(JSON.stringify({ accounts: accountsLocal }));
    if (String(url).endsWith("/v1/profiles")) {
      if (profilesFail) throw new Error("rede caiu");
      return new Response(JSON.stringify({ profiles: profilesLocal }));
    }
    return new Response("{}", { status: 404 });
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("Accepts a WhatsApp account accessible to the key", async () => {
  vi.stubGlobal("fetch", responsesAccounts([accountZap]));
  await expect(
    validatePartnerCredentials({ accountId: "a".repeat(24), apiKey: "chave-valida" }),
  ).resolves.toMatchObject({ ok: true, displayName: "Store" });
});

it("Reports that the key lists nothing when the list is empty", async () => {
  vi.stubGlobal("fetch", responsesAccounts([]));
  await expect(
    validatePartnerCredentials({ accountId: "b".repeat(24), apiKey: "chave-valida" }),
  ).resolves.toEqual({
    ok: false,
    reason: "The key doesn't list any account. Check the profile and the account in the provider's dashboard.",
  });
});

it("Explains that an ACCOUNT ID is required when a PROFILE ID is pasted", async () => {
  const profile = "c".repeat(24);
  vi.stubGlobal("fetch", responsesAccounts([], [{ _id: profile, name: "Business" }]));
  await expect(
    validatePartnerCredentials({ accountId: profile, apiKey: "chave-valida" }),
  ).resolves.toEqual({
    ok: false,
    reason: "This id is a PROFILE's. The ACCOUNT's id goes here.",
  });
});

it("Distinguishes an inaccessible account when the key lists other accounts", async () => {
  vi.stubGlobal("fetch", responsesAccounts([accountZap]));
  await expect(
    validatePartnerCredentials({ accountId: "b".repeat(24), apiKey: "chave-valida" }),
  ).resolves.toEqual({
    ok: false,
    reason: "Account out of this key's reach. Check that the account belongs to this key's profile.",
  });
});

it("Profile checking is best-effort: failure preserves the case-specific message", async () => {
  vi.stubGlobal("fetch", responsesAccounts([], [], true));
  await expect(
    validatePartnerCredentials({ accountId: "b".repeat(24), apiKey: "chave-valida" }),
  ).resolves.toMatchObject({ ok: false, reason: expect.stringContaining("doesn't list any account") });
});

it("Rejects another network's account and a rejected key as before", async () => {
  vi.stubGlobal("fetch", responsesAccounts([{ ...accountZap, platform: "instagram" }]));
  await expect(
    validatePartnerCredentials({ accountId: "a".repeat(24), apiKey: "chave-valida" }),
  ).resolves.toMatchObject({ ok: false, reason: expect.stringContaining("not WhatsApp") });
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 401 }));
  await expect(
    validatePartnerCredentials({ accountId: "a".repeat(24), apiKey: "chave-errada" }),
  ).resolves.toEqual({ ok: false, reason: "Key refused by the provider." });
});
