import { describe, expect, it } from "vitest";

import { consecutiveFailures, canTry, recordFailure, recordSuccess } from "@/lib/ai/decision/circuit-breaker";

const T0 = 1_000_000;
const MIN = 60_000;
let seq = 0;
const newOrg = () => `org-disjuntor-${++seq}`;

describe("Jev circuit breaker", () => {
  it("closed by default: an unseen organization may try", () => {
    expect(canTry(newOrg(), T0)).toBe(true);
  });

  it("3 consecutive failures open for 5 minutes, then allow another attempt", () => {
    const org = newOrg();
    recordFailure(org, "provedor_indisponivel", T0);
    recordFailure(org, "provedor_indisponivel", T0);
    expect(canTry(org, T0), "duas falhas ainda não abrem").toBe(true);

    recordFailure(org, "provedor_indisponivel", T0);
    expect(canTry(org, T0)).toBe(false);
    expect(canTry(org, T0 + 5 * MIN - 1)).toBe(false);
    expect(canTry(org, T0 + 5 * MIN)).toBe(true);
  });

  it("after reopening, ONE failure closes access again: only success resets the count", () => {
    const org = newOrg();
    for (let i = 0; i < 3; i++) recordFailure(org, "credencial_invalida", T0);
    const returnValue = T0 + 5 * MIN;
    recordFailure(org, "credencial_invalida", returnValue);
    expect(canTry(org, returnValue + 1)).toBe(false);
  });

  it("success resets the count", () => {
    const org = newOrg();
    recordFailure(org, "resposta_ilegivel", T0);
    recordFailure(org, "resposta_ilegivel", T0);
    recordSuccess(org);
    recordFailure(org, "resposta_ilegivel", T0);
    recordFailure(org, "resposta_ilegivel", T0);
    expect(canTry(org, T0)).toBe(true);
  });

  it("rate limiting opens IMMEDIATELY for the vendor-requested duration", () => {
    const org = newOrg();
    recordFailure(org, "limite_de_taxa", T0, 30_000);
    expect(canTry(org, T0 + 29_999)).toBe(false);
    expect(canTry(org, T0 + 30_000)).toBe(true);
  });

  it("overload without retry-after waits 60 s", () => {
    const org = newOrg();
    recordFailure(org, "provedor_sobrecarregado", T0);
    expect(canTry(org, T0 + MIN - 1)).toBe(false);
    expect(canTry(org, T0 + MIN)).toBe(true);
  });

  it("an absurd retry-after does not disable Jev all day: 10-minute cap", () => {
    const org = newOrg();
    recordFailure(org, "limite_de_taxa", T0, 24 * 60 * MIN);
    expect(canTry(org, T0 + 10 * MIN)).toBe(true);
  });

  it("missing credentials do not count: configuration failure with no network traffic", () => {
    const org = newOrg();
    for (let i = 0; i < 5; i++) recordFailure(org, "sem_credencial", T0);
    expect(canTry(org, T0)).toBe(true);
  });

  it("organizations do not contaminate each other", () => {
    const a = newOrg();
    const b = newOrg();
    for (let i = 0; i < 3; i++) recordFailure(a, "provedor_indisponivel", T0);
    expect(canTry(a, T0)).toBe(false);
    expect(canTry(b, T0)).toBe(true);
  });
});

describe("per-task Jev circuit breaker", () => {
  const inValue = (organizationId: string, task: string) => ({ organizationId, tarefa: task });

  it("a rejected question opens only its task; other tasks and the organization continue", () => {
    const org = newOrg();
    for (let i = 0; i < 3; i++) recordFailure(inValue(org, "roteador"), "contrato_invalido", T0);
    expect(canTry(inValue(org, "roteador"), T0)).toBe(false);
    expect(canTry(inValue(org, "clima"), T0)).toBe(true);
    expect(canTry(org, T0)).toBe(true);
  });

  it.each(["credencial_invalida", "sem_credito"] as const)(
    "%s in one task opens the whole organization",
    (reason) => {
      const org = newOrg();
      for (let i = 0; i < 3; i++) recordFailure(inValue(org, "clima"), reason, T0);
      expect(canTry(inValue(org, "roteador"), T0)).toBe(false);
      expect(canTry(org, T0)).toBe(false);
    },
  );

  it.each(["provedor_indisponivel", "resposta_ilegivel"] as const)(
    "%s is task-specific: three router failures do not stop sentiment or manipulation",
    (reason) => {
      const org = newOrg();
      for (let i = 0; i < 3; i++) recordFailure(inValue(org, "roteador"), reason, T0);
      expect(canTry(inValue(org, "roteador"), T0)).toBe(false);
      expect(canTry(inValue(org, "clima"), T0)).toBe(true);
      expect(canTry(inValue(org, "manipulacao"), T0)).toBe(true);
    },
  );

  it("another task success does not reset router delay: alternating tasks still opens its circuit", () => {
    const org = newOrg();
    for (let turn = 0; turn < 3; turn++) {
      recordFailure(inValue(org, "roteador"), "provedor_indisponivel", T0);
      recordSuccess(inValue(org, "manipulacao"));
    }
    expect(canTry(inValue(org, "roteador"), T0)).toBe(false);
    expect(canTry(inValue(org, "manipulacao"), T0)).toBe(true);
  });

  it("consecutive task failures include account and task failures; its success resets both", () => {
    const org = newOrg();
    recordFailure(inValue(org, "clima"), "provedor_indisponivel", T0);
    recordFailure(inValue(org, "roteador"), "sem_credito", T0);
    expect(consecutiveFailures(inValue(org, "clima"))).toBe(2);
    expect(consecutiveFailures(inValue(org, "manipulacao"))).toBe(1);
    recordSuccess(inValue(org, "clima"));
    expect(consecutiveFailures(inValue(org, "clima"))).toBe(0);
  });

  it("rate limiting on one task holds all immediately", () => {
    const org = newOrg();
    recordFailure(inValue(org, "clima"), "limite_de_taxa", T0, 30_000);
    expect(canTry(inValue(org, "manipulacao"), T0)).toBe(false);
  });

  it("one task success does not close another task question circuit breaker", () => {
    const org = newOrg();
    for (let i = 0; i < 3; i++) recordFailure(inValue(org, "roteador"), "contrato_invalido", T0);
    recordSuccess(inValue(org, "clima"));
    expect(canTry(inValue(org, "roteador"), T0)).toBe(false);
    recordSuccess(inValue(org, "roteador"));
    expect(canTry(inValue(org, "roteador"), T0)).toBe(true);
  });

  it("organization-only callers (wave 1) still use its circuit breaker for everything", () => {
    const org = newOrg();
    for (let i = 0; i < 3; i++) recordFailure(org, "contrato_invalido", T0);
    expect(canTry(org, T0)).toBe(false);
    expect(canTry(inValue(org, "clima"), T0)).toBe(false);
  });
});
