import { generateText } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { buildModel } from "@/lib/ai/runtime/agent";
import { describeValidationError } from "@/lib/ai/credentials/validation-error";
import { validateCustomKey, validateProviderKey } from "@/lib/ai/provider-validators";
import { IDS_WITH_KEYS, CONVERSATION_PROVIDERS, PROVIDER_BY_ID } from "@/lib/ai/points/providers";
import { fetchOrganizationDestination } from "@/lib/automation/internal-destinations-authorized";

const dns = vi.hoisted(() => ({
  mapa: { db: "172.18.0.5", "virou-interno.exemplo": "10.0.0.7" } as Record<string, string>,
}));
vi.mock("node:dns/promises", () => {
  const lookup = vi.fn(async (name: string) => [{ address: dns.mapa[name] ?? "93.184.216.34", family: 4 }]);
  return { lookup, default: { lookup } };
});

const registry = createDefaultRegistry();
const ADDRESS = "https://gateway.exemplo/v1";

describe("the option exists and is executable", () => {
  it("is on the list of those who have a key, with the issue label", () => {
    expect(IDS_WITH_KEYS).toContain("custom");
    expect(PROVIDER_BY_ID.get("custom")?.rotulo).toBe(
      "Custom provider (OpenAI-compatible)",
    );
  });

  it("declares itself compatible with its own endpoint (this is what enables the field)", () => {
    const custom = CONVERSATION_PROVIDERS.find((p) => p.id === "custom");
    expect(custom?.aceitaEndpointProprio).toBe(true);


    expect(custom?.ondePegarAChave).toMatch(/^https:\/\//);
  });

  it("in the registry: WITHOUT address the call is refused, WITH address becomes model", () => {
    expect(() => registry.custom!("chave", "gpt-x")).toThrow(/custom_provider_sem_base_url/);
    expect(registry.custom!("chave", "gpt-x", ADDRESS)).toBeDefined();
  });

  it("in rehearsal (Test tab), the same refusal — rehearsal and production agree", () => {
    expect(() => buildModel("custom", "chave", "gpt-x")).toThrow(/custom_provider_sem_base_url/);
    expect(buildModel("custom", "chave", "gpt-x", ADDRESS)).toBeDefined();
  });
});

describe("the connectivity test before saving", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("without base_url the code SAYS what is missing, without consulting the network", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    expect(await validateProviderKey("custom", "sk-x")).toEqual({
      ok: false,
      error: "base_url_ausente",
    });
    expect(await validateCustomKey("sk-x", "   ")).toEqual({
      ok: false,
      error: "base_url_ausente",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("address outside of http(s) is refused before the network as well", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    expect(await validateCustomKey("sk-x", "ftp://gw.exemplo")).toEqual({
      ok: false,
      error: "base_url_invalida",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("Right URL: trailing slash comes out and the call is GET {base}/models with the key", async () => {
    const spy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ id: "gpt-x" }, { id: "" }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", spy);

    const r = await validateCustomKey("sk-certa", "https://gw.exemplo/v1/");
    expect(r).toEqual({ ok: true, models: ["gpt-x"] });

    const [url, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://gw.exemplo/v1/models");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-certa");
  });

  it("key refused by endpoint → auth_failed_401 (phrase already exists)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 401 })));
    expect(await validateCustomKey("sk-errada", ADDRESS)).toEqual({
      ok: false,
      error: "auth_failed_401",
    });
  });

  it("without /models → the error points to the BASE URL, not the key", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 404 })));
    const r = await validateCustomKey("sk-x", ADDRESS);
    expect(r).toEqual({ ok: false, error: "provider_status_404" });
    if (r.ok) throw new Error("esperava a falha do /models para descrever o erro");

    const described = describeValidationError(r.error, "custom");
    expect(described.generico).toBe(false);
    expect(described.chaveErrada).toBe(false);
    expect(described.frase).toMatch(/base URL/);
  });

  it("missing address also becomes a readable phrase on the card", () => {
    const described = describeValidationError("base_url_ausente", "custom");
    expect(described.generico).toBe(false);
    expect(described.frase).toMatch(/base URL/);
  });
});

describe("the company address does not reach the server's internal network", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ["loopback", "http://127.0.0.1:4000/v1"],
    ["localhost", "http://localhost/v1"],
    ["metadados de nuvem", "http://169.254.169.254/latest"],
    ["rede privada", "http://10.0.0.5/v1"],
    ["serviço do compose (nome que resolve para IP privado)", "http://db:5432"],
    ["nome público que passou a apontar para dentro", "https://virou-interno.exemplo/v1"],
    ["literal IPv6", "http://[::1]:4000/v1"],
  ])("connection test refuses %s WITHOUT calling the network", async (label, address) => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    const r = await validateCustomKey("sk-x", address);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/^unsafe_url:/);
    expect(spy, "a chave saiu para a rede interna").not.toHaveBeenCalled();
    const described = describeValidationError(r.error, "custom");
    expect(described.generico).toBe(false);
    expect(described.chaveErrada).toBe(false);
  });

  it("in production, http:// is refused", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    expect(await validateCustomKey("sk-x", "http://gw.exemplo/v1")).toEqual({
      ok: false,
      error: "unsafe_url:https_required",
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("redirect is not followed: the fetch exits with manual redirect, and a 302 becomes a refusal", async () => {
    const spy = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } }));
    vi.stubGlobal("fetch", spy);

    expect(await validateCustomKey("sk-x", ADDRESS)).toEqual({
      ok: false,
      error: "unsafe_url:redirect_not_followed",
    });
    const [, init] = spy.mock.calls[0] as [string, RequestInit];
    expect(init.redirect).toBe("manual");
  });

  it("During the agent's shift, each call passes through the ruler: internal is rejected, public continues without redirect", async () => {
    const internal = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const stored = fetchOrganizationDestination(internal);

    await expect(stored("http://db/v1/chat/completions", { method: "POST" })).rejects.toThrow(
      "unsafe_url:private_ip",
    );
    expect(internal).not.toHaveBeenCalled();

    await stored("https://gw.exemplo/v1/chat/completions", { method: "POST" });
    expect((internal.mock.calls[0] as [string, RequestInit])[1].redirect).toBe("manual");

    internal.mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: "http://10.0.0.1/" } }));
    await expect(stored("https://gw.exemplo/v1/chat/completions", { method: "POST" })).rejects.toThrow(
      "unsafe_url:redirect_not_followed",
    );
  });

  it.each([
    ["registry do turno", () => registry.custom!("sk-x", "gpt-x", "http://127.0.0.1:4000/v1")],
    ["ensaio da aba Teste", () => buildModel("custom", "sk-x", "gpt-x", "http://127.0.0.1:4000/v1")],
  ])("custom provider template uses ruler (%s)", async (label, build) => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);

    await expect(generateText({ model: build(), prompt: "oi", maxRetries: 0 })).rejects.toThrow(
      /unsafe_url:private_host/,
    );
    expect(spy, "a chamada do modelo saiu para loopback").not.toHaveBeenCalled();
  });
});
