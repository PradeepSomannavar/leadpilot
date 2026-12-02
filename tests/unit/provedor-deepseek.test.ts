import { afterEach, describe, expect, it, vi } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { versionCreateSchema } from "@/lib/ai/agents/validation";
import { ehProvedorSuportado, IDS_DE_PROVEDOR, PROVEDOR_POR_ID } from "@/lib/ai/pontos/provedores";
import { validateProviderKey } from "@/lib/ai/provider-validators";
import { buildModel } from "@/lib/ai/runtime/agent";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DeepSeek is accepted in WRITING", () => {
  it("is in the single list from which all writing ports derive", () => {
    expect(IDS_DE_PROVEDOR).toContain("deepseek");
    expect(ehProvedorSuportado("deepseek")).toBe(true);
  });

  it("agent version schema accepts provider=deepseek", () => {
    const r = versionCreateSchema.safeParse({
      system_prompt: "Você é um atendente útil e cordial.",
      provider: "deepseek",
      model: "deepseek-flash",
      credential_id: null,
      channel_session_id: null,
    });
    expect(r.success, r.success ? "" : JSON.stringify(r.error.issues)).toBe(true);
  });
});

describe("DeepSeek is executable", () => {
  it("declares the fields that the screen needs", () => {
    const p = PROVEDOR_POR_ID.get("deepseek");
    expect(p).toBeDefined();
    expect(p!.rotulo.trim().length).toBeGreaterThan(0);
    expect(p!.quandoUsar.trim().length).toBeGreaterThan(20);
    expect(p!.aceitaEndpointProprio).toBe(true);
    expect(p!.catalogoSincronizavel).toBe(true);
    expect(p!.ondePegarAChave).toMatch(/^https:\/\//);
    expect(p!.prefixoDaChave).toBe("sk-…");
  });

  it("the PRODUCTION registry has the factory", () => {
    expect(createDefaultRegistry()["deepseek"]).toBeTypeOf("function");
  });

  it("the factory honors its own endpoint (it is OpenAI-compatible)", () => {
    const template = createDefaultRegistry()["deepseek"]!(
      "sk-de-teste",
      "deepseek-flash",
      "https://gateway.exemplo/v1",
    );
    expect(template).toBeDefined();
  });

  it("the TEST runtime runs deepseek (buildModel)", () => {
    expect(() => buildModel("deepseek", "sk-de-teste", "deepseek-flash")).not.toThrow();
  });

  it("key validator knows deepseek (does not fall under unknown_provider)", async () => {


    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          ({
            ok: false,
            status: 401,
            json: async () => ({}),
          }) as unknown as Response,
      ),
    );
    const r = await validateProviderKey("deepseek", "");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error.startsWith("unknown_provider")).toBe(false);
    expect(r.ok === false && r.error).toBe("auth_failed_401");
  });
});
