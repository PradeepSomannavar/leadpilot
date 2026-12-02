import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  deriveTemplateContract,
  describeAddress,
  type TemplateContract,
} from "@/lib/channels/meta/template-contract";

interface RawTemplate {
  name: string;
  language: string;
  parameter_format?: string;
  components?: unknown[];
}

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
) as { data: RawTemplate[] };

function contractOf(name: string): TemplateContract {
  const t = FIXTURE.data.find((x) => x.name === name);
  if (!t) throw new Error(`fixture sem template ${name}`);
  return deriveTemplateContract(t as Parameters<typeof deriveTemplateContract>[0]);
}

describe("deriveTemplateContract against actual Meta payload", () => {
  it("template with no parameter none derives zero slots", () => {
    expect(contractOf("hello_world").slots).toHaveLength(0);
  });

  it("3 placeholders in the body become 3 text slots, in text order", () => {
    const c = contractOf("jaspers_market_order_confirmation_v1");
    expect(c.slots.map((s) => s.key)).toEqual(["1", "2", "3"]);
    expect(c.slots.every((s) => s.address.kind === "body")).toBe(true);
    expect(c.slots.every((s) => s.expects === "text")).toBe(true);
  });

  it("the surrounding context labels the field — that’s what the screen shows", () => {
    const c = contractOf("jaspers_market_order_confirmation_v1");


    expect(c.slots[0]!.contextBefore).toContain("Hi");
    expect(c.slots[1]!.contextBefore).toContain("order number is");
    expect(c.slots[2]!.contextBefore).toContain("Estimated delivery");
  });

  it("MEDIA HEADER is slot even WITHOUT any {{n}} in the template", () => {


    const c = contractOf("jaspers_market_image_cta_v1");
    expect(c.slots).toHaveLength(1);
    expect(c.slots[0]!.address).toEqual({ kind: "header" });
    expect(c.slots[0]!.expects).toBe("image");
  });

  it("CAROUSEL nests: one slot per card, with its own card_index", () => {
    const c = contractOf("jaspers_market_media_carousel_v1");
    expect(c.slots).toHaveLength(2);
    expect(c.slots.map((s) => s.address)).toEqual([
      { kind: "card", cardIndex: 0, inner: { kind: "header" } },
      { kind: "card", cardIndex: 1, inner: { kind: "header" } },
    ]);
    expect(describeAddress(c.slots[0]!.address)).toBe("card 1 › cabeçalho");
  });

  it("parameterFormat comes from the Meta, it is not inferred from the key", () => {
    expect(contractOf("hello_world").parameterFormat).toBe("POSITIONAL");


    const invented = deriveTemplateContract({
      name: "x",
      language: "pt_BR",
      components: [{ type: "BODY", text: "Oi {{customer_name}}" }],
    });
    expect(invented.parameterFormat).toBe("POSITIONAL");
    expect(invented.slots[0]!.key).toBe("customer_name");
  });

  it("static URL button does not become a slot; only the one with placeholder turns", () => {

    const real = contractOf("jaspers_market_image_cta_v1");
    expect(real.slots.some((s) => s.address.kind === "button")).toBe(false);

    const withSuffix = deriveTemplateContract({
      name: "y",
      language: "pt_BR",
      components: [
        { type: "BODY", text: "veja" },
        { type: "BUTTONS", buttons: [{ type: "URL", text: "Open", url: "https://x.com/{{1}}" }] },
      ],
    });
    expect(withSuffix.slots).toHaveLength(1);
    expect(withSuffix.slots[0]!.address).toEqual({ kind: "button", subType: "url", index: 0 });
    expect(withSuffix.slots[0]!.expects).toBe("url_suffix");
  });

  it("FOOTER never becomes a slot, even with a placeholder", () => {
    const c = deriveTemplateContract({
      name: "z",
      language: "pt_BR",
      components: [
        { type: "BODY", text: "oi {{1}}" },
        { type: "FOOTER", text: "rodapé {{2}}" },
      ],
    });
    expect(c.slots).toHaveLength(1);
  });
});
