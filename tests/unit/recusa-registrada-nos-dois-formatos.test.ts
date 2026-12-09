import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkContactGuards } from "@/lib/automation/guarda-do-contato";
import { optedOutOfMarketing } from "@/lib/campaigns/elegibilidade";
import { recordedRejection } from "@/lib/lgpd/recusa-registrada";
import { contactMayBeProspected } from "@/lib/prospecting/guard";

const ROOT = process.cwd();
const LEITORES = [
  "lib/automation/guarda-do-contato.ts",
  "lib/automation/actions/send-email.ts",
  "lib/campaigns/elegibilidade.ts",
  "lib/prospecting/guard.ts",
];

describe("the ruler", () => {
  it.each([
    ["`declined_at` da captação", { marketing: { granted_at: null, declined_at: "2026-11-08T10:00:00.000Z" } }, true],
    ["`granted: false` da ficha", { marketing: { granted: false, granted_at: null } }, true],
    ["`granted: true`", { marketing: { granted: true, granted_at: "2026-01-01T00:00:00Z" } }, false],
    ["o default da coluna (ninguém perguntou)", { marketing: { granted_at: null, source: null, version: null } }, false],
    ["`granted: null`", { marketing: { granted: null } }, false],
    ["`declined_at` vazio", { marketing: { declined_at: "" } }, false],
    ["sem a finalidade", { transactional: { granted: false } }, false],
    ["consentimento nulo", null, false],
    ["consentimento que não é objeto", "recusado", false],
  ] as const)("%s → %s", (r, consent, expected) => {
    expect(recordedRejection(consent)).toBe(expected);
  });

  it("the purpose is what is asked", () => {
    expect(recordedRejection({ transactional: { granted: false } }, "transactional")).toBe(true);
    expect(recordedRejection({ marketing: { granted: false } }, "transactional")).toBe(false);
  });
});

describe("the shipping guards read the refusal form", () => {
  const OF_RECORD = { marketing: { granted: false, granted_at: null } };

  it("that of automation (WhatsApp, AI messaging, message flow)", () => {
    const contact = { id: "c1", is_blocked: false, phone_number: "+5511900000001" };
    expect(checkContactGuards({ context: { contact: { ...contact, consent: OF_RECORD } } } as never)).toEqual({
      ok: false,
      reason: "consent_declined",
    });
    expect(checkContactGuards({ context: { contact: { ...contact, consent: { marketing: { granted: true } } } } } as never).ok).toBe(true);
  });

  it("campaign eligibility", () => {
    expect(optedOutOfMarketing(OF_RECORD)).toBe(true);
    expect(optedOutOfMarketing({ marketing: { granted: true } })).toBe(false);
  });

  it("the guard of prospecting", () => {
    const base = { is_blocked: false, force_human: false, is_anonymized: false, source: "prospecting" };
    const withBase = { legitimate_interest: { ref: "base-legal-teste" } };
    expect(contactMayBeProspected({ ...base, consent: withBase }), "controle: sem recusa, a base legal deixa prospectar").toBe(true);
    expect(contactMayBeProspected({ ...base, consent: { ...withBase, ...OF_RECORD } })).toBe(false);
  });

  it("none of the four reads `declined_at` directly (the ruler is just one) — and they all call `recusaRegistrada`", () => {
    for (const file of LEITORES) {
      const code = readFileSync(join(ROOT, file), "utf8")
        .split("\n")
        .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
        .map((l) => l.replace(/\/\/.*$/, ""))
        .join("\n");
      expect(code, file).not.toMatch(/declined_at/);
      expect(code, file).toMatch(/recordedRejection\(/);
    }
  });
});
