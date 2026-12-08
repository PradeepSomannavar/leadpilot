import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/dicionario";
import { IDIOMAS } from "@/lib/i18n/idiomas";

const FORM = readFileSync(join(process.cwd(), "app/onboarding/setup-ai/_form.tsx"), "utf8");
const PREFIX = /\{t\("([^"]+)"\)\}\s*\{provedorLegivel\(/.exec(FORM)?.[1];
const INICIOS_OF_PROVIDER = ["da", "from the AI chosen for the installation"];

describe("AI Keyless Onboarding Notice", () => {
  it("the form still assembles the sentence with a prefix + providerLegivel()", () => {
    expect(PREFIX, "o padrão t(\"…\") {provedorLegivel(…)} sumiu do _form.tsx").toBeTruthy();
  });

  it.each(IDIOMAS)("%s: the prefix does not end in a preposition (providerLegivel already has its own)", (idioma) => {
    const prefix = translate(PREFIX ?? "", idioma).trim();
    for (const start of INICIOS_OF_PROVIDER) {
      const phrase = `${prefix} ${translate(start, idioma)}`;
      expect(phrase).not.toMatch(/\b(de|da|do|del)\s+(de|da|do|del)\b/i);
    }
  });
});
