import fs from "node:fs";
import path from "node:path";

import { razaoDeContraste } from "@/lib/branding/contraste";

const CSS = fs.readFileSync(path.join(process.cwd(), "app/globals.css"), "utf8");

function block(selector: string): string {
  const rx = new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{`, "m");
  const i = CSS.search(rx);
  if (i < 0) throw new Error(`não achei o bloco \`${selector}\` em globals.css`);
  return CSS.slice(i, CSS.indexOf("\n}", i));
}

function value(text: string, prop: string): string | undefined {
  const m = text.match(new RegExp(`^\\s*${prop}:\\s*([^;]+);`, "m"));
  return m?.[1]?.trim();
}

const BRIDGE = block("@theme inline");
const THEME = { claro: block(":root"), escuro: block('[data-theme="dark"]') } as const;
export type Tema = keyof typeof THEME;

function hexOfToken(name: string, theme: Tema): string {
  let v = value(BRIDGE, `--color-${name}`);
  if (!v) throw new Error(`\`--color-${name}\` não tem ponte no @theme inline`);
  for (let i = 0; i < 5 && v.startsWith("var("); i++) {
    const prop = v.slice(4, -1).trim();
    v = value(THEME[theme], prop) ?? value(THEME.claro, prop) ?? v;
  }
  if (!/^#[0-9a-f]{6}$/i.test(v)) throw new Error(`\`${name}\` no tema ${theme} resolveu para \`${v}\``);
  return v;
}


export function tokenDaClasse(className: string, prefix: string): string {
  const names = [...className.matchAll(new RegExp(`(?:^|\\s)${prefix}-([a-z-]+)(?=\\s|$)`, "g"))]
    .map((m) => m[1] ?? "")
    .filter((n) => value(BRIDGE, `--color-${n}`) !== undefined);
  if (names.length !== 1) throw new Error(`esperava 1 cor \`${prefix}-*\` em "${className}", achei ${names.length}`);
  return names[0] as string;
}

export function contrasteNoTema(front: string, background: string, theme: Tema): number {
  return razaoDeContraste(hexOfToken(front, theme), hexOfToken(background, theme));
}
