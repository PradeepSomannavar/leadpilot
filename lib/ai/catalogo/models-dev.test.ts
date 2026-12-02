import { describe, expect, it, vi } from "vitest";

import { sincronizarModelosNativos, traduzirCatalogoNativo } from "./models-dev";

function model(id: string) {
  return {
    id,
    name: id,
    tool_call: true,
    modalities: { input: ["text", "image"], output: ["text"] },
    limit: { context: 1_050_000 },
    cost: { input: 1, output: 5 },
  };
}

function response() {
  return {
    openai: { models: { "gpt-6.1-terra": model("gpt-6.1-terra") } },
    anthropic: { models: { "claude-opus-5-5": model("claude-opus-5-5") } },
  };
}

describe("native model discovery", () => {
  it("preserves native IDs and translates per-million pricing, tools and vision", () => {
    const rows = traduzirCatalogoNativo(response());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      provider: "openai",
      model_id: "gpt-6.1-terra",
      source: "models.dev",
      input_price_per_million_cents: 100,
      output_price_per_million_cents: 500,
      context_window: 1_050_000,
      supports_tools: true,
      supports_vision: true,
    });
    expect(rows[1]).toMatchObject({ provider: "anthropic", model_id: "claude-opus-5-5" });
  });

  it("does not publish retired models, models without tools, or image/audio outputs", () => {
    const r = response();
    r.openai.models["gpt-6.1-terra"].tool_call = false;
    r.anthropic.models["claude-opus-5-5"].modalities.output = ["audio"];
    expect(traduzirCatalogoNativo(r)).toEqual([]);
    expect(
      traduzirCatalogoNativo({
        ...response(),
        openai: { models: { aposentado: { ...model("aposentado"), status: "deprecated" } } },
      }).map((m) => m.provider),
    ).toEqual(["anthropic"]);
  });

  it("realtime voice models are excluded even with text and tools", () => {
    const r = response();
    expect(
      traduzirCatalogoNativo({
        ...r,
        openai: {
          models: {
            ...r.openai.models,
            "gpt-realtime-2.1": { ...model("gpt-realtime-2.1"), type: "realtime" },
          },
        },
      }).map((m) => m.model_id),
    ).toEqual(["gpt-6.1-terra", "claude-opus-5-5"]);
  });

  it("a zero-context image model does not prevent conversation-model discovery", () => {
    const r = response();
    expect(
      traduzirCatalogoNativo({
        ...r,
        openai: {
          models: {
            ...r.openai.models,
            imagem: {
              ...model("imagem"),
              tool_call: false,
              modalities: { input: ["text"], output: ["image"] },
              limit: { context: 0 },
            },
          },
        },
      }),
    ).toHaveLength(2);
  });

  it("absent price is unknown; zero price remains zero", () => {
    const r = response();
    expect(
      traduzirCatalogoNativo({
        ...r,
        openai: { models: { novo: { ...model("novo"), cost: undefined } } },
      })[0]?.input_price_per_million_cents,
    ).toBeNull();
    r.openai.models["gpt-6.1-terra"].cost.input = 0;
    expect(traduzirCatalogoNativo(r)[0]?.input_price_per_million_cents).toBe(0);
  });

  it.each([
    {},
    { ...response(), anthropic: undefined },
    { ...response(), openai: { models: { trocado: model("outro") } } },
    { ...response(), openai: { models: { novo: { ...model("novo"), cost: { input: -1 } } } } },
  ])("rejects the entire invalid response before writing (%#)", async (r) => {
    const from = vi.fn();
    await expect(sincronizarModelosNativos({ from } as never, async () => r)).rejects.toThrow();
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects an empty source or a vendor without usable models", async () => {
    const from = vi.fn();
    await expect(
      sincronizarModelosNativos({ from } as never, async () => ({
        ...response(),
        openai: { models: {} },
      })),
    ).rejects.toThrow("catalogo_nativo_vazio");
    expect(from).not.toHaveBeenCalled();
  });

  it("adds without overwriting curation or resurrecting deprecated models; retries do not duplicate", async () => {
    const manual = {
      provider: "openai",
      model_id: "gpt-6.1-terra",
      source: "manual",
      deprecated_at: "2026-01-01",
      display_name: "Escolha manual",
    };
    const rows = new Map([[`${manual.provider}/${manual.model_id}`, manual]]);
    const upsert = vi.fn((newItems, options) => ({
      select: async () => {
        expect(options).toEqual({ onConflict: "provider,model_id", ignoreDuplicates: true });
        const insertedItems: (typeof manual)[] = [];
        for (const newItem of newItems) {
          const key = `${newItem.provider}/${newItem.model_id}`;
          if (!rows.has(key)) {
            rows.set(key, newItem);
            insertedItems.push(newItem);
          }
        }
        return { data: insertedItems, error: null };
      },
    }));
    const from = vi.fn(() => ({ upsert }));
    const db = { from } as never;
    expect(await sincronizarModelosNativos(db, async () => response())).toMatchObject({
      recebidos: 2,
      gravados: 1,
    });
    expect(await sincronizarModelosNativos(db, async () => response())).toMatchObject({
      gravados: 0,
    });
    expect(rows.size).toBe(2);
    expect(rows.get("openai/gpt-6.1-terra")).toEqual(manual);
    expect(from).toHaveBeenCalledWith("ai_models");
  });

  it("propagates write errors without claiming synchronization", async () => {
    const db = {
      from: () => ({
        upsert: () => ({
          select: async () => ({ data: null, error: { message: "banco indisponível" } }),
        }),
      }),
    };
    await expect(sincronizarModelosNativos(db as never, async () => response())).rejects.toThrow(
      "catalogo_nativo_gravacao_falhou",
    );
  });

  it("queries the public source with a timeout; HTTP failure writes nothing", async () => {
    const searchFor = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", searchFor);
    try {
      const from = vi.fn();
      await expect(sincronizarModelosNativos({ from } as never)).rejects.toThrow(
        "catalogo_nativo_status_503",
      );
      expect(searchFor).toHaveBeenCalledWith(
        "https://models.dev/api.json",
        expect.objectContaining({ cache: "no-store", signal: expect.any(AbortSignal) }),
      );
      expect(from).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
