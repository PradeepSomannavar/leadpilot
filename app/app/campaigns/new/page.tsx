import type { Metadata } from "next";

import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { NewCampaign } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New campaign" };

export default async function NewCampaignPage() {
  // Doc 305 (A): the "E-mail" option follows the `campanha_por_email` module, disabled by default.
  return <NewCampaign emailLigado={await isModuleEnabled(createAdminClient(), "campanha_por_email")} />;
}
