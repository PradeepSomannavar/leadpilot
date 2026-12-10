import fs from "node:fs";
import path from "node:path";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConversationListItem } from "@/components/inbox/ConversationListItem";
import { exampleConversation } from "@/components/inbox/__fixtures__/conversation";

const CSS = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

function block(selector: string): string {
  const i = CSS.search(new RegExp(`^${selector.replace(/[[\]"=]/g, "\\$&")}\\s*\\{`, "m"));
  if (i < 0) throw new Error(`bloco ${selector} não achado`);
  return CSS.slice(i, CSS.indexOf("\n}", i));
}

function token(theme: "light" | "dark", name: string): string {
  const blocks = theme === "dark" ? [block('[data-theme="dark"]'), block(":root")] : [block(":root")];
  for (const b of blocks) {
    const m = b.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, "m"));
    if (!m?.[1]) continue;
    const v = m[1].trim();
    const ref = v.match(/^var\((--[a-z0-9-]+)\)$/);
    return ref?.[1] ? token(theme, ref[1]) : v;
  }
  throw new Error(`token ${name} não achado no tema ${theme}`);
}

type Rgba = [number, number, number, number];
function color(v: string): Rgba {
  const hex = v.match(/^#([0-9a-f]{6})$/i);
  if (hex?.[1]) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Rgba;
  const rgba = v.match(/^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  throw new Error(`cor não suportada: ${v}`);
}


function about(layer: Rgba, base: Rgba, times = 1): Rgba {
  let r = base;
  for (let n = 0; n < times; n++) r = [0, 1, 2].map((i) => layer[i]! * layer[3] + r[i]! * (1 - layer[3])).concat(1) as Rgba;
  return r;
}

function contrast(a: Rgba, b: Rgba): number {
  const lum = (c: Rgba) => {
    const [r, g, bl] = c.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}


const PAINT_ACCENT_SOFT = /(?:^|\s)bg-accent-soft(?=\s|$)/;

describe("selected conversation is readable in dark theme", () => {
  it("the background of the selected one is the token that changes with the theme, not a fixed step on the ramp", () => {
    render(<ConversationListItem {...exampleConversation.props} conversation={exampleConversation.conversation} isSelected />);
    const row = screen.getByRole("button", { current: true });
    expect(row.className).toContain("bg-accent-soft");
    expect(row.className).not.toMatch(/\bbg-accent-(50|100|200|300|400|500|600|700|800|900|950)\b/);
  });

  it("the one not selected does not win the fund", () => {
    render(<ConversationListItem {...exampleConversation.props} conversation={exampleConversation.conversation} isSelected={false} />);
    const row = screen.getByRole("button");
    expect(row.getAttribute("aria-current")).toBeNull();
    expect(row.className).not.toContain("bg-accent-soft");
  });

  it("opened AND marked on the lot: the accent-soft is painted only once (in the dark it is translucent and added)", () => {
    render(
      <ConversationListItem
        {...exampleConversation.props}
        conversation={exampleConversation.conversation}
        isSelected
        selecionado
        onAlternarSelecao={() => {}}
      />,
    );
    const pintam: Element[] = [];
    for (let el: Element | null = screen.getByText("bom dia"); el; el = el.parentElement) {
      if (PAINT_ACCENT_SOFT.test(el.getAttribute("class") ?? "")) pintam.push(el);
    }
    expect(pintam).toHaveLength(1);
  });

  it("open AND checked: hover and focus do not paint the button (otherwise the line becomes two tones) and the focus becomes a ring", () => {
    render(
      <ConversationListItem
        {...exampleConversation.props}
        conversation={exampleConversation.conversation}
        isSelected
        selecionado
        onAlternarSelecao={() => {}}
      />,
    );
    const classes = (screen.getByRole("button", { current: true }).getAttribute("class") ?? "").split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(["hover:bg-transparent", "focus-visible:bg-transparent", "focus-visible:ring-2"]));
    expect(classes.filter((c) => /^(hover|focus-visible):bg-(?!transparent$)/.test(c))).toEqual([]);
  });

  it.each(["dark", "light"] as const)("in the open, the preview has contrast ≥ 4.5 over the accent-soft (%s)", (theme) => {
    render(<ConversationListItem {...exampleConversation.props} conversation={exampleConversation.conversation} isSelected />);
    const classValue = screen.getByText("bom dia").closest("p")?.getAttribute("class") ?? "";
    const m = classValue.match(/(?:^|\s)text-(text(?:-muted|-subtle)?)(?=\s|$)/);
    expect(m?.[1], `classe de cor da prévia: ${classValue}`).toBeTruthy();
    const background = about(color(token(theme, "--color-accent-soft")), color(token(theme, "--color-bg")));
    const value = contrast(color(token(theme, `--color-${m![1]}`)), background);
    expect(value, `prévia ${m![1]} no ${theme}: ${value.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
  });
});
