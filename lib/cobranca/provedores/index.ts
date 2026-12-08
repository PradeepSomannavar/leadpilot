import { providerKey } from "@/lib/cobranca/configuracao";
import { env } from "@/lib/env";

import { createAsaasAdapter, asaasKeyMode } from "./asaas";
import { billingTestBase } from "./base-de-teste";
import type { BillingAdapter, Mode, BillingProvider } from "./contrato";
import { createStripeAdapter, installationBranding, stripeKeyMode } from "./stripe";

export interface AdapterOptions {
  fetch?: typeof fetch;
  chave?: () => Promise<string | null>;
}

export function adapter(id: BillingProvider, options: AdapterOptions = {}): BillingAdapter {
  const test = billingTestBase();
  const common = {
    lerChave: options.chave ?? (() => providerKey(id)),
    fetch: options.fetch,
    marca: installationBranding(env.NEXT_PUBLIC_APP_URL ?? ""),
  };
  switch (id) {
    case "stripe":
      return createStripeAdapter({ ...common, baseUrl: test === null ? undefined : `${test}/v1` });
    case "asaas":
      return createAsaasAdapter({ ...common, baseUrl: test === null ? undefined : `${test}/v3` });
  }
}

export async function providerMode(id: BillingProvider): Promise<Mode | null> {
  const key = await providerKey(id);
  if (key === null) return null;
  return id === "stripe" ? stripeKeyMode(key) : asaasKeyMode(key);
}
