import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildComponents,
  missingSlots,
  slotKey,
} from "@/lib/channels/meta/build-components";
import { deriveTemplateContract } from "@/lib/channels/meta/template-contract";

interface RawTemplate {
  name: string;
  language: string;
  parameter_format?: string;
  components?: unknown[];
}

const FIXTURE = JSON.parse(
  readFileSync("tests/fixtures/meta/message-templates.json", "utf8"),
) as { data: RawTemplate[] };

function tpl(name: string) {
  const t = FIXTURE.data.find((x) => x.name === name);
  if (!t) throw new Error(`fixture sem template ${name}`);
  return deriveTemplateContract(t as Parameters<typeof deriveTemplateContract>[0]);
}

describe("buildComponents", () => {
  it("3 values in the body become ONE body component with 3 parameters (avoids 132000)", () => {
    const c = tpl("jaspers_market_order_confirmation_v1");
    const out = buildComponents(c, { "1": "Rafael", "2": "DESK-001", "3": "30/07" });
    expect(out).toEqual([
      {
        type: "body",
        parameters: [
          { type: "text", text: "Rafael" },
          { type: "text", text: "DESK-001" },
          { type: "text", text: "30/07" },
        ],
      },
    ]);
  });

  it("media header becomes header component (avoids 132012)", () => {
    const c = tpl("jaspers_market_image_cta_v1");
    const out = buildComponents(c, { "header:1": "https://x.com/a.jpg" });
    expect(out).toEqual([
      { type: "header", parameters: [{ type: "image", image: { link: "https://x.com/a.jpg" } }] },
    ]);
  });

  it("carousel assembles cards with their own card_index", () => {
    const c = tpl("jaspers_market_media_carousel_v1");
    const out = buildComponents(c, {
      "card0:header:1": "https://x/1.jpg",
      "card1:header:1": "https://x/2.jpg",
    });
    expect(out).toEqual([
      {
        type: "carousel",
        cards: [
          {
            card_index: 0,
            components: [
              { type: "header", parameters: [{ type: "image", image: { link: "https://x/1.jpg" } }] },
            ],
          },
          {
            card_index: 1,
            components: [
              { type: "header", parameters: [{ type: "image", image: { link: "https://x/2.jpg" } }] },
            ],
          },
        ],
      },
    ]);
  });

  it("missing value is reported as slot, never sent incomplete", () => {
    const c = tpl("jaspers_market_order_confirmation_v1");
    expect(missingSlots(c, { "1": "Rafael" }).map((s) => s.key)).toEqual(["2", "3"]);
  });

  it("NAMED puts parameter_name; POSITIONAL no", () => {
    const named = deriveTemplateContract({
      name: "x",
      language: "pt_BR",
      parameter_format: "NAMED",
      components: [{ type: "BODY", text: "Oi {{nome}}" }],
    });
    expect(buildComponents(named, { nome: "Rafael" })).toEqual([
      { type: "body", parameters: [{ type: "text", parameter_name: "nome", text: "Rafael" }] },
    ]);
  });

  it("template without any parameters does not mount any component", () => {
    expect(buildComponents(tpl("hello_world"), {})).toEqual([]);
  });

  it("slot key addresses the SLOT, not the key — otherwise one card overwrites the other", () => {
    const c = tpl("jaspers_market_media_carousel_v1");
    expect(c.slots.map((s) => s.key)).toEqual(["1", "1"]);
    expect(c.slots.map((s) => slotKey(s.address, s.key))).toEqual([
      "card0:header:1",
      "card1:header:1",
    ]);
  });

  it("mount with missing value FAIL instead of sending lame payload", () => {


    const c = tpl("jaspers_market_order_confirmation_v1");
    expect(() => buildComponents(c, { "1": "Rafael" })).toThrow(/corpo/);
  });

  it("type slot that the derivation does not yet produce FAULT closed", () => {
    const c = tpl("jaspers_market_order_confirmation_v1");
    const forged = {
      ...c,
      slots: [{ ...c.slots[0]!, expects: "currency" as const }],
    };
    expect(() => buildComponents(forged, { "1": "99,90" })).toThrow(/currency/);
  });
});
