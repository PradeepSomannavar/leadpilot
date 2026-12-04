import { describe, expect, it, vi } from "vitest";

import { testRunSchema } from "@/lib/ai/agents/validation";
import { etiquetasParaOMatcher } from "@/lib/agent-engine/agent/etiquetas-do-matcher";
import type { TurnPreview } from "@/lib/agent-engine/agent/preview";
import type { LoadedSkill } from "@/lib/agent-engine/agent/skills";
import type { Logger } from "@/lib/agent-engine/obs/logger";

const message = { sample_message: "quero um orçamento" };

const logFalse = () =>
  ({ warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }) as unknown as Logger;

const skillOfLabel: LoadedSkill = {
  versionId: "v-odonto",
  name: "odonto",
  description: "d",
  body: "corpo",
  matcher: { any_keywords: ["nunca-aparece"], any_tags: ["estetica"] },
  manifest: [],
};

describe("testRunSchema accepts mock labels", () => {
  it("without sample_tags the schema comes out as before: no new key", () => {
    const parsed = testRunSchema.parse(message);
    expect("sample_tags" in parsed).toBe(false);
  });

  it("normalizes how CRM stores: lower case, no space, no repeat", () => {
    expect(testRunSchema.parse({ ...message, sample_tags: [" Estetica ", "estetica", "VIP"] })).toMatchObject({
      sample_tags: ["estetica", "vip"],
    });
  });

  it("accepts up to 20 and refuses the 21st", () => {
    const vinte = Array.from({ length: 20 }, (_, i) => `tag${i}`);
    expect(testRunSchema.safeParse({ ...message, sample_tags: vinte }).success).toBe(true);
    expect(
      testRunSchema.safeParse({ ...message, sample_tags: [...vinte, "tag20"] }).success,
    ).toBe(false);
  });

  it("remains closed: additional field is rejected", () => {
    expect(testRunSchema.safeParse({ ...message, organization_id: "x" }).success).toBe(false);
  });
});

describe("the preview delivers the simulated tags to the matcher", () => {
  const previewWith = (extra: Partial<TurnPreview>) => ({ ...extra }) as unknown as TurnPreview;
  const poolThatNotShouldBeConsulted = () => ({ query: vi.fn() }) as never;

  it("preview with tags: the matcher receives exactly the simulated tags, without consulting the database", async () => {
    const pool = poolThatNotShouldBeConsulted();
    const out = await etiquetasParaOMatcher(
      pool,
      "org-1",
      "conv-1",
      [skillOfLabel],
      previewWith({ tags: ["estetica"] }),
      logFalse(),
    );
    expect(out).toEqual(["estetica"]);
    expect((pool as { query: ReturnType<typeof vi.fn> }).query).not.toHaveBeenCalled();
  });

  it("preview without tags (the Test without mock tag): empty list, as before", async () => {
    const out = await etiquetasParaOMatcher(
      poolThatNotShouldBeConsulted(),
      "org-1",
      "conv-1",
      [skillOfLabel],
      previewWith({}),
      logFalse(),
    );
    expect(out).toEqual([]);
  });
});
