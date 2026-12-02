import { describe, expect, it } from "vitest";

import { semConteudoVisivel } from "@/lib/agent-engine/agent/conteudo-visivel";
import { splitIntoBubbles } from "@/lib/agent-engine/agent/split-message";

describe("semConteudoVisivel", () => {
  it("empty, space and line break have no visible content", () => {
    expect(semConteudoVisivel("")).toBe(true);
    expect(semConteudoVisivel("   \n\t ")).toBe(true);
  });

  it("invisible formatting character alone has no visible content", () => {
    expect(semConteudoVisivel("‎")).toBe(true);
    expect(semConteudoVisivel("​\n ⁠")).toBe(true);
    expect(semConteudoVisivel("﻿")).toBe(true);
  });

  it("text with letters or emoji is content", () => {
    expect(semConteudoVisivel("ok")).toBe(false);
    expect(semConteudoVisivel("👍")).toBe(false);
    expect(semConteudoVisivel("‎ ok")).toBe(false);
  });

  it("trim() alone is NOT enough: the ruler exists because trim lets U+200E through", () => {
    expect("‎".trim()).toBe("‎");
    expect(semConteudoVisivel("‎".trim())).toBe(true);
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
    expect(out.every((b) => !semConteudoVisivel(b))).toBe(true);
  });
});
