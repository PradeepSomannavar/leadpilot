import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkCompatibility, parseCatalog, parseManifest } from "@/lib/extensions/manifest";

const ROOT = join(__dirname, "..", "..");
const DIR = join(ROOT, "extensions", "packages");
const CATALOG = join(ROOT, "extensions", "catalogo.json");

function packages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return packages(path);
    return e.name.endsWith(".json") ? [path] : [];
  });
}

const files = packages(DIR).sort();
const catalog = parseCatalog(new Uint8Array(readFileSync(CATALOG)));

describe("extensions catalog", () => {
  it("has at least one package — empty store is a defect, not a condition", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(catalog.entries.length).toBe(files.length);
  });

  it.each(files.map((a) => [a.slice(ROOT.length + 1), a] as const))(
    "%s is valid and supported on THIS host",
    (label, path) => {
      const manifest = parseManifest(new Uint8Array(readFileSync(path)));
      const compat = checkCompatibility(manifest);

      expect(compat.reason).toBeNull();
      expect(compat.compatible).toBe(true);
    },
  );

  it("the digest and size of each entry match the bytes of the packet", () => {
    const divergentes = files.filter((path) => {
      const bytes = readFileSync(path);
      const manifest = parseManifest(new Uint8Array(bytes));
      const entry = catalog.entries.find(
        (e) => e.publisher === manifest.publisher && e.name === manifest.name,
      );
      if (!entry) return true;
      return (
        entry.sha256 !== createHash("sha256").update(bytes).digest("hex") ||
        entry.byte_length !== statSync(path).size ||
        entry.version !== manifest.version
      );
    });
    expect(
      divergentes.map((c) => c.slice(ROOT.length + 1)),
      "catálogo fora de dia: rode pnpm tsx scripts/gerar-catalogo-de-extensoes.ts",
    ).toEqual([]);
  });

  it("every entry has who published it — the store claims authorship, the package does not", () => {
    const withoutAuthorship = catalog.entries.filter((e) => !e.publisher_label);
    expect(withoutAuthorship.map((e) => `${e.publisher}/${e.name}`)).toEqual([]);
  });

  it("origin is https, no credential — and NO PATH", () => {
    const url = new URL(catalog.origin);
    expect(url.protocol).toBe("https:");
    expect(url.username).toBe("");
    expect(url.search).toBe("");
    expect(url.pathname).toBe("/");
    expect(url.hash).toBe("");
  });
});
