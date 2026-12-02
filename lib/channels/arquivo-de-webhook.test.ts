import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { abrirArquivoDoWebhook } from "./arquivo-de-webhook";

function adminThatGuard() {
  const rows: Array<Record<string, unknown>> = [];
  const admin = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        rows.push(row);
        return { select: () => ({ maybeSingle: async () => ({ data: { id: "linha-1" }, error: null }) }) };
      },
    }),
  } as unknown as SupabaseClient;
  return { admin, linhas: rows };
}

describe("The webhook archive never stores header credentials", () => {
  it("⭐ The Asaas token is excluded even on a channel route", async () => {
    const { admin, linhas: rowsLocal } = adminThatGuard();
    const headers = new Headers({
      "asaas-access-token": "tok-secreto-do-asaas",
      authorization: "Bearer qualquer",
      "x-hub-signature-256": "sha256=abc",
    });
    await abrirArquivoDoWebhook(admin, {
      organizationId: "org",
      channelSessionId: "sessao",
      provider: "generic",
      rawBody: "{}",
      headers,
    });
    const storedItems = rowsLocal[0]?.headers as Record<string, string>;
    expect(storedItems).not.toHaveProperty("asaas-access-token");
    expect(storedItems).not.toHaveProperty("authorization");
    expect(storedItems["x-hub-signature-256"]).toBe("sha256=abc");
  });

  it("⭐ The Telegram bot webhook secret is excluded — it is the full secret, not a signature", async () => {
    const { admin, linhas: rowsLocal2 } = adminThatGuard();
    await abrirArquivoDoWebhook(admin, {
      organizationId: "org",
      channelSessionId: "sessao",
      provider: "telegram",
      rawBody: "{}",
      headers: new Headers({
        "X-Telegram-Bot-Api-Secret-Token": "segredo-do-setwebhook",
        "content-type": "application/json",
      }),
    });
    const storedItemsLocal = rowsLocal2[0]?.headers as Record<string, string>;
    expect(Object.keys(storedItemsLocal).map((k) => k.toLowerCase())).not.toContain("x-telegram-bot-api-secret-token");
    expect(JSON.stringify(rowsLocal2[0])).not.toContain("segredo-do-setwebhook");
    expect(storedItemsLocal["content-type"]).toBe("application/json");
  });
});
