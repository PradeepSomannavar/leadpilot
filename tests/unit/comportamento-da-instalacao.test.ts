import { beforeEach, describe, expect, it, vi } from "vitest";

const { envMock } = vi.hoisted(() => ({
  envMock: { WAHA_HMAC_SECRET: "", WAHA_WEBHOOK_REQUIRE_SIGNATURE: "false" },
}));
vi.mock("@/lib/env", () => ({ env: envMock }));

import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";
import { loadEnv } from "@/lib/agent-engine/env";
import { authenticateWahaWebhook } from "@/lib/waha/webhook-auth";

import {
  carregarComportamento,
  chaveDeOrcamentoDaInstalacao,
  comportamentoEmVigor,
  esquecerComportamento,
  exigirAssinaturaNoWebhookDaInstalacao,
  modoDeDivulgacaoDaInstalacao,
  promessaSemanticaDaInstalacao,
  type ComportamentoDaInstalacao,
} from "@/lib/instalacao/comportamento";
import { carregarComportamentoPorPool, pisoDoComportamentoDoMotor } from "@/lib/instalacao/comportamento-sql";


const ROW = {
  orcamento_de_ia: "off",
  exigir_assinatura_no_webhook: true,
  divulgacao_de_pagamento: "veto",
  promessa_semantica: false,
};

const FLOOR: ComportamentoDaInstalacao = {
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
  esquecerComportamento();
});

describe("installation behavior", () => {
  it("without bank reading, each reader responds with the floor — yesterday's behavior", () => {
    expect(comportamentoEmVigor()).toBeNull();
    expect(chaveDeOrcamentoDaInstalacao("off")).toBe("off");
    expect(modoDeDivulgacaoDaInstalacao("inject")).toBe("inject");
    expect(promessaSemanticaDaInstalacao(false)).toBe(false);
    expect(exigirAssinaturaNoWebhookDaInstalacao(true)).toBe(true);
  });

  it("the bank line beats the floor, in the four keys", async () => {
    await carregarComportamento(async () => ROW, FLOOR);

    expect(comportamentoEmVigor()).toEqual({
      orcamento_de_ia: "off",
      exigir_assinatura_no_webhook: true,
      divulgacao_de_pagamento: "veto",
      promessa_semantica: false,
    });
    expect(chaveDeOrcamentoDaInstalacao("on")).toBe("off");
    expect(modoDeDivulgacaoDaInstalacao("inject")).toBe("veto");
    expect(promessaSemanticaDaInstalacao(true)).toBe(false);
    expect(exigirAssinaturaNoWebhookDaInstalacao(false)).toBe(true);
  });

  it("ABSENT line is an answer, it doesn't fail: it's worth the floor, and it becomes known", async () => {
    const visa = await carregarComportamento(async () => null, FLOOR);

    expect(visa).toEqual(FLOOR);
    expect(comportamentoEmVigor()).toEqual(FLOOR);
  });

  it("Failing read does NOT erase the last known value", async () => {
    await carregarComportamento(async () => ROW, FLOOR);

    const visa = await carregarComportamento(async () => {
      throw new Error("banco fora do ar");
    }, FLOOR);

    expect(visa).toEqual(ROW);
    expect(chaveDeOrcamentoDaInstalacao("on")).toBe("off");
  });

  it("unrecognizable value in the bank falls to the floor — and never on 'off'", async () => {
    await carregarComportamento(async () => ({ ...ROW, orcamento_de_ia: "banana" }), FLOOR);

    expect(chaveDeOrcamentoDaInstalacao("on")).toBe("on");
  });

  it("the worker reads the line from the pool (raw pg) and a broken read doesn't drop anything", async () => {
    const env = envDoEngine();
    const pool = { query: async () => ({ rows: [ROW] }) };

    await carregarComportamentoPorPool(pool, pisoDoComportamentoDoMotor(env));
    expect(chaveDeOrcamentoDaInstalacao("on")).toBe("off");

    const broken = {
      query: async () => {
        throw new Error("pool caiu");
      },
    };
    await expect(
      carregarComportamentoPorPool(broken, pisoDoComportamentoDoMotor(env)),
    ).resolves.toEqual(ROW);
    expect(chaveDeOrcamentoDaInstalacao("on")).toBe("off");
  });

  it("the TURNO knobs follow the installation, not just the .env", () => {
    const env = envDoEngine();

    const before = turnKnobsFromEnv(env);
    expect(before.disclosureMode).toBe("inject");
    expect(before.promiseSemantic?.enabled).toBe(true);

    return carregarComportamento(async () => ROW, pisoDoComportamentoDoMotor(env)).then(() => {
      const after = turnKnobsFromEnv(env);
      expect(after.disclosureMode).toBe("veto");
      expect(after.promiseSemantic?.enabled).toBe(false);
    });
  });

  it("channel webhook gate requires subscription when INSTALLATION requires", async () => {
    const withoutSignature = { rawBody: BODY, signatureHeader: null, sessionSecret: null };
    expect(authenticateWahaWebhook(withoutSignature)).toEqual({ ok: true, signatureVerified: false });

    await carregarComportamento(async () => ROW, FLOOR);

    expect(authenticateWahaWebhook(withoutSignature)).toEqual({
      ok: false,
      reason: "signature_required",
    });
  });
});
