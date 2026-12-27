import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const BUBBLE = readFileSync("components/inbox/MessageBubble.tsx", "utf8");

describe("on cell phones the reply button appears", () => {
  it("the default is VISIBLE — hiding is the exception", () => {
    expect(BUBBLE).toMatch(/"opacity-100 \[@media\(hover:hover\)\]:opacity-0[ "]/);
  });

  it("only hides where there IS hover", () => {
    expect(BUBBLE, "voltou a esconder sem perguntar pelo dispositivo").toMatch(
      /\[@media\(hover:hover\)\]:group-hover:opacity-100/,
    );
  });

  it("does not use WIDTH breakpoint to decide this", () => {


    const excerpts = [...BUBBLE.matchAll(/(?:sm|md|lg|xl):opacity-0/g)];
    expect(excerpts.map((m) => m[0]), "largura não responde 'tem hover?'").toEqual([]);
  });

  it("input and output go through the SAME trigger, and it follows the rule", () => {
    const withRule = [...BUBBLE.matchAll(/\[@media\(hover:hover\)\]:opacity-0/g)];
    expect(withRule.length, "apareceu gatilho novo; confira se ele segue a regra").toBe(1);
    expect(BUBBLE).toMatch(/\{temMenu && \(\s*<DropdownMenu>/);
    expect(BUBBLE).toMatch(/const temMenu = Boolean\(onResponder \|\|/);
  });

  it("the keyboard also reaches", () => {


    expect(BUBBLE).toMatch(/focus-visible:opacity-100/);
  });
});
