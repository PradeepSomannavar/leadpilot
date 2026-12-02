import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";


import { DICA_DO_RELATORIO, dicaDoRelatorio } from "./dica-do-relatorio-de-dados";

const BR = { lei: "LGPD", rotuloNomeLegal: "Legal name" };
const PT = { lei: "RGPD", rotuloNomeLegal: "Corporate name" };


const LITERAL_OLD =
  'The LGPD report delivered to the client shows your company\'s LEGAL NAME, not the name above — it\'s the legal name that\'s liable for the data. Check the "Legal name" field in Settings → Organization.';

describe("report hint speaks the country's language", () => {
  it("⭐ in Brazil text stays byte-identical", () => {
    expect(dicaDoRelatorio((text) => text, BR)).toBe(LITERAL_OLD);
  });

  it("⭐ in Portugal hint names Denominação social and RGPD", () => {
    const text = dicaDoRelatorio((text) => text, PT);

    expect(text).toContain("RGPD");
    expect(text).toContain("Corporate name");
    expect(text).toContain('"Corporate name"');
    expect(text, "a dica ainda fala de LGPD para uma organização portuguesa").not.toContain("LGPD");
    expect(text, "a dica ainda manda conferir Razão social").not.toContain("Legal name");
    expect(text, "sobrou placeholder na frase").not.toContain("{");
  });

  it("field location matches in both countries (vacuity pair)", () => {
    const normalize = (text: string) =>
      text
        .replace("LGPD", "L").replace("RGPD", "L")
        .replace("LEGAL NAME", "X").replace("CORPORATE NAME", "X")
        .replace('"Legal name"', "Y").replace('"Corporate name"', "Y");
    expect(normalize(dicaDoRelatorio((text) => text, BR))).toBe(
      normalize(dicaDoRelatorio((text) => text, PT)),
    );
  });
});

describe("dictionary key is template, enforced by Spanish", () => {
  it("translates the template and field label before substituting placeholders", () => {
    const calls: string[] = [];
    const text = dicaDoRelatorio((key) => {
      calls.push(key);
      return key === "Legal name" ? "Registered name" : key;
    }, BR);
    expect(calls).toEqual(["Legal name", DICA_DO_RELATORIO]);
    expect(text).toContain("REGISTERED NAME");
    expect(text).toContain('"Registered name"');
    expect(text).not.toContain("{");
  });
});

describe("in Brazil outside Portuguese, text matches main", () => {

  it("in English (catalog under construction), byte-identical text from before #2503", () => {
    const catalog = JSON.parse(
      readFileSync(path.join(process.cwd(), "lib/i18n/traducoes/en.json"), "utf8"),
    ) as Record<string, string>;
    const en = (text: string) => catalog[text] ?? text;
    expect(dicaDoRelatorio(en, BR)).toBe(
      'The LGPD report delivered to the client shows your company\'s LEGAL NAME, not the name above — it\'s the legal name that\'s liable for the data. Check the "Legal name" field in Settings → Organization.',
    );
  });
});

describe("call site uses hint with country vocabulary", () => {
  const FORM = readFileSync(
    path.join(process.cwd(), "app/app/settings/marca/_form.tsx"),
    "utf8",
  );
  const PAGE = readFileSync(
    path.join(process.cwd(), "app/app/settings/marca/page.tsx"),
    "utf8",
  );

  it("form renders `dicaDoRelatorio(t, vocabulario)` without storing message", () => {
    expect(FORM).toContain("dicaDoRelatorio(t, vocabulario)");
    expect(FORM, "a frase literal voltou para a tela").not.toContain(LITERAL_OLD);
  });

  it("page reads organization `country` and resolves country profile", () => {
    expect(PAGE).toContain("perfilDoPais(");
    expect(PAGE, "a página não lê a coluna do país").toMatch(/select\("settings, country"\)/);
    expect(PAGE).toContain("vocabulario={{");
  });
});
