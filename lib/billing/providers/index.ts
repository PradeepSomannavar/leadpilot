import { providerKey } from "@/lib/billing/settings";
import { env } from "@/lib/env";

import { billingTestBase } from "./test-base";
import { ProviderError, type BillingAdapter, type Mode, type BillingProvider } from "./contract";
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
  if (id === "stripe") {
    return createStripeAdapter({ ...common, baseUrl: test === null ? undefined : `${test}/v1` });
  }
  throw new ProviderError(400, "provider_unsupported", false);
}

export async function providerMode(id: BillingProvider): Promise<Mode | null> {
  if (id !== "stripe") return null;
  const key = await providerKey(id);
  if (key === null) return null;
  return stripeKeyMode(key);
}
