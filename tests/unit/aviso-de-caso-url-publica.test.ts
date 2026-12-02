import { describe, expect, it } from "vitest";

import { linkDoCaso, urlPublicaUsavel } from "@/lib/escalacao/url-publica";

describe("urlPublicaUsavel", () => {
  it("refuses the development default and build placeholder", () => {
    expect(urlPublicaUsavel("http://localhost:3000")).toBe(false);
    expect(urlPublicaUsavel("http://127.0.0.1:3000")).toBe(false);
    expect(urlPublicaUsavel("https://placeholder.invalid")).toBe(false);
    expect(urlPublicaUsavel("https://placeholder.invalid/app")).toBe(false);
  });

  it("refuses an address that is not an address", () => {
    expect(urlPublicaUsavel("")).toBe(false);
    expect(urlPublicaUsavel(null)).toBe(false);
    expect(urlPublicaUsavel("crm.exemplo.com.br")).toBe(false);
    expect(urlPublicaUsavel("ftp://crm.exemplo.com.br")).toBe(false);
  });

  it("refuse host that only exists within the container machine or network", () => {


    expect(urlPublicaUsavel("http://app:3000")).toBe(false);
    expect(urlPublicaUsavel("http://192.168.0.10")).toBe(false);
    expect(urlPublicaUsavel("http://10.0.0.5:3000")).toBe(false);
  });

  it("accepts real domain, with or without path", () => {
    expect(urlPublicaUsavel("https://crm.exemplo.com.br")).toBe(true);
    expect(urlPublicaUsavel("https://crm.exemplo.com.br/")).toBe(true);
    expect(urlPublicaUsavel("http://crm.exemplo.com.br")).toBe(true);
  });
});

describe("linkDoCaso", () => {
  it("Mounts case address without double slash, come base with or without slash", () => {
    const id = "0b1f7a2e-0000-4000-8000-000000000000";
    expect(linkDoCaso("https://crm.exemplo.com.br", id)).toBe(
      `https://crm.exemplo.com.br/app/ai/cases?caso=${id}`,
    );
    expect(linkDoCaso("https://crm.exemplo.com.br/", id)).toBe(
      `https://crm.exemplo.com.br/app/ai/cases?caso=${id}`,
    );
  });
});
