
import type { SupabaseClient } from "@supabase/supabase-js";

import { isModuleEnabled } from "@/lib/installation/modulos";

import { isSupportedProvider, PROVIDER_IDS, SUBSCRIPTION_PROVIDER } from "./provedores";


export const PROVIDER_DISABLED_MESSAGE =
  "the ChatGPT subscription is turned off on this installation — whoever administers the server turns it on in Optional features";

export async function isProviderOffered(db: SupabaseClient): Promise<(id: string) => boolean> {
  const subscriptionEnabled = await isModuleEnabled(db, "login_codex");
  return (id) =>
    isSupportedProvider(id) && (id !== SUBSCRIPTION_PROVIDER || subscriptionEnabled);
}


export async function offeredProviderIds(db: SupabaseClient): Promise<string[]> {
  const offers = await isProviderOffered(db);
  return PROVIDER_IDS.filter(offers);
}


export async function isProviderDisabledForInstallation(
  db: SupabaseClient,
  id: string | undefined,
): Promise<boolean> {
  if (id !== SUBSCRIPTION_PROVIDER) return false;
  return !(await isModuleEnabled(db, "login_codex"));
}
