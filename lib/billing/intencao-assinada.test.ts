import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscriptionSignupIntent, verifySubscriptionSignupIntent, INTENT_VALIDITY_MS } from "./intencao-assinada";
const U = "11111111-1111-4111-8111-111111111111", P = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-10-27T12:00:00Z");
beforeEach(() => vi.stubEnv("INTERNAL_SECRET", "segredo-controlado-so-para-qa"));
afterEach(() => vi.unstubAllEnvs());
describe("Intent authorizing automatic continuation", () => {
  it("A valid receipt remains bound to person, plan and nonce", () => {
    const p = createSubscriptionSignupIntent(U, P, NOW)!;
    expect(verifySubscriptionSignupIntent(p, U, P, NOW + 1)).toEqual(p);
    expect(verifySubscriptionSignupIntent({ ...p }, U, P, NOW + 1)?.nonce).toBe(p.nonce);
  });
  it.each([
    { usuario_id: OTHER }, { organization_id: OTHER }, { plano_id: OTHER }, { nonce: OTHER },
    { emitida_em: NOW + 1 }, { expira_em: NOW + INTENT_VALIDITY_MS + 1 },
    { assinatura: "0".repeat(64) }, { versao: 2 },
  ])("A tampered audit INSERT does not authorize (%j)", delta => {
    expect(verifySubscriptionSignupIntent({ ...createSubscriptionSignupIntent(U, P, NOW), ...delta }, U, P, NOW + 10)).toBeNull();
  });
  it("Does not transfer authorization between users or plans", () => {
    const p = createSubscriptionSignupIntent(U, P, NOW);
    expect(verifySubscriptionSignupIntent(p, OTHER, P, NOW)).toBeNull();
    expect(verifySubscriptionSignupIntent(p, U, OTHER, NOW)).toBeNull();
  });
  it("Future timestamps, expiration and another secret fail closed without throwing", () => {
    const p = createSubscriptionSignupIntent(U, P, NOW);
    expect(verifySubscriptionSignupIntent(p, U, P, NOW - 1)).toBeNull();
    expect(verifySubscriptionSignupIntent(p, U, P, NOW + INTENT_VALIDITY_MS + 1)).toBeNull();
    expect(verifySubscriptionSignupIntent(p, U, P, NOW, "outra-chave")).toBeNull();
  });
  it.each([null, "texto", {}, { versao: 1, assinatura: "x" }])("Malformed receipt (%j) grants no authority", v => {
    expect(verifySubscriptionSignupIntent(v, U, P, NOW)).toBeNull();
  });
  it("No public secret or fallback key exists", () => {
    const p = createSubscriptionSignupIntent(U, P, NOW);
    vi.stubEnv("INTERNAL_SECRET", "");
    expect(createSubscriptionSignupIntent(U, P, NOW)).toBeNull();
    expect(verifySubscriptionSignupIntent(p, U, P, NOW)).toBeNull();
  });
});
