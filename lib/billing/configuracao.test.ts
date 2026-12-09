import { beforeEach, describe, expect, it, vi } from "vitest";

const values = vi.hoisted(
  () => new Map<string, { valor: string | null; fonte: "banco" | "ambiente" | "ausente" }>(),
);
vi.mock("@/lib/installation/config", () => ({
  installationValue: async (key: string) => values.get(key) ?? { valor: null, fonte: "ausente" },
}));

import { providerKey, installationProvider, webhookSecret, gracePeriodDays } from "./configuracao";

const ofDatabase = (value: string) => ({ valor: value, fonte: "banco" as const });
const ofEnv = (valueLocal: string) => ({ valor: valueLocal, fonte: "ambiente" as const });

beforeEach(() => values.clear());

describe("Dunning tolerance (D-5: default 7, range 5 to 30)", () => {
  it.each([
    [undefined, 7],
    [ofDatabase("10"), 10],
    [ofDatabase("0"), 5],
    [ofDatabase("3"), 5],
    [ofDatabase("45"), 30],
    [ofDatabase("7.5"), 7],
    [ofDatabase("sete"), 7],
    [ofEnv("12"), 7],
  ] as const)("%j → %i days", async (row, days) => {
    if (row) values.set("COBRANCA_TOLERANCIA_DIAS", row);
    expect(await gracePeriodDays()).toBe(days);
  });
});

describe("Provider and credentials are valid only from screen configuration in the database, never .env", () => {
  it("Provider saved through Connections", async () => {
    values.set("COBRANCA_PROVEDOR", ofDatabase("stripe"));
    expect(await installationProvider()).toBe("stripe");
  });

  it("An unknown provider or one from .env is invalid", async () => {
    values.set("COBRANCA_PROVEDOR", ofDatabase("mercadopago"));
    expect(await installationProvider()).toBeNull();
    values.set("COBRANCA_PROVEDOR", ofEnv("stripe"));
    expect(await installationProvider()).toBeNull();
  });

  it("⭐ A forgotten STRIPE_SECRET_KEY in .env never becomes the billing key", async () => {
    values.set("STRIPE_SECRET_KEY", ofEnv("rk_test_do_env"));
    values.set("STRIPE_WEBHOOK_SECRET", ofEnv("whsec_do_env"));
    expect(await providerKey("stripe")).toBeNull();
    expect(await webhookSecret("stripe")).toBeNull();
  });

  it("Control: screen-saved credentials are valid", async () => {
    values.set("STRIPE_SECRET_KEY", ofDatabase("rk_test_da_tela"));
    values.set("STRIPE_WEBHOOK_SECRET", ofDatabase("whsec_da_tela"));
    expect(await providerKey("stripe")).toBe("rk_test_da_tela");
    expect(await webhookSecret("stripe")).toBe("whsec_da_tela");
  });

  it("⭐ Asaas: screen-saved key and token are valid; .env values are not", async () => {
    const keyLocal = "$" + ["aact", "hmlg", "000daTela"].join("_");
    values.set("ASAAS_API_KEY", ofEnv(keyLocal));
    values.set("ASAAS_WEBHOOK_TOKEN", ofEnv("token-do-env"));
    expect(await providerKey("asaas")).toBeNull();
    expect(await webhookSecret("asaas")).toBeNull();
    values.set("ASAAS_API_KEY", ofDatabase(keyLocal));
    values.set("ASAAS_WEBHOOK_TOKEN", ofDatabase("token-da-tela"));
    expect(await providerKey("asaas")).toBe(keyLocal);
    expect(await webhookSecret("asaas")).toBe("token-da-tela");
  });
});
