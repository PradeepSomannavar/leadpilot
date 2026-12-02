import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { renderTemplateBody } from "@/lib/channels/meta/render-template";

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
) as { data: { name: string; language: string; components?: unknown[] }[] };

const tpl = (n: string) => FIXTURE.data.find((t) => t.name === n)!;

describe("renderTemplateBody — the text that the LEAD will read", () => {
  it("replaces body parameters", () => {
    const t = tpl("jaspers_market_order_confirmation_v1");
    const text = renderTemplateBody(
      t.components,
      { "1": "Rafael", "2": "DESK-001", "3": "30/07" },
      { name: t.name, language: t.language },
    );
    expect(text).toContain("Hi Rafael");
    expect(text).toContain("order number is DESK-001");
    expect(text).toContain("Estimated delivery:  30/07");
    expect(text).not.toContain("{{");
  });

  it("includes text HEADER and joins with the body", () => {
    const t = tpl("hello_world");
    const text = renderTemplateBody(t.components, {}, { name: t.name, language: t.language });
    expect(text).toContain("Hello World"); // header
    expect(text).toContain("Welcome and congratulations"); // body
  });

  it("DOES NOT include the FOOTER — it is a fixed footer, does not talk about the conversation", () => {
    const t = tpl("hello_world");
    const text = renderTemplateBody(t.components, {}, { name: t.name, language: t.language });
    expect(text).not.toContain("WhatsApp Business Platform sample message");
  });

  it("parameter without value is visible as {{n}} — never disappears silently", () => {


    const t = tpl("jaspers_market_order_confirmation_v1");
    const text = renderTemplateBody(
      t.components,
      { "1": "Rafael" },
      { name: t.name, language: t.language },
    );
    expect(text).toContain("Hi Rafael");
    expect(text).toContain("{{2}}");
  });

  it("media-only template renders empty text, without overflow", () => {
    const t = tpl("jaspers_market_image_cta_v1");
    const text = renderTemplateBody(t.components, {}, { name: t.name, language: t.language });
    expect(typeof text).toBe("string");
  });

  it("uses slotKey to find the value — not the raw key", () => {


    const text = renderTemplateBody(
      [{ type: "BODY", text: "Oi {{1}}" }],
      { "1": "Ana" },
      { name: "x", language: "pt_BR" },
    );
    expect(text).toBe("Oi Ana");
  });
});
