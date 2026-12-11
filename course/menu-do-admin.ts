import { readFileSync } from "node:fs";
import path from "node:path";

const FILE = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "lib", "admin", "navigation.ts");

export type AdminMenuItem = { href: string; rotulo: string };

export function adminMenu(): AdminMenuItem[] {
  const source = readFileSync(FILE, "utf8");
  const items = [...source.matchAll(/\{\s*href:\s*"(\/admin\/[a-z0-9/-]+)",\s*label:\s*"([^"]+)"/g)].map((m) => ({
    href: m[1]!,
    rotulo: m[2]!,
  }));
  if (items.length === 0) throw new Error(`nenhum item lido do menu do Admin em ${FILE} — o formato da lista mudou?`);
  return [...items, { href: "/app/settings/atualizacao", rotulo: "System update" }];
}
