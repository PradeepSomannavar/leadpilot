import { describe, expect, it } from "vitest";
import { mesmoRascunho, textoEstavel } from "./mesmo-rascunho";

const screenDraft = {
  system_prompt: "Você é o pré-vendas.",
  handoff_keywords: ["falar com humano", "pessoa real"],
  trigger_config: {
    events: ["message"],
    filters: { ignore_groups: true, ignore_self: true, keyword_regex: null },
    concurrency: "one_per_conversation",
  },
  followup: { enabled: false, flow_pointer_ids: [] },
};

describe("the Publish button after saving", () => {
  it("jsonb key order does not count as an edit", () => {
    const asDatabaseReturns = {
      ...screenDraft,
      trigger_config: {
        concurrency: "one_per_conversation",
        events: ["message"],
        filters: { ignore_self: true, keyword_regex: null, ignore_groups: true },
      },
    };
    expect(mesmoRascunho(screenDraft, asDatabaseReturns)).toBe(true);
  });

  it("a field completed with null by the server does not count as an edit", () => {
    const afterSaving = {
      ...screenDraft,
      followup: { enabled: false, flow_pointer_ids: [], send_window: null },
    };
    expect(mesmoRascunho(screenDraft, afterSaving)).toBe(true);
  });

  it("changing the prompt still counts as an edit: comparison has not become always equal", () => {
    const edited = { ...screenDraft, system_prompt: "Você é o pós-venda." };
    expect(mesmoRascunho(screenDraft, edited)).toBe(false);
  });

  it("capability order is content, not serialization noise", () => {
    const reversed = { ...screenDraft, handoff_keywords: ["pessoa real", "falar com humano"] };
    expect(mesmoRascunho(screenDraft, reversed)).toBe(false);
  });

  it("canonical text is stable across calls", () => {
    expect(textoEstavel(screenDraft)).toBe(textoEstavel({ ...screenDraft }));
  });
});
