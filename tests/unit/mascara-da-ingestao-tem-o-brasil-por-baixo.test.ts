// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { anonymize, ingestionPatterns, piiPatterns } from "@/lib/ai/anonymize";
import { countryProfile } from "@/lib/legal/country-profile";

describe("intake mask for RAG", () => {
  it("Brazil: exactly the mask from before", () => {
    expect(ingestionPatterns(countryProfile("BR"))).toEqual(piiPatterns([countryProfile("BR")]));
  });

  it("Portugal: masks the document itself AND continues to mask CPF and CEP", () => {
    const { anonymized } = anonymize(
      "CPF 123.456.789-09, CEP 01310-100, NIF 123456789, morada 1000-001 Lisboa",
      ingestionPatterns(countryProfile("PT")),
    );
    expect(anonymized).toBe("CPF [CPF], CEP [CEP], NIF [NIF], morada [CODIGO_POSTAL] Lisboa");
  });

  it("conversation ingestion uses this helper, not the country-only mask", () => {


    const source = readFileSync(
      join(__dirname, "..", "..", "lib", "ai", "rag", "ingest", "conversations.ts"),
      "utf8",
    );
    expect(source).toMatch(/=\s*ingestionPatterns\(/);
    expect(source).not.toMatch(/piiPatterns\(/);
  });
});
