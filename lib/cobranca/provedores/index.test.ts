import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ base: null as string | null, chave: ["sk", "test", "51HregistroDeTeste00"].join("_") as string | null }));
vi.mock("@/lib/cobranca/configuracao", () => ({ chaveDoProvedor: async () => h.chave }));
vi.mock("@/lib/cobranca/provedores/base-de-teste", () => ({ baseDeTesteDaCobranca: () => h.base }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.example.com" } }));

import { adaptador, modoDoProvedor } from "./index";
import { marcaDaInstalacao } from "./stripe";

const KEY_ASAAS = "$" + ["aact", "hmlg", "000MzkwODA2MWY2OGM3MWRlMDU2NWM3MzJlNzZmNGZhZGY6OjAwMDAw"].join("_");

function fetchThatGuard() {
  const urls: string[] = [];
  const keys: Array<string | null> = [];
  const f = (async (entry: string | URL | Request, init?: RequestInit) => {
    urls.push(String(entry));
    keys.push(new Headers(init?.headers).get("access_token"));
    return Response.json({ object: "list", data: [], has_more: false, hasMore: false, totalCount: 0, limit: 1, offset: 0 });
  }) as typeof fetch;
  return { f, urls, chaves: keys };
}

beforeEach(() => {
  h.base = null;
  h.chave = ["sk", "test", "51HregistroDeTeste00"].join("_");
});

describe("Billing adapter registry", () => {
  it("Stripe without a test base uses the official API without network access during construction", async () => {
    const { f, urls } = fetchThatGuard();
    const s = adaptador("stripe", { fetch: f });
    expect(s.id).toBe("stripe");
    expect(urls).toEqual([]);
    expect(await s.testarChave()).toEqual({ ok: true, modo: "teste" });
    expect(urls[0]).toMatch(/^https:\/\/api\.stripe\.com\/v1\/customers\?/);
  });

  it("⭐ With a test base, requests use the loopback double with /v1", async () => {
    h.base = "http://127.0.0.1:3995";
    const { f, urls } = fetchThatGuard();
    await adaptador("stripe", { fetch: f }).testarChave();
    expect(urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:3995\/v1\/customers\?/);
  });

  it("The caller can supply the key so Connections tests typed input before saving", async () => {
    h.chave = null;
    const { f } = fetchThatGuard();
    const s = adaptador("stripe", { fetch: f, chave: async () => ["rk", "test", "51HdigitadaNaTela0"].join("_") });
    expect(await s.testarChave()).toEqual({ ok: true, modo: "teste" });
  });

  it("⭐ Asaas without a test base uses its /v3 API and access_token header without construction-time network access", async () => {
    h.chave = KEY_ASAAS;
    const { f, urls, chaves: keysLocal } = fetchThatGuard();
    const a = adaptador("asaas", { fetch: f });
    expect(a.id).toBe("asaas");
    expect(urls).toEqual([]);
    expect(await a.testarChave()).toEqual({ ok: true, modo: "teste" });
    expect(urls[0]).toMatch(/^https:\/\/api-sandbox\.asaas\.com\/v3\/customers\?/);
    expect(keysLocal[0]).toBe(KEY_ASAAS);
  });

  it("⭐ Asaas with a test base uses the loopback double at /v3 while Stripe stays /v1", async () => {
    h.base = "http://127.0.0.1:3995";
    h.chave = KEY_ASAAS;
    const { f, urls } = fetchThatGuard();
    await adaptador("asaas", { fetch: f }).testarChave();
    expect(urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:3995\/v3\/customers\?/);
  });

  it("The Asaas key may also come from the caller so Connections tests TYPED input", async () => {
    h.chave = null;
    const { f, chaves: keysLocal2 } = fetchThatGuard();
    expect(await adaptador("asaas", { fetch: f, chave: async () => KEY_ASAAS }).testarChave()).toEqual({ ok: true, modo: "teste" });
    expect(keysLocal2[0]).toBe(KEY_ASAAS);
  });

  it("⭐ The endpoint starts branded for THIS installation using the app-origin hash", async () => {
    const bodies: string[] = [];
    const f = (async (_e: string | URL | Request, init?: RequestInit) => {
      if (typeof init?.body === "string") bodies.push(init.body);
      return Response.json({ id: "we_1", secret: ["whsec", "x"].join("_"), object: "list", data: [] });
    }) as typeof fetch;
    await adaptador("stripe", { fetch: f }).prepararWebhook("https://crm.example.com/api/v1/webhooks/cobranca/stripe", "d@example.com");
    const brand = new URLSearchParams(bodies[0]).get("metadata[cobranca_do_revendedor]");
    expect(brand).toBe(marcaDaInstalacao("https://crm.example.com"));
  });

  it("modoDoProvedor comes from the stored key prefix for both providers", async () => {
    expect(await modoDoProvedor("stripe")).toBe("teste");
    h.chave = KEY_ASAAS;
    expect(await modoDoProvedor("asaas")).toBe("teste");
    h.chave = KEY_ASAAS.replace("_hmlg_", "_prod_");
    expect(await modoDoProvedor("asaas")).toBe("producao");
    h.chave = null;
    expect(await modoDoProvedor("stripe")).toBeNull();
    expect(await modoDoProvedor("asaas")).toBeNull();
  });
});
