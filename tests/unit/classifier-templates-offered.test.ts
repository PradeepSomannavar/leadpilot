import { describe, expect, it, vi } from "vitest";

import { listClassifierModels } from "@/lib/ai/classifier-models";

type Row = Record<string, unknown>;


function db(opts: {
  creds?: { data?: Row[]; error?: unknown };
  models?: { data?: Row[]; error?: unknown };
  onIn?: (values: unknown) => void;
}) {
  return {
    from(table: string) {
      const target = table === "ai_provider_credentials" ? opts.creds : opts.models;
      const result = { data: target?.data ?? [], error: target?.error ?? null };
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "not", "is", "order"]) {
        builder[m] = () => builder;
      }
      builder["in"] = (col: string, values: unknown) => {
        opts.onIn?.(values);
        return builder;
      };

      builder["then"] = (r: (v: unknown) => unknown) => Promise.resolve(result).then(r);
      return builder;
    },
  } as never;
}

const WITHOUT_PLATFORM = { anthropic: false, openai: false };

describe("listClassifierModels", () => {
  it("only offers providers with active and validated organization credentials", async () => {
    let orders: unknown = null;
    const out = await listClassifierModels(
      db({
        creds: { data: [{ provider: "openai" }] },
        models: { data: [{ provider: "openai", model_id: "gpt-5-mini", display_name: "GPT-5 mini" }] },
        onIn: (v) => (orders = v),
      }),
      "org1",
      WITHOUT_PLATFORM,
    );
    expect(orders).toEqual(["openai"]);
    expect(out).toEqual([
      { provider: "openai", model_id: "gpt-5-mini", display_name: "GPT-5 mini", origem: "org" },
    ]);
  });

  it("the installation key also counts — the host configured the .env, not the screen", async () => {
    let orders: unknown = null;
    await listClassifierModels(
      db({ creds: { data: [] }, models: { data: [] }, onIn: (v) => (orders = v) }),
      "org1",
      { anthropic: true, openai: false },
    );
    expect(orders).toEqual(["anthropic"]);
  });

  it("organization credential beats installation key in origin marking", async () => {
    const out = await listClassifierModels(
      db({
        creds: { data: [{ provider: "anthropic" }] },
        models: { data: [{ provider: "anthropic", model_id: "claude-haiku-4-5", display_name: "Haiku" }] },
      }),
      "org1",
      { anthropic: true, openai: false },
    );
    expect(out[0]?.origem).toBe("org");
  });

  it("Jev's key (who doesn't talk) doesn't open his catalog as a classifier", async () => {
    let orders: unknown = null;
    const out = await listClassifierModels(
      db({
        creds: { data: [{ provider: "typesafe" }, { provider: "openai" }] },
        models: { data: [{ provider: "openai", model_id: "gpt-5-mini", display_name: "GPT-5 mini" }] },
        onIn: (v) => (orders = v),
      }),
      "org1",
      WITHOUT_PLATFORM,
    );
    expect(orders).toEqual(["openai"]);
    expect(out.map((m) => m.provider)).toEqual(["openai"]);
  });

  it("without any credentials, returns an empty list — and DOES NOT consult the catalog", async () => {
    const consultedCatalog = vi.fn();
    const out = await listClassifierModels(
      db({ creds: { data: [] }, models: { data: [] }, onIn: consultedCatalog }),
      "org1",
      WITHOUT_PLATFORM,
    );
    expect(out).toEqual([]);
    expect(consultedCatalog).not.toHaveBeenCalled();
  });

  it("SOBE query failure — empty list would be read as 'cannot choose model'", async () => {
    await expect(
      listClassifierModels(
        db({ creds: { error: { message: "boom" } } }),
        "org1",
        WITHOUT_PLATFORM,
      ),
    ).rejects.toThrow(/classifier_models_credentials_failed/);
  });

  it("model without display_name falls into id — never becomes a blank option", async () => {
    const out = await listClassifierModels(
      db({
        creds: { data: [{ provider: "openai" }] },
        models: { data: [{ provider: "openai", model_id: "gpt-5-mini", display_name: null }] },
      }),
      "org1",
      WITHOUT_PLATFORM,
    );
    expect(out[0]?.display_name).toBe("gpt-5-mini");
  });
});
