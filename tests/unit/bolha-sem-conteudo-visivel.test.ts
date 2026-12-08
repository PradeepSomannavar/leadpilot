import { describe, expect, it } from "vitest";

import { hasNoVisibleContent } from "@/lib/agent-engine/agent/conteudo-visivel";
import { splitIntoBubbles } from "@/lib/agent-engine/agent/split-message";

describe("hasNoVisibleContent", () => {
  it("empty, space and line break have no visible content", () => {
    expect(hasNoVisibleContent("")).toBe(true);
    expect(hasNoVisibleContent("   \n\t ")).toBe(true);
  });

  it("invisible formatting character alone has no visible content", () => {
    expect(hasNoVisibleContent("‎")).toBe(true);
    expect(hasNoVisibleContent("​\n ⁠")).toBe(true);
    expect(hasNoVisibleContent("﻿")).toBe(true);
  });

  it("text with letters or emoji is content", () => {
    expect(hasNoVisibleContent("ok")).toBe(false);
    expect(hasNoVisibleContent("👍")).toBe(false);
    expect(hasNoVisibleContent("‎ ok")).toBe(false);
  });

  it("trim() alone is NOT enough: the ruler exists because trim lets U+200E through", () => {
    expect("‎".trim()).toBe("‎");
    expect(hasNoVisibleContent("‎".trim())).toBe(true);
  });
});

describe("splitIntoBubbles — never returns invisible bubble", () => {
  it("body with only invisible character does not generate bubble", () => {
    expect(splitIntoBubbles("‎", 600)).toEqual([]);
    expect(splitIntoBubbles("​\n\n﻿", 600)).toEqual([]);
  });

  it("invisible paragraph between two visible ones is discarded; the order of others remains", () => {
    const out = splitIntoBubbles("Primeiro.\n\n‎\n\nSegundo.", 600);
    expect(out).toEqual(["Primeiro.", "Segundo."]);
  });

  it("invisible piece of long paragraph does not turn into a bubble on its own", () => {
    const out = splitIntoBubbles("Uma frase bem comprida sobre o pedido. ‎", 25);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((b) => !hasNoVisibleContent(b))).toBe(true);
  });
});
