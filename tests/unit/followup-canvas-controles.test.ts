import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CSS = readFileSync("app/globals.css", "utf8");

function block(selector: string): string {
  const rx = new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "m");
  const i = CSS.search(rx);
  if (i < 0) throw new Error(`não achei o bloco \`${selector}\` em globals.css`);
  const end = CSS.indexOf("\n}", i);
  if (end < 0) throw new Error(`bloco \`${selector}\` sem fechamento em globals.css`);
  return CSS.slice(i, end);
}

describe("follow-up canvas controls follow the theme", () => {
  it("paint the button with surface and the icon with text, not with the white of the lib", () => {
    const body = block(".react-flow");
    expect(body).toMatch(
      /--xy-controls-button-background-color:\s*var\(--color-surface\)/,
    );
    expect(body).toMatch(/--xy-controls-button-color:\s*var\(--color-text\)/);
    expect(body).toMatch(
      /--xy-controls-button-border-color:\s*var\(--color-border\)/,
    );
  });

  it("does not leave the control group background white in the lib", () => {
    const body = block(".react-flow__controls");
    expect(body).toMatch(/background:\s*var\(--color-surface\)/);
    expect(body).toMatch(/border:\s*1px solid var\(--color-border\)/);
  });

  it("the edge line comes from a token, never from the lib's default gray", () => {
    const body = block(".react-flow");
    expect(body).toMatch(/--xy-edge-stroke:\s*var\(--color-text-muted\)/);
    expect(body).toMatch(/--xy-edge-stroke-selected:\s*var\(--color-accent\)/);

    expect(body).toMatch(/--xy-connectionline-stroke:\s*var\(--color-accent\)/);

    expect(body).not.toMatch(/--xy-edge-stroke-default/);
  });

  it("with a thick pointer, the zoom button is 44px and beats the lib sheet", () => {
    const i = CSS.indexOf("@media (pointer: coarse) {\n  .react-flow .react-flow__controls-button {");
    expect(i, "bloco de ponteiro grosso dos controles").toBeGreaterThan(-1);
    const body = CSS.slice(i, CSS.indexOf("\n}", i));
    expect(body).toMatch(/width:\s*44px/);
    expect(body).toMatch(/height:\s*44px/);
  });
});
