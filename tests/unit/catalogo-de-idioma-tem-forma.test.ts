import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { format } from "date-fns";
import { enUS, tr, zhCN } from "date-fns/locale";
import { describe, expect, it } from "vitest";

import { IDIOMA_PADRAO, IDIOMAS } from "@/lib/i18n/idiomas";
import { LANGUAGE_REGISTRY } from "@/lib/i18n/registro";

const ROOT = join(__dirname, "..", "..");
const FOLDER = join(ROOT, "lib", "i18n", "translations");


const LOCALE_CATALOG: Record<string, typeof zhCN> = { "zh-CN": zhCN, en: enUS, tr };

const catalogs = readdirSync(FOLDER)
  .filter((file) => file.endsWith(".json"))
  .map((file) => ({
    codigo: file.replace(/\.json$/, ""),
    entradas: JSON.parse(readFileSync(join(FOLDER, file), "utf8")) as unknown,
  }));

const PLACEHOLDER = /\{\{?[A-Za-z_][A-Za-z0-9_]*\}?\}/g;
const placeholders = (text: string) => (text.match(PLACEHOLDER) ?? []).sort();

describe("all language catalog", () => {
  it("there is at least one, so this guard does not go empty", () => {
    expect(catalogs.length).toBeGreaterThan(0);
  });

  it.each(catalogs)("$codigo: is from a registered language, not the standard", ({ codigo: code }) => {
    expect(LANGUAGE_REGISTRY.map((idioma) => idioma.codigo)).toContain(code);
    expect(code).toBe(IDIOMA_PADRAO);
  });

  it.each(catalogs)("$codigo: is flat, from text to non-empty text", ({ entradas: entries }) => {
    expect(typeof entries === "object" && entries !== null && !Array.isArray(entries)).toBe(true);
    const ruins = Object.entries(entries as Record<string, unknown>)
      .filter(([, value]) => typeof value !== "string" || value.trim() === "")
      .map(([key]) => key);
    expect(ruins, `${ruins.length} entrada(s) vazia(s) ou que não são texto`).toEqual([]);
  });

  it.each(catalogs)("$codigo: no translation loses or invents placeholder", ({ entradas: entries }) => {
    const divergentes = Object.entries(entries as Record<string, string>)
      .filter(([key, value]) => placeholders(key).join() !== placeholders(value).join())
      .map(([key, value]) => `${JSON.stringify(key)} → ${JSON.stringify(value)}`);
    expect(divergentes, `${divergentes.length} tradução(ões) com placeholder diferente da chave`).toEqual([]);
  });

  it.each(catalogs)("$codigo: all date format format, and without the Portuguese preposition", ({ codigo: code, entradas: entries }) => {
    const locale = LOCALE_CATALOG[code];
    expect(locale, `falta o Locale do date-fns de "${code}" neste teste`).toBeTruthy();
    const patterns = Object.entries(entries as Record<string, string>).filter(([key]) =>
      /'(de|às)'/.test(key),
    );
    const quebrados = patterns
      .filter(([, value]) => {
        if (/'(de|às)'/.test(value)) return true;
        try {
          format(new Date(2026, 8, 14, 9, 30), value, { locale });
          return false;
        } catch {
          return true;
        }
      })
      .map(([key, value]) => `${JSON.stringify(key)} → ${JSON.stringify(value)}`);
    expect(quebrados, `${quebrados.length} padrão(ões) de data que não formatam ou carregam 'de'/'às'`).toEqual([]);
  });
});


const READER = "lib/i18n/catalogos.ts";

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

function catalogsImported(path: string, source: string): string[] {
  const codes: string[] = [];
  for (const [, target = ""] of source.matchAll(IMPORT)) {
    const resolvido = target.startsWith("@/")
      ? join(ROOT, target.slice(2))
      : target.startsWith(".")
        ? resolve(dirname(path), target)
        : null;
    if (!resolvido) continue;
    const inside = relative(FOLDER, resolvido);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) continue;
    codes.push(inside.replace(/\.json$/, ""));
  }
  return codes;
}

describe("the catalog only travels to the browser by the reader, and only the one who appears", () => {
  it("the detector finds static, relative and dynamic import", () => {
    const inValue = (file: string) => join(ROOT, file);
    expect(catalogsImported(inValue("app/x.tsx"), 'import en from "@/lib/i18n/translations/en.json";')).toEqual(["en"]);
    expect(catalogsImported(inValue("lib/i18n/x.ts"), 'import tr from "./translations/tr.json";')).toEqual(["tr"]);
    expect(
      catalogsImported(inValue("lib/outro/x.ts"), 'const c = await import("../i18n/translations/zh-CN.json");'),
    ).toEqual(["zh-CN"]);
    expect(catalogsImported(inValue("lib/i18n/x.ts"), 'import { a } from "./traducoes-util";')).toEqual([]);
  });

  it(`only ${READER} imports catalogue, and never that of a language under construction`, () => {
    const visible = new Set<string>(IDIOMAS);
    const indevidos: string[] = [];
    const scan = (folder: string) => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) scan(path);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
          const rel = relative(ROOT, path).split(sep).join("/");
          for (const code of catalogsImported(path, readFileSync(path, "utf8"))) {
            if (!visible.has(code)) indevidos.push(`${rel} → ${code}.json (idioma em construção)`);
            else if (rel !== READER) indevidos.push(`${rel} → ${code}.json (só ${READER} lê catálogo)`);
          }
        }
      }
    };
    for (const area of ["app", "components", "lib", "hooks", "workers"]) scan(join(ROOT, area));
    expect(indevidos).toEqual([]);
  });
});
