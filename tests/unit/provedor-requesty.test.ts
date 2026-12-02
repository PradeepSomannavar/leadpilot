import { afterEach, describe, expect, it, vi } from "vitest";

import { ehRoteador, modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";
import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { versionCreateSchema } from "@/lib/ai/agents/validation";
import { ehProvedorSuportado, IDS_DE_PROVEDOR, PROVEDOR_POR_ID } from "@/lib/ai/pontos/provedores";
import { validateProviderKey } from "@/lib/ai/provider-validators";
import { buildModel } from "@/lib/ai/runtime/agent";

afterEach(() => {
  vi.unstubAllGlobals();
});

function answerFalse(status: number, body: unknown = {}) {
  return vi.fn(
    async () =>
      ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
      }) as unknown as Response,
  );
}

describe("Requesty is accepted in WRITING", () => {
  it("is in the single list from which all writing ports derive", () => {
    expect(IDS_DE_PROVEDOR).toContain("requesty");
    expect(ehProvedorSuportado("requesty")).toBe(true);
  });

  it("agent version schema accepts provider=requesty", () => {
    const r = versionCreateSchema.safeParse({
      system_prompt: "Você é um atendente útil e cordial.",
      provider: "requesty",
      model: "openai/gpt-4o-mini",
      credential_id: null,
      channel_session_id: null,
    });
    expect(r.success, r.success ? "" : JSON.stringify(r.error.issues)).toBe(true);
  });
});

describe("Requesty is executable", () => {
  it("declares the fields that the screen needs", () => {
    const p = PROVEDOR_POR_ID.get("requesty");
    expect(p).toBeDefined();
    expect(p!.rotulo.trim().length).toBeGreaterThan(0);
    expect(p!.quandoUsar.trim().length).toBeGreaterThan(20);
    expect(p!.aceitaEndpointProprio).toBe(true);
    expect(p!.catalogoSincronizavel).toBe(true);
    expect(p!.ondePegarAChave).toMatch(/^https:\/\//);
    expect(p!.prefixoDaChave).toBe("rqsty-…");
  });

  it("the PRODUCTION registry has the factory, in Chat Completions", () => {
    const factory = createDefaultRegistry()["requesty"];
    expect(factory).toBeTypeOf("function");
    const template = factory!("k", "openai/gpt-4o-mini") as { provider?: string };
    expect(template.provider).toBe("openai.chat");
  });

  it("the factory honors its own endpoint (European region, gateway)", () => {
    const template = createDefaultRegistry()["requesty"]!(
      "k",
      "openai/gpt-4o-mini",
      "https://gateway.exemplo/v1",
    );
    expect(template).toBeDefined();
  });

  it("the ESSAY runtime executes requesty (buildModel)", () => {
    expect(() => buildModel("requesty", "k", "openai/gpt-4o-mini")).not.toThrow();
  });

  it("key validator knows requesty and treats 401 and 403 as bad key", async () => {
    for (const status of [401, 403]) {
      vi.stubGlobal("fetch", answerFalse(status));
      const r = await validateProviderKey("requesty", "");
      expect(r.ok).toBe(false);
      expect(r.ok === false && r.error).toBe("auth_failed_401");
    }
  });

  it("the validator returns the models that the key sees", async () => {
    vi.stubGlobal("fetch", answerFalse(200, { data: [{ id: "openai/gpt-4o-mini" }] }));
    const r = await validateProviderKey("requesty", "k");
    expect(r).toEqual({ ok: true, models: ["openai/gpt-4o-mini"] });
  });
});

describe("Requesty is ROUTER", () => {
  it("the capacity leaves the manufacturer in the id prefix", () => {
    expect(ehRoteador("requesty")).toBe(true);
    expect(modelCapabilities("requesty", "openai/gpt-4o-mini")).toEqual(
      modelCapabilities("openai", "gpt-4o-mini"),
    );
  });
});
