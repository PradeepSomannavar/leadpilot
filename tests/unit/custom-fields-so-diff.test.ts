import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { soChavesAlteradas } from "@/lib/leads/custom-fields-so-diff";

const LOADED = { orcamento: "3000", prazo: "15 dias" };

describe("soChavesAlteradas — only what the person changed", () => {
  it("the changed key goes in the payload, with the new value", () => {
    const payload = soChavesAlteradas(LOADED, { ...LOADED, orcamento: "5000" });
    expect(payload.orcamento).toBe("5000");
  });

  it("the untouched key is OUTSIDE the payload", () => {


    const payload = soChavesAlteradas(LOADED, { ...LOADED, prazo: "30 days" });
    expect(payload).toEqual({ prazo: "30 days" });
  });

  it("clear a filled value is passed: key present with empty string", () => {
    const payload = soChavesAlteradas(LOADED, { ...LOADED, prazo: "" });
    expect(payload).toHaveProperty("prazo", "");
  });

  it("field that did not yet exist is transmitted", () => {
    const payload = soChavesAlteradas(LOADED, { ...LOADED, entrega: "15 dias" });
    expect(payload).toHaveProperty("entrega", "15 dias");
  });

  it("without any changes the payload is empty", () => {
    expect(soChavesAlteradas(LOADED, { ...LOADED })).toEqual({});
    expect(soChavesAlteradas(undefined, undefined)).toEqual({});
  });

  it("two competing salvos on different keys do not erase each other", () => {
    const payloadLocal = soChavesAlteradas(LOADED, { ...LOADED, orcamento: "5000" });
    const payloadB = soChavesAlteradas(LOADED, { ...LOADED, prazo: "30 days" });
    const recorded = { ...LOADED, ...payloadLocal, ...payloadB };
    expect(recorded).toEqual({ orcamento: "5000", prazo: "30 days" });
  });
});

describe("wiring — the two components assemble the patch via diff", () => {
  const FILES = [
    "components/kanban/LeadFieldsForm.tsx",
    "components/inbox/CRMSidePanel.tsx",
  ];

  for (const file of FILES) {
    it(`${file} passes custom_fields through diff`, () => {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      expect(source, `${file} não chama soChavesAlteradas`).toMatch(/soChavesAlteradas\(/);

      expect(source, `${file} ainda envia o objeto carregado`).not.toMatch(
        /custom_fields:\s*customFields\b/,
      );
    });
  }
});
