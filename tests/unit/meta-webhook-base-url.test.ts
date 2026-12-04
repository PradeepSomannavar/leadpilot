import { afterEach, describe, expect, it, vi } from "vitest";

import { basePublicaDaInstalacao, basePublicaDoWebhookMeta } from "@/lib/webhooks/url-publica";
import { env } from "@/lib/env";

describe("basePublicaDoWebhookMeta / META_WEBHOOK_BASE_URL (#1426)", () => {
  const req = {
    headers: new Headers({ origin: "https://origin.internal" }),
    nextUrl: new URL("https://host.internal/api/v1/channels/official"),
  };

  afterEach(() => vi.restoreAllMocks());

  it("prioritizes META_WEBHOOK_BASE_URL when configured, normalizing trailing slashes", () => {
    vi.spyOn(env, "META_WEBHOOK_BASE_URL", "get").mockReturnValue("https://deskcomm.empresa.com.br///");
    vi.spyOn(env, "NEXT_PUBLIC_APP_URL", "get").mockReturnValue("https://deskcomm.empresa.internal");

    expect(basePublicaDoWebhookMeta(req)).toBe("https://deskcomm.empresa.com.br");


    expect(basePublicaDaInstalacao(req)).toBe("https://deskcomm.empresa.internal");
  });

  it("falls to NEXT_PUBLIC_APP_URL when META_WEBHOOK_BASE_URL is empty", () => {
    vi.spyOn(env, "META_WEBHOOK_BASE_URL", "get").mockReturnValue("");
    vi.spyOn(env, "NEXT_PUBLIC_APP_URL", "get").mockReturnValue("https://deskcomm.empresa.internal/");

    expect(basePublicaDoWebhookMeta(req)).toBe("https://deskcomm.empresa.internal");
  });

  it("falls to origin/nextUrl when NEXT_PUBLIC_APP_URL is placeholder.invalid and META_WEBHOOK_BASE_URL is empty", () => {
    vi.spyOn(env, "META_WEBHOOK_BASE_URL", "get").mockReturnValue("");
    vi.spyOn(env, "NEXT_PUBLIC_APP_URL", "get").mockReturnValue("https://placeholder.invalid");

    expect(basePublicaDoWebhookMeta(req)).toBe("https://origin.internal");
  });

  it("ignora placeholder.invalid em META_WEBHOOK_BASE_URL", () => {
    vi.spyOn(env, "META_WEBHOOK_BASE_URL", "get").mockReturnValue("https://placeholder.invalid");
    vi.spyOn(env, "NEXT_PUBLIC_APP_URL", "get").mockReturnValue("https://app.real.com");

    expect(basePublicaDoWebhookMeta(req)).toBe("https://app.real.com");
  });
});
