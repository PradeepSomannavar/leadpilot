import { beforeEach, describe, expect, it, vi } from "vitest";

const { envMock } = vi.hoisted(() => ({
  envMock: { WAHA_HMAC_SECRET: "", WAHA_WEBHOOK_REQUIRE_SIGNATURE: "false" },
}));
vi.mock("@/lib/env", () => ({ env: envMock }));

import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";
import { loadEnv } from "@/lib/agent-engine/env";
import { authenticateWahaWebhook } from "@/lib/waha/webhook-auth";

import {
  loadBehavior,
  installationBudgetKey,
  currentBehavior,
  forgetBehavior,
  requireInstallationWebhookSignature,
  installationDisclosureMode,
  installationSemanticPromise,
  type InstallationBehavior,
} from "@/lib/installation/comportamento";
import { loadBehaviorByPool, engineBehaviorFallback } from "@/lib/installation/comportamento-sql";


const ROW = {
  orcamento_de_ia: "off",
  exigir_assinatura_no_webhook: true,
  divulgacao_de_pagamento: "veto",
  promessa_semantica: false,
};

const FLOOR: InstallationBehavior = {
  orcamento_de_ia: "on",
  exigir_assinatura_no_webhook: false,
  divulgacao_de_pagamento: "inject",
  promessa_semantica: true,
};

const envDoEngine = () =>
  loadEnv({
    NODE_ENV: "test",
    SUPABASE_DB_URL: "postgresql://postgres:postgres@localhost/postgres",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
    SUPABASE_SERVICE_ROLE_KEY: "test-key",
  });

const BODY = '{"event":"message","session":"org_1","payload":{"id":"x"}}';

beforeEach(() => {
  forgetBehavior();
});

describe("installation behavior", () => {
  it("without bank reading, each reader responds with the floor — yesterday's behavior", () => {
    expect(currentBehavior()).toBeNull();
    expect(installationBudgetKey("off")).toBe("off");
    expect(installationDisclosureMode("inject")).toBe("inject");
    expect(installationSemanticPromise(false)).toBe(false);
    expect(requireInstallationWebhookSignature(true)).toBe(true);
  });

  it("the bank line beats the floor, in the four keys", async () => {
    await loadBehavior(async () => ROW, FLOOR);

    expect(currentBehavior()).toEqual({
      orcamento_de_ia: "off",
      exigir_assinatura_no_webhook: true,
      divulgacao_de_pagamento: "veto",
      promessa_semantica: false,
    });
    expect(installationBudgetKey("on")).toBe("off");
    expect(installationDisclosureMode("inject")).toBe("veto");
    expect(installationSemanticPromise(true)).toBe(false);
    expect(requireInstallationWebhookSignature(false)).toBe(true);
  });

  it("ABSENT line is an answer, it doesn't fail: it's worth the floor, and it becomes known", async () => {
    const visa = await loadBehavior(async () => null, FLOOR);

    expect(visa).toEqual(FLOOR);
    expect(currentBehavior()).toEqual(FLOOR);
  });

  it("Failing read does NOT erase the last known value", async () => {
    await loadBehavior(async () => ROW, FLOOR);

    const visa = await loadBehavior(async () => {
      throw new Error("banco fora do ar");
    }, FLOOR);

    expect(visa).toEqual(ROW);
    expect(installationBudgetKey("on")).toBe("off");
  });

  it("unrecognizable value in the bank falls to the floor — and never on 'off'", async () => {
    await loadBehavior(async () => ({ ...ROW, orcamento_de_ia: "banana" }), FLOOR);

    expect(installationBudgetKey("on")).toBe("on");
  });

  it("the worker reads the line from the pool (raw pg) and a broken read doesn't drop anything", async () => {
    const env = envDoEngine();
    const pool = { query: async () => ({ rows: [ROW] }) };

    await loadBehaviorByPool(pool, engineBehaviorFallback(env));
    expect(installationBudgetKey("on")).toBe("off");

    const broken = {
      query: async () => {
        throw new Error("pool caiu");
      },
    };
    await expect(
      loadBehaviorByPool(broken, engineBehaviorFallback(env)),
    ).resolves.toEqual(ROW);
    expect(installationBudgetKey("on")).toBe("off");
  });

  it("the TURNO knobs follow the installation, not just the .env", () => {
    const env = envDoEngine();

    const before = turnKnobsFromEnv(env);
    expect(before.disclosureMode).toBe("inject");
    expect(before.promiseSemantic?.enabled).toBe(true);

    return loadBehavior(async () => ROW, engineBehaviorFallback(env)).then(() => {
      const after = turnKnobsFromEnv(env);
      expect(after.disclosureMode).toBe("veto");
      expect(after.promiseSemantic?.enabled).toBe(false);
    });
  });

  it("channel webhook gate requires subscription when INSTALLATION requires", async () => {
    const withoutSignature = { rawBody: BODY, signatureHeader: null, sessionSecret: null };
    expect(authenticateWahaWebhook(withoutSignature)).toEqual({ ok: true, signatureVerified: false });

    await loadBehavior(async () => ROW, FLOOR);

    expect(authenticateWahaWebhook(withoutSignature)).toEqual({
      ok: false,
      reason: "signature_required",
    });
  });
});
